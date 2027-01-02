const { runGuildAction } = require("../../contracts/guildAction.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "mute",
  description: "Mutes the given user for a given amount of time.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: true,
      autocomplete: true
    },
    {
      name: "time",
      description: "Time",
      type: 3,
      required: true
    }
  ],

  execute: async (interaction) => {
    const [name, time] = [interaction.options.getString("username"), interaction.options.getString("time")];
    const isEveryone = name.toLowerCase() === "everyone";
    await runGuildAction(isEveryone ? "muteGuild" : "mute", name, time);

    const embed = new SuccessEmbed(`Successfully muted **${name}** for ${time}.`);

    await interaction.followUp({
      embeds: [embed]
    });
  }
};
