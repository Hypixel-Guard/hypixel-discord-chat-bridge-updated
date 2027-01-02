const { runGuildAction } = require("../../contracts/guildAction.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "set-rank",
  description: "Give a member a guild rank.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    { name: "username", description: "Minecraft Username", type: 3, required: true, autocomplete: true },
    { name: "rank", description: "Guild rank", type: 3, required: true, autocomplete: true }
  ],

  execute: async (interaction) => {
    const [name, rank] = [interaction.options.getString("username"), interaction.options.getString("rank")];
    await runGuildAction("setRank", name, rank);

    await interaction.followUp({ embeds: [new SuccessEmbed(`Set **${name}**'s guild rank to **${rank}**.`)] });
  }
};
