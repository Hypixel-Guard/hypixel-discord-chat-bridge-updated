const { formatNumber, replaceVariables } = require("../../contracts/helperFunctions.js");
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getPlayerVariableStats } = require("../../contracts/getVariableStats.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed, ErrorEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { getUsername } = require("../../contracts/API/mowojangAPI.js");
const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const config = require("../../../config.json");
const { hasBeenGuildMember, recordGuildMember } = require("../../contracts/formerMembers.js");
const fs = require("fs");

function isSkyblockApiError(error) {
  if (error instanceof Error) {
    return true;
  }

  const message = String(error ?? "");
  return /failed|throttle|rate limit|api key|try again/i.test(message);
}

async function updateRoles({ discordId, uuid, hypixelGuild: cachedHypixelGuild = null }) {
  const member = await guild.members.fetch(discordId).catch(() => null);
  if (!member) {
    return;
  }

  if (guild.ownerId === member.user.id) throw new HypixelDiscordChatBridgeError("This user owns the server thus the bot cannot update it");

  const verificationRoles = config.verification.roles;
  const roles = [
    ...(verificationRoles.guildMember.enabled && verificationRoles.guildMember.roleId ? [verificationRoles.guildMember.roleId] : []),
    ...(verificationRoles.guest?.enabled && verificationRoles.guest.roleId ? [verificationRoles.guest.roleId] : []),
    ...verificationRoles.custom
      .filter((r) => r.enabled !== false && r.roleId)
      .flatMap((r) => r.roleId)
      .filter(Boolean)
  ];
  const addedRoles = [];

  if (!uuid) {
    if (config.verification.nickname.enabled) {
      await member.setNickname(null, "Updated Roles").catch(() => {});
    }

    if (verificationRoles.verified.enabled && verificationRoles.verified.roleId && member.roles.cache.has(verificationRoles.verified.roleId)) {
      await member.roles.remove(verificationRoles.verified.roleId, "Updated Roles");
    }

    for (const role of roles) {
      if (member.roles.cache.has(role)) {
        await member.roles.remove(role, "Updated Roles");
      }
    }

    const unverifiedRole = verificationRoles.unverified;
    if (unverifiedRole?.enabled && unverifiedRole.roleId && !member.roles.cache.has(unverifiedRole.roleId)) {
      await member.roles.add(unverifiedRole.roleId, "Member unverified");
    }

    return;
  }

  if (verificationRoles.verified.enabled && verificationRoles.verified.roleId) {
    await member.roles.add(verificationRoles.verified.roleId, "Updated Roles");
    addedRoles.push(verificationRoles.verified.roleId);
    // console.log("Added verified role");
  }

  const unverifiedRole = verificationRoles.unverified;
  if (unverifiedRole?.enabled && unverifiedRole.roleId && member.roles.cache.has(unverifiedRole.roleId)) {
    await member.roles.remove(unverifiedRole.roleId, "Member verified");
  }

  if (!cachedHypixelGuild && (typeof bot === "undefined" || !bot?.username)) {
    throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
  }

  const [hypixelGuild, player, skyblock] = await Promise.all([
    cachedHypixelGuild ?? hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true }),
    hypixelRebornAPI.getPlayer(uuid),
    getLatestProfile(uuid, { museum: true, bestProfile: true }).catch((error) => {
      if (isSkyblockApiError(error)) {
        throw error;
      }
      return { profile: null, profileData: null };
    })
  ]);

  if (hypixelGuild === undefined) {
    throw new HypixelDiscordChatBridgeError("Guild not found.");
  }

  const stats = await getPlayerVariableStats(uuid, hypixelGuild, player, skyblock);

  const guildMember = hypixelGuild.members.find((m) => m.uuid === uuid);
  const veteranRoleId = verificationRoles.veteran?.enabled ? verificationRoles.veteran.roleId : null;
  if (guildMember) {
    recordGuildMember(uuid);
    if (veteranRoleId && member.roles.cache.has(veteranRoleId)) {
      await member.roles.remove(veteranRoleId, "Back in the guild");
    }

    if (verificationRoles.guildMember.enabled && verificationRoles.guildMember.roleId) {
      await member.roles.add(verificationRoles.guildMember.roleId, "Updated Roles");
      addedRoles.push(verificationRoles.guildMember.roleId);
      // console.log("Added guild member role");
    }
  } else {
    // Still holding the guild member or a rank role while outside the guild means they were in it,
    // even if they left before GEXP tracking started. Checked before those roles are removed below.
    const guildRoleIds = [
      verificationRoles.guildMember.roleId,
      ...verificationRoles.custom.filter((role) => role.requirements?.some((req) => req.type === "guildRank")).flatMap((role) => role.roleId)
    ].filter(Boolean);
    if (guildRoleIds.some((roleId) => member.roles.cache.has(roleId))) {
      recordGuildMember(uuid);
    }

    if (veteranRoleId && hasBeenGuildMember(uuid) && !member.roles.cache.has(veteranRoleId)) {
      await member.roles.add(veteranRoleId, "Used to be in the guild");
    }

    if (verificationRoles.guildMember.enabled && verificationRoles.guildMember.roleId && member.roles.cache.has(verificationRoles.guildMember.roleId)) {
      await member.roles.remove(verificationRoles.guildMember.roleId, "Updated Roles");
      // console.log("Removed guild member role");
    }

    // Guest is for verified players outside the guild. The cleanup at the end removes it once they join.
    if (verificationRoles.guest?.enabled && verificationRoles.guest.roleId) {
      await member.roles.add(verificationRoles.guest.roleId, "Updated Roles");
      addedRoles.push(verificationRoles.guest.roleId);
    }
  }

  if (verificationRoles.custom.length > 0) {
    for (const role of verificationRoles.custom) {
      if (role.enabled === false || !role.roleId || !Array.isArray(role.requirements) || role.requirements.length === 0) {
        continue;
      }

      const activeRequirements = role.requirements.filter((req) => req.enabled !== false);
      if (activeRequirements.length === 0) {
        continue;
      }

      const guildRankReqs = activeRequirements.filter((req) => req.type === "guildRank");
      const statReqs = activeRequirements.filter((req) => req.type !== "guildRank");

      const meetsGuildRank =
        guildRankReqs.length === 0 || (Boolean(guildMember) && guildRankReqs.some((req) => req.value === guildMember.rank));
      const meetsStats = statReqs.every((req) => {
        const statValue = stats[req.type];
        if (statValue === null || statValue === undefined || typeof statValue === "boolean") {
          return false;
        }

        const numericStat = typeof statValue === "string" && statValue.trim() === "" ? NaN : Number(statValue);
        const numericReq = typeof req.value === "string" && req.value.trim() === "" ? NaN : Number(req.value);
        if (!Number.isNaN(numericStat) && !Number.isNaN(numericReq)) {
          return numericReq <= numericStat;
        }

        return statValue === req.value;
      });

      if (meetsGuildRank && meetsStats) {
        await member.roles.add(role.roleId, "Updated Roles");
        const roleIds = Array.isArray(role.roleId) ? role.roleId : [role.roleId];
        addedRoles.push(...roleIds);
      }
    }
  }

  if (config.verification.nickname.enabled) {
    const newNickname = replaceVariables(
      config.verification.nickname.nickname,
      Object.fromEntries(Object.entries(stats).map(([key, value]) => [key, typeof value === "number" ? formatNumber(value) : value]))
    )
      .replace(/,/g, config.verification.nickname.removeCommas ? "" : ",")
      .slice(0, 32);

    if (member.nickname !== newNickname) {
      await member.setNickname(newNickname, "Updated Roles").catch(() => {});
    }
  }

  for (const role of roles) {
    if (addedRoles.includes(role)) continue;
    if (member.roles.cache.has(role)) {
      await member.roles.remove(role, "Updated Roles");
      // console.log(`Removed ${(await guild.roles.fetch(role)).name}`);
    }
  }
}

module.exports = {
  data: new SlashCommandBuilder().setName("update").setDescription("Update your current roles"),
  verificationCommand: true,
  requiresBot: true,

  execute: async (interaction, extra = { discordId: null, hidden: false, hypixelGuild: null }) => {
    try {
      if (!fs.existsSync("data/linked.json")) {
        throw new HypixelDiscordChatBridgeError("The linked data file does not exist. Please contact an administrator.");
      }

      let linked;
      try {
        linked = JSON.parse(fs.readFileSync("data/linked.json", "utf8"));
      } catch {
        throw new HypixelDiscordChatBridgeError("The linked data file is malformed. Please contact an administrator.");
      }

      if (!linked || typeof linked !== "object" || Array.isArray(linked)) {
        throw new HypixelDiscordChatBridgeError("The linked data file is malformed. Please contact an administrator.");
      }

      const discordId = extra.discordId ?? interaction.user.id;
      const uuid = Object.entries(linked).find(([, value]) => value === discordId)?.[0];
      if (!uuid) {
        await updateRoles({ discordId, uuid: null });
        if (extra.hidden) {
          return;
        }

        throw new HypixelDiscordChatBridgeError("You are not linked to a Minecraft account.");
      }

      await updateRoles({ discordId, uuid, hypixelGuild: extra.hypixelGuild ?? null });

      if (!extra.hidden) {
        const updateRole = new SuccessEmbed(
          `Successfully synced ${extra.discordId ? `<@${extra.discordId}>` : "your"} roles with \`${await getUsername(uuid)}\`'s stats!`
        ).setFooter(FOOTER);

        await interaction.followUp({ embeds: [updateRole], flags: MessageFlags.Ephemeral });
      }
    } catch (error) {
      console.log(error);
      if (!extra.hidden) {
        const errorEmbed = new ErrorEmbed(`\`\`\`${error}\`\`\``).setFooter(FOOTER);

        await interaction.editReply({ embeds: [errorEmbed] });
      }
    }
  },

  updateRoles
};