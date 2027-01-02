const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");

module.exports = {
  name: "purge",
  description: "Purge x messages from a channel.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    {
      name: "amount",
      description: "The amount of messages to purge. (5 by default)",
      type: 4,
      required: false
    }
  ],

  execute: async (interaction) => {
    const amount = interaction.options.getInteger("amount") ?? 5;
    if (amount < 1 || amount > 100) {
      throw new HypixelDiscordChatBridgeError("You can only purge between 1 and 100 messages.");
    }

    // Discord can't bulk delete messages older than 14 days. `true` skips those instead of failing on the whole lot.
    const deleted = await interaction.channel.bulkDelete(amount, true);

    const skipped = deleted.size < amount ? " Messages older than 14 days can't be purged." : "";
    await interaction.followUp({ embeds: [new SuccessEmbed(`Deleted ${deleted.size} message${deleted.size === 1 ? "" : "s"}.${skipped}`)] });
  }
};
