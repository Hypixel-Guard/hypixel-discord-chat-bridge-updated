const { runGuildAction } = require("../../contracts/guildAction.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");
const { recordGuildJoinSource } = require("../../contracts/guildJoinAttribution.js");

module.exports = {
  name: "invite",
  description: "Invites the given user to the guild.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: true
    }
  ],

  execute: async (interaction) => {
    const name = interaction.options.getString("username");
    await runGuildAction("invite", name);
    recordGuildJoinSource(name, { discordId: interaction.user.id, discordName: interaction.user.username, method: "invited them (/invite)" });

    const embed = new SuccessEmbed(`Successfully invited **${name}** to the guild.`);

    await interaction.followUp({
      embeds: [embed]
    });
  }
};
