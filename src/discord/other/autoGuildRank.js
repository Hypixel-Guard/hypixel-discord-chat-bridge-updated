const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getPlayerVariableStats } = require("../../contracts/getVariableStats.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { runGuildAction } = require("../../contracts/guildAction.js");
const { titleCaseCamel } = require("../../contracts/helperFunctions.js");
const { getUsername } = require("../../contracts/API/mowojangAPI.js");
const config = require("../../../config.json");
const cron = require("node-cron");
const { loadDemotionBlacklist, isDemotionBlacklisted } = require("../../contracts/demotionBlacklist.js");
const { isSkyblockApiError, getRequiredToHave, getFromRanks, shouldApplyRule, getRequirementResults } = require("../../contracts/rankRules.js");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

function buildFailedEmbed(failed) {
  return {
    color: 16705372,
    title: `Auto rank couldn't change ${failed.length} member(s)`,
    description: failed.join("\n").slice(0, 4096)
  };
}

let running = false;

/**
 * Checks every guild member against the rules and promotes or demotes them by one rank.
 * Rules are tried in config order and only the first one that applies is used for each member.
 * @param {{ dryRun?: boolean, demotions?: boolean }} [options] With dryRun, nothing is changed in-game or logged; the result says
 * what would happen. With demotions false, demote rules are skipped. `changes` only has what Hypixel confirmed, the rest is in `failed`.
 * @returns {Promise<{ checked: number, changes: { action: string, username: string, rank: string, rule: string }[], failed: string[], skipped: string[], errors: string[] }>}
 */
async function runAutoGuildRank({ dryRun = false, demotions = true } = {}) {
  const result = { checked: 0, changes: [], failed: [], skipped: [], errors: [] };

  if (bot === undefined || !bot?.username || bot._client?.chat === undefined) {
    throw new Error("The Minecraft bot is not connected.");
  }

  if (running) {
    throw new Error("Auto rank is already running.");
  }

  const rules = config.minecraft.guildAutoRank?.rules ?? [];
  if (rules.length === 0) {
    return result;
  }

  running = true;
  try {
    const demotionBlacklist = loadDemotionBlacklist();
    const hypixelGuild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
    if (!hypixelGuild?.members) {
      throw new Error("The guild could not be fetched.");
    }

    for (const member of hypixelGuild.members) {
      const memberRules = rules.filter((rule) => getFromRanks(rule).includes(member.rank));
      if (memberRules.length === 0) {
        continue;
      }

      let stats;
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
        result.errors.push(`${member.uuid}: ${error?.message ?? error}`);
        await delay(1500);
        continue;
      }
      result.checked++;
      const username = stats.username || (await getUsername(member.uuid).catch(() => member.uuid));
      let rankChanged = false;

      for (const rule of memberRules) {
        const action = String(rule.action ?? "promote").toLowerCase();
        if (!["promote", "demote"].includes(action)) {
          console.warn(`AutoGuildRank skipped rule with invalid action: ${rule.action}`);
          continue;
        }

        if (action === "demote" && !demotions) {
          continue;
        }

        if (!shouldApplyRule(stats, rule)) {
          continue;
        }

        if (action === "demote" && isDemotionBlacklisted(member.uuid, demotionBlacklist)) {
          result.skipped.push(`${username} (${member.rank}): on the demotion blacklist`);
          break;
        }

        // A missing SkyBlock profile reads as all zeros, which would fail every requirement.
        // Never demote on that, only on real data.
        if (action === "demote" && !(Number(stats.skyblockLevel) > 0)) {
          result.skipped.push(`${username} (${member.rank}): no SkyBlock data, not demoted`);
          break;
        }

        const change = { action, username, rank: member.rank, rule: rule.name ?? "unnamed" };
        if (dryRun) {
          result.changes.push(change);
        } else {
          if (bot === undefined || bot._client?.chat === undefined) {
            throw new Error("The Minecraft bot disconnected during auto rank.");
          }

          try {
            await runGuildAction(action, username);
            result.changes.push(change);
            await logAutoRank(buildAutoRankEmbed({ action, username, oldRank: member.rank, rule, stats })).catch((error) => console.error(error));
          } catch (error) {
            // One refusal shouldn't stop the run. These are logged together at the end.
            result.failed.push(`**${username}** (${member.rank}), ${action}: ${error?.message ?? error}`);
          }
          rankChanged = true;
          await delay(3000);
        }
        break;
      }

      // Spaces out API requests so a full run doesn't hit Hypixel's rate limit.
      if (!rankChanged) {
        await delay(1500);
      }
    }
  } finally {
    running = false;
    if (result.failed.length > 0) {
      await logAutoRank(buildFailedEmbed(result.failed)).catch((error) => console.error(error));
    }
  }

  return result;
}

if (config.minecraft.guildAutoRank?.enabled) {
  console.discord(`AutoGuildRank ready, executing every ${config.minecraft.guildAutoRank.interval} hours.`);
  cron.schedule(`0 */${config.minecraft.guildAutoRank.interval} * * *`, () => {
    // Demotions only run on the schedule once `scheduledDemotions` is turned on; /autorank can always do them.
    runAutoGuildRank({ demotions: config.minecraft.guildAutoRank.scheduledDemotions === true })
      .then((result) => console.discord(`AutoGuildRank checked ${result.checked} members, ${result.changes.length} rank change(s), ${result.failed.length} failed.`))
      .catch((error) => console.error(error));
  });
}

module.exports = { runAutoGuildRank };
