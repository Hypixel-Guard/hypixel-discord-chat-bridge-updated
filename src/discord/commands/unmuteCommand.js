const { runGuildAction } = require("../../contracts/guildAction.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "unmute",
  description: "Unmutes the given user.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: true,
      autocomplete: true
    }
  ],

  execute: async (interaction) => {
    const name = interaction.options.getString("username");
    const isEveryone = name.toLowerCase() === "everyone";
    await runGuildAction(isEveryone ? "unmuteGuild" : "unmute", name);

    const embed = new SuccessEmbed(`Successfully unmuted **${name}**.`).setAuthor({ name: "Unmute" });

    await interaction.followUp({ embeds: [embed] });
  }
};
