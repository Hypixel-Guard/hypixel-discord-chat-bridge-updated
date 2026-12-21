const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { Embed, SuccessEmbed } = require("../../contracts/embedHandler.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const { loadDemotionBlacklist, saveDemotionBlacklist, normalizeUUID } = require("../../contracts/demotionBlacklist.js");

async function resolvePlayer(username) {
  try {
    const uuid = normalizeUUID(await getUUID(username));
    return { uuid, username: await getUsername(uuid).catch(() => username) };
  } catch {
    throw new HypixelDiscordChatBridgeError(`Couldn't find a Minecraft player called \`${username}\`.`);
  }
}

module.exports = {
  name: "demotion-blacklist",
  description: "Staff: players that auto rank will never demote.",
  moderatorOnly: true,
  options: [
    {
      name: "add",
      description: "Stop auto rank from demoting a player.",
      type: 1,
      options: [
        { name: "username", description: "Minecraft username", type: 3, required: true },
        { name: "reason", description: "Why they're protected", type: 3, required: false }
      ]
    },
    {
      name: "remove",
      description: "Let auto rank demote a player again.",
      type: 1,
      options: [{ name: "username", description: "Minecraft username", type: 3, required: true }]
    },
    {
      name: "list",
      description: "Show every player auto rank won't demote.",
      type: 1
    }
  ],

  execute: async (interaction) => {
    const subcommand = interaction.options.getSubcommand();
    const blacklist = loadDemotionBlacklist();

    if (subcommand === "list") {
      const lines = Object.values(blacklist)
        .sort((a, b) => a.username.localeCompare(b.username))
        .map((entry) => `**${entry.username}**${entry.reason ? ` · ${entry.reason}` : ""} · added by <@${entry.addedBy}>`);

      const embed = new Embed()
        .setTitle(`Demotion blacklist (${lines.length})`)
        .setDescription((lines.join("\n") || "Nobody is on the demotion blacklist.").slice(0, 4096));
      return await interaction.followUp({ embeds: [embed], allowedMentions: { parse: [] } });
    }

    const player = await resolvePlayer(interaction.options.getString("username"));

    if (subcommand === "add") {
      if (blacklist[player.uuid]) {
        throw new HypixelDiscordChatBridgeError(`\`${player.username}\` is already on the demotion blacklist.`);
      }

      blacklist[player.uuid] = {
        username: player.username,
        reason: interaction.options.getString("reason") ?? null,
        addedBy: interaction.user.id,
        addedAt: Math.floor(Date.now() / 1000)
      };
      saveDemotionBlacklist(blacklist);
      return await interaction.followUp({ embeds: [new SuccessEmbed(`Auto rank will no longer demote \`${player.username}\`.`)] });
    }

    if (!blacklist[player.uuid]) {
      throw new HypixelDiscordChatBridgeError(`\`${player.username}\` isn't on the demotion blacklist.`);
    }

    delete blacklist[player.uuid];
    saveDemotionBlacklist(blacklist);
    await interaction.followUp({ embeds: [new SuccessEmbed(`Auto rank can demote \`${player.username}\` again.`)] });
  }
};
