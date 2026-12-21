const { Embed, ErrorEmbed, SuccessEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const updateRolesCommand = require("./updateCommand.js");
const { existsSync, writeFileSync, readFileSync } = require("fs");
const config = require("../../../config.json");

module.exports = {
  name: "force-verify",
  description: "Connect Discord account to a Minecraft",
  moderatorOnly: true,
  verificationCommand: true,
  requiresBot: true,
  options: [
    {
      name: "user",
      description: "Discord user",
      type: 6,
      required: true
    },
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: true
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

      if (config.verification.roles.verified.enabled) {
        const linkedRole = guild.roles.cache.get(config.verification.roles.verified.roleId);
        if (!linkedRole) {
          throw new HypixelDiscordChatBridgeError("The verified role does not exist. Please contact an administrator.");
        }
      }

      const user = interaction.options.getUser("user");
      const username = interaction.options.getString("username");

      const { nickname, uuid } = await hypixelRebornAPI.getPlayer(username);
      const discordId = user.id;

      for (const [key, value] of Object.entries(linked)) {
        if (value === discordId) {
          delete linked[key];
        }
      }

      linked[uuid] = discordId;
      writeFileSync("data/linked.json", JSON.stringify(linked, null, 2));

      const embed = new SuccessEmbed(`<@${discordId}>'s account has been successfully linked to \`${nickname}\``).setAuthor({ name: "Successfully linked!" }).setFooter(FOOTER);

      await interaction.editReply({ embeds: [embed] });

      await updateRolesCommand.execute(interaction, { discordId });
    } catch (error) {
      console.error(error);
      // eslint-disable-next-line no-ex-assign
      error = formatError(error);

      const errorEmbed = new ErrorEmbed(`\`\`\`${error}\`\`\``).setFooter(FOOTER);

      await interaction.editReply({ embeds: [errorEmbed] });
      if (error.includes("Please follow the instructions below.")) {
        const verificationTutorialEmbed = new Embed()
          .setAuthor({ name: "Link with Hypixel Social Media" })
          .setDescription(
            `**Instructions:**\n1) Use your Minecraft client to connect to Hypixel.\n2) Once connected, and while in the lobby, right click "My Profile" in your hotbar. It is option #2.\n3) Click "Social Media" - this button is to the left of the Redstone block (the Status button).\n4) Click "Discord" - it is the second last option.\n5) Paste your Discord username into chat and hit enter. For reference: \`${interaction.user.username ?? interaction.user.tag}\`\n6) You're done! Wait around 30 seconds and then try again.\n\n**Getting "The URL isn't valid!"?**\nHypixel has limitations on the characters supported in a Discord username. Try changing your Discord username temporarily to something without special characters, updating it in-game, and trying again.`
          )
          .setImage("https://media.discordapp.net/attachments/922202066653417512/1066476136953036800/tutorial.gif")
          .setFooter(FOOTER);

        await interaction.followUp({ embeds: [verificationTutorialEmbed], ephemeral: true });
      }
    }
  }
};