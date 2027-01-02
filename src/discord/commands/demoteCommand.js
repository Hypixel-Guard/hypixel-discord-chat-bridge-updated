const { runGuildAction } = require("../../contracts/guildAction.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "demote",
  description: "Demotes the given user by one guild rank.",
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
    await runGuildAction("demote", name);

    const embed = new SuccessEmbed(`Successfully demoted \`${name}\` by one guild rank.`);

    await interaction.followUp({
      embeds: [embed]
    });
  }
};
