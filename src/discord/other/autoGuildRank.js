const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getPlayerVariableStats } = require("../../contracts/getVariableStats.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { titleCaseCamel } = require("../../contracts/helperFunctions.js");
const { getUsername } = require("../../contracts/API/mowojangAPI.js");
const config = require("../../../config.json");
const cron = require("node-cron");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isSkyblockApiError(error) {
  if (error instanceof Error) {
    return true;
  }

  const message = String(error ?? "");
  return /failed|throttle|rate limit|api key|try again/i.test(message);
}

function getRequiredToHave(rule) {
  return rule.requiredToHave ?? Object.keys(rule.requirements ?? {}).length;
}

function getFromRanks(rule) {
  if (Array.isArray(rule.fromRanks)) return rule.fromRanks;
  if (typeof rule.fromRank === "string") return [rule.fromRank];
  return [];
}

function passesRequirements(stats, rule) {
  const requirements = getRequirementResults(stats, rule);
  const passed = requirements.filter(({ passed }) => passed).length;

  return passed >= getRequiredToHave(rule);
}

function shouldApplyRule(stats, rule) {
  const action = String(rule.action ?? "promote").toLowerCase();
  if (action === "demote") {
    const requirements = getRequirementResults(stats, rule);
    const passed = requirements.filter(({ passed }) => passed).length;
    const missing = requirements.filter(({ missing }) => missing).length;

    return passed + missing < getRequiredToHave(rule);
  }

  return passesRequirements(stats, rule);
}

function getRequirementResults(stats, rule) {
  return Object.entries(rule.requirements ?? {}).map(([key, required]) => {
    const raw = stats?.[key];
    const missing = raw === null || raw === undefined || raw === "" || typeof raw === "boolean" || Number.isNaN(Number(raw));
    const has = missing ? NaN : Number(raw);
    const requiredNum = Number(required);

    return {
      key,
      required: requiredNum,
      has,
      missing,
      passed: !missing && Number.isFinite(requiredNum) && has >= requiredNum
    };
  });
}

function getActionText(action) {
  return action === "demote" ? "demoted" : "promoted";
}

function formatStatValue(value) {
  if (!Number.isFinite(value)) {
    return "0";
  }

  return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function buildAutoRankEmbed({ action, username, oldRank, rule, stats }) {
  const requirements = getRequirementResults(stats, rule);
  const requirementsPassed = requirements.filter(({ passed }) => passed).length;
  const requiredToHave = getRequiredToHave(rule);
  const actionText = getActionText(action);

  return {
    color: action === "demote" ? 15548997 : 2067276,
    title: `${username} was auto ${actionText}`,
    description:
      `Auto ${actionText} \`${username}\` from \`${oldRank}\` using rule \`${rule.name ?? "unnamed"}\`.\n\n` +
      `${username} meets **${requirementsPassed} requirement(s)** out of the required **${requiredToHave} requirement(s)** for this rule.`,
    thumbnail: {
      url: `https://www.mc-heads.net/avatar/${username}`
    },
    fields: requirements.map(({ key, has, required, passed }) => ({
      name: titleCaseCamel(key),
      value: `${passed ? ":white_check_mark:" : ":x:"} ${formatStatValue(has)}/${formatStatValue(required)}`,
      inline: true
    }))
  };
}

async function logAutoRank(embed) {
  const channelId = config.discord.channels.loggingChannel;
  const channel = client.channels.cache.get(channelId);
  if (!channel) {
    console.warn(`AutoGuildRank log channel not found: ${channelId}`);
    return;
  }

  await channel.send({
    embeds: [embed]
  });
}

async function runAutoGuildRank() {
  if (!config.minecraft.guildAutoRank?.enabled) {
    return;
  }

  if (bot === undefined || !bot?.username || bot._client?.chat === undefined) {
    console.warn("AutoGuildRank skipped because the Minecraft bot is not connected.");
    return;
  }

  const rules = config.minecraft.guildAutoRank.rules ?? [];
  if (rules.length === 0) {
    return;
  }

  const hypixelGuild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
  if (!hypixelGuild?.members) {
    console.warn("AutoGuildRank skipped because the guild could not be fetched.");
    return;
  }

  for (const member of hypixelGuild.members) {
    let stats = null;
    let rankChanged = false;

    for (const rule of rules) {
      const action = String(rule.action ?? "promote").toLowerCase();
      if (!["promote", "demote"].includes(action)) {
        console.warn(`AutoGuildRank skipped rule with invalid action: ${rule.action}`);
        continue;
      }

      const fromRanks = getFromRanks(rule);
      if (fromRanks.length === 0) {
        console.warn(`AutoGuildRank skipped rule "${rule.name ?? "unnamed"}" because it has no fromRank/fromRanks.`);
        continue;
      }

      if (!fromRanks.includes(member.rank)) {
        continue;
      }

      if (stats === null) {
        try {
          const [player, skyblock] = await Promise.all([
            hypixelRebornAPI.getPlayer(member.uuid),
            getLatestProfile(member.uuid, { museum: true, bestProfile: true }).catch((error) => {
              if (isSkyblockApiError(error)) {
                throw error;
              }
              return { profile: null, profileData: null };
            })
          ]);

          stats = await getPlayerVariableStats(member.uuid, hypixelGuild, player, skyblock);
        } catch (error) {
          console.error(`AutoGuildRank failed to fetch stats for ${member.uuid}:`, error);
          await delay(1500);
          break;
        }
      }

      if (!stats || !shouldApplyRule(stats, rule)) {
        continue;
      }

      if (bot === undefined || bot._client?.chat === undefined) {
        console.warn("AutoGuildRank stopped because the Minecraft bot disconnected.");
        return;
      }

      const username = stats.username || (await getUsername(member.uuid));
      bot.chat(`/g ${action} ${username}`);
      await logAutoRank(buildAutoRankEmbed({ action, username, oldRank: member.rank, rule, stats }));
      rankChanged = true;
      await delay(3000);
      break;
    }

    if (stats !== null && !rankChanged) {
      await delay(1500);
    }
  }
}

if (config.minecraft.guildAutoRank?.enabled) {
  console.discord(`AutoGuildRank ready, executing every ${config.minecraft.guildAutoRank.interval} hours.`);
  cron.schedule(`0 */${config.minecraft.guildAutoRank.interval} * * *`, () => {
    runAutoGuildRank().catch((error) => console.error(error));
  });
}

module.exports = { runAutoGuildRank };