const { findBlacklisted } = require("../../contracts/guildBlacklist.js");
const { findLinkedUuid } = require("../../contracts/linkedAccounts.js");
const { blacklistMessage } = require("../../contracts/blacklistEmbed.js");
const config = require("../../../config.json");

module.exports = {
  name: "guildMemberAdd",

  /** Warns staff when someone on the guild blacklist joins the Discord server. */
  async execute(member) {
    try {
      if (member.guild.id !== config.discord.bot.serverID) return;

      const entry = findBlacklisted({ discordId: member.id, uuid: findLinkedUuid(member.id) });
      if (!entry) return;

      const channel = member.client.channels.cache.get(config.discord.channels.loggingChannel);
      await channel?.send({ content: `⚠️ <@${member.id}> joined the Discord, and is on the guild blacklist.`, ...(await blacklistMessage(entry)) });
    } catch (error) {
      console.error(`Unable to check a new member against the guild blacklist: ${error.message}`);
    }
  }
};
