const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const updateRolesCommand = require("./updateCommand.js");
const fs = require("fs");

module.exports = {
  name: "force-update",
  description: "Update user's or everyone's roles",
  moderatorOnly: true,
  verificationCommand: true,
  requiresBot: true,
  options: [
    {
      name: "user",
      description: "Discord User",
      type: 6,
      required: false
    },
    {
      name: "everyone",
      description: "Update everyone's roles",
      type: 5,
      required: false
    }
  ],

  execute: async (interaction, extra = { everyone: false, hidden: false }) => {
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

    const user = interaction?.options?.getUser("user");
    const everyone = extra.everyone || interaction?.options?.getBoolean("everyone");
    if (!user && !everyone) {
      throw new HypixelDiscordChatBridgeError("You must specify a user or everyone.");
    }

    if (user && everyone) {
      throw new HypixelDiscordChatBridgeError("You cannot specify both user and everyone.");
    }

    if (user) {
      await updateRolesCommand.execute(interaction, { discordId: user.id, hidden: extra.hidden });
    }

    if (everyone) {
      if (typeof bot === "undefined" || !bot?.username) {
        throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
      }

      const hypixelGuild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
      if (hypixelGuild === undefined) {
        throw new HypixelDiscordChatBridgeError("Guild not found.");
      }

      const discordIds = [...new Set(Object.values(linked))];
      if (interaction && !extra.hidden) {
        const progressEmbed = new SuccessEmbed(`Syncing roles for \`${discordIds.length}\` linked users...`).setFooter(FOOTER);
        await interaction.editReply({ embeds: [progressEmbed] }).catch(() => {});
      }

      for (const discordId of discordIds) {
        await updateRolesCommand.execute(interaction, { discordId, hidden: true, hypixelGuild });
        console.log(`Updated roles for ${discordId}`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      if (interaction && !extra.hidden) {
        const embed = new SuccessEmbed(`Successfully synced roles for \`${discordIds.length}\` linked users!`).setFooter(FOOTER);
        await interaction.editReply({ embeds: [embed] }).catch(() => {});
      }
    }
  }
};