const config = require("../../config.json");

// "{username} » {message}" from the config, as a pattern for reading a relayed Discord message back.
const RELAYED = new RegExp(
  `^${config.minecraft.bot.messageFormat
    .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
    .replace("{username}", "(?<username>.+?)(?: replying to .+?)?")
    .replace("{message}", "(?<text>.*)")}$`
);

/**
 * Who sent a chat line and what they said. For a Discord message, that's the Discord user rather than the bot relaying it.
 * @param {string} message
 * @returns {{ username?: string, text?: string }}
 */
const readChatLine = (message) => {
  const { username, text } = message.match(/^(?:\[[^\]]+\] )?(?<username>\w+)(?: \[[^\]]+\])?: (?<text>.+)$/)?.groups ?? {};
  const sender = username === bot.username ? text.match(RELAYED)?.groups : { username, text };

  return { username: sender?.username, text: sender?.text?.trim() };
};

module.exports = { readChatLine };
