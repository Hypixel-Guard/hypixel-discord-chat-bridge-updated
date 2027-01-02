const app = require("./../../Application.js");
const { Embed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "restart",
  description: "Restarts the bot.",
  moderatorOnly: true,

  execute: async (interaction) => {
    const restartEmbed = new Embed().setTitle("Restarting...").setDescription("The bot is restarting. This might take few seconds.");

    await interaction.followUp({ embeds: [restartEmbed] });

    await app.restart();

    const successfulRestartEmbed = new Embed().setTitle("Success").setDescription("The bot has restarted and is reconnecting to Discord and Hypixel.");
    await interaction.followUp({ embeds: [successfulRestartEmbed] });
  }
};
