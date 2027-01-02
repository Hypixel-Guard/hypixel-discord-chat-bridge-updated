const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { Embed } = require("../../contracts/embedHandler.js");

// "1. [MVP+] Name 123,456 Guild Experience"
const TOP_LINE = /^(\d+)\. (?:\[[^\]]+\] )?(\w+) ([\d,]+) Guild Experience$/;

module.exports = {
  name: "guildtop",
  description: "Top 10 members with the most guild experience.",
  requiresBot: true,
  options: [
    {
      name: "time",
      description: "Days Ago",
      type: 3,
      required: false
    }
  ],

  execute: async (interaction) => {
    const time = interaction.options.getString("time");

    const cachedMessages = [];
    const messages = new Promise((resolve) => {
      const listener = (message) => {
        message = message.toString().trim();
        cachedMessages.push(message);

        if (message.startsWith("10.") && message.endsWith("Guild Experience")) {
          bot.removeListener("message", listener);
          resolve(cachedMessages);
        }
      };

      bot.on("message", listener);
      bot.chat(`/g top ${time || ""}`);

      setTimeout(() => {
        bot.removeListener("message", listener);
        resolve(cachedMessages);
      }, 1000);
    });

    const message = await messages;
    // Other chat can arrive in between, so only lines that are really part of the list are used.
    const members = message.map((line) => line.match(TOP_LINE)).filter(Boolean);
    if (members.length === 0) {
      throw new HypixelDiscordChatBridgeError("Could not retrieve the top 10 guild members.");
    }

    const description = members.map(([, position, name, experience]) => `\`${position}.\` **${name}** - \`${experience}\` Guild Experience\n`).join("");

    const embed = new Embed().setAuthor({ name: "Top 10 Guild Members" }).setDescription(description);

    return await interaction.followUp({ embeds: [embed] });
  }
};
