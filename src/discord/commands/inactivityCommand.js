const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { Embed, SuccessEmbed, FOOTER } = require("../../contracts/embedHandler.js");
const ms = require("ms");
const { removeExpiredInactivity, submitInactivity, describeExpiry } = require("../../contracts/inactivity.js");

module.exports = {
  name: "inactivity",
  description: "Send an inactivity notice to the guild staff",
  inactivityCommand: true,
  guildOnly: true,
  linkedOnly: true,
  verifiedOnly: true,
  removeExpiredInactivity,
  options: [
    {
      name: "time",
      description: "The time you are inactive for (e.g. 1d, 72h, 2w)",
      type: 3,
      required: true
    },
    {
      name: "reason",
      description: "The reason you are going away",
      type: 3,
      required: false
    }
  ],

  execute: async (interaction) => {
    const time = Math.floor(ms(interaction.options.getString("time")) / 1000);
    if (isNaN(time)) {
      throw new HypixelDiscordChatBridgeError("Please input a valid time");
    }

    const { entry, alreadyActive } = await submitInactivity({ discordId: interaction.user.id, seconds: time, reason: interaction.options.getString("reason") });
    if (alreadyActive) {
      const embed = new Embed()
        .setTitle("Inactivity Failed")
        .setDescription(`You are already inactive ${describeExpiry(entry)}`)
        .setFooter(FOOTER);
      return await interaction.followUp({ embeds: [embed] });
    }

    const inactivityResponse = new SuccessEmbed(`Inactivity request has been successfully sent to the guild staff.`).setFooter(FOOTER);
    await interaction.followUp({ embeds: [inactivityResponse] });
  }
};
