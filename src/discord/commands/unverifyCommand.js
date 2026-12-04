const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed, ErrorEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const { getUsername } = require("../../contracts/API/mowojangAPI.js");
const { existsSync, writeFileSync, readFileSync } = require("fs");

module.exports = {
  name: "unverify",
  description: "Remove your linked Minecraft account",
  requiresBot: true,
  verificationCommand: true,

  execute: async (interaction) => {
    try {
      if (!existsSync("data/linked.json")) {
        throw new HypixelDiscordChatBridgeError("The linked data file does not exist. Please contact an administrator.");
      }

      let linked;
      try {
        linked = JSON.parse(readFileSync("data/linked.json", "utf8"));
      } catch {
        throw new HypixelDiscordChatBridgeError("The linked data file is malformed. Please contact an administrator.");
      }

      if (!linked || typeof linked !== "object" || Array.isArray(linked)) {
        throw new HypixelDiscordChatBridgeError("The linked data file is malformed. Please contact an administrator.");
      }

      const uuid = Object.entries(linked).find(([, value]) => value === interaction.user.id)?.[0];
      if (uuid === undefined) {
        throw new HypixelDiscordChatBridgeError(`You are not verified. Please run /verify to continue.`);
      }

      for (const [key, value] of Object.entries(linked)) {
        if (value === interaction.user.id) {
          delete linked[key];
        }
      }
      writeFileSync("data/linked.json", JSON.stringify(linked, null, 2));

      const username = await getUsername(uuid).catch(() => uuid);
      const updateRole = new SuccessEmbed(`You have successfully unlinked \`${username}\`. Run \`/verify\` to link a new account.`);
      await interaction.editReply({ embeds: [updateRole] });
      const updateRolesCommand = require("./updateCommand.js");
      if (updateRolesCommand === undefined) {
        throw new HypixelDiscordChatBridgeError("The update command does not exist. Please contact an administrator.");
      }

      await updateRolesCommand.execute(interaction, { hidden: true });
    } catch (error) {
      const errorEmbed = new ErrorEmbed(`\`\`\`${error}\`\`\``).setFooter(FOOTER);

      await interaction.editReply({ embeds: [errorEmbed] });
    }
  }
};