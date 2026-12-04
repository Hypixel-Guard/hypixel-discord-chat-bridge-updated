const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const { SuccessEmbed, ErrorEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const { existsSync, readFileSync } = require("fs");

module.exports = {
  name: "linked",
  description: "View who a user is linked to",
  moderatorOnly: true,
  verificationCommand: true,
  options: [
    {
      name: "user",
      description: "Discord User",
      type: 6,
      required: false
    },
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: false
    }
  ],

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

      const user = interaction.options.getUser("user");
      const name = interaction.options.getString("username");
      if (!user && !name) {
        throw new HypixelDiscordChatBridgeError("Please provide a user or a name.");
      }

      if (user && !name) {
        const uuid = Object.entries(linked).find(([, value]) => value === user.id)?.[0];
        if (uuid === undefined) {
          throw new HypixelDiscordChatBridgeError("This user is not linked.");
        }

        const username = await getUsername(uuid);
        const embed = new SuccessEmbed(`<@${user.id}> is linked to \`${username}\` (\`${uuid}\`).`);
        await interaction.followUp({ embeds: [embed], ephemeral: true });
      } else if (!user && name) {
        const uuid = await getUUID(name);
        if (uuid === undefined) {
          throw new HypixelDiscordChatBridgeError("This user does not exist.");
        }

        const discordID = linked[uuid];
        if (discordID === undefined) {
          throw new HypixelDiscordChatBridgeError("This user is not linked.");
        }

        const embed = new SuccessEmbed(`\`${name}\` (\`${uuid}\`) is linked to <@${discordID}>.`);

        await interaction.followUp({ embeds: [embed], ephemeral: true });
      } else {
        throw new HypixelDiscordChatBridgeError("Please provide a user or a name, not both.");
      }
    } catch (error) {
      const errorEmbed = new ErrorEmbed(`\`\`\`${error}\`\`\``).setFooter(FOOTER);

      await interaction.editReply({ embeds: [errorEmbed] });
    }
  }
};