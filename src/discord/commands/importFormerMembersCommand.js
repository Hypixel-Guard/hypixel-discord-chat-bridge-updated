// One-off: fills data/formerMembers.json from the "Member Joined/Left/Kicked" messages the bot has posted in the
// logging channel over the years, so the Veteran role also reaches people who left before GEXP tracking started.
// Safe to run more than once. Delete this file once it has been run.
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");
const { getUUID } = require("../../contracts/API/mowojangAPI.js");
const { recordGuildMembers } = require("../../contracts/formerMembers.js");
const config = require("../../../config.json");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EVENT_TITLE = /^Member (Joined|Left|Kicked)$/;

/** The player's name from one of the bot's join/leave/kick embeds, or null. */
function getEventUsername(embed) {
  const title = embed.author?.name ?? embed.title ?? "";
  if (!EVENT_TITLE.test(title.trim())) return null;

  // The bot's guild events use the player's Minecraft head. Another bot posts Discord server joins and leaves
  // in the same channel with the same titles but a Discord avatar, and those are skipped here.
  return (embed.author?.iconURL ?? embed.thumbnail?.url ?? "").match(/mc-heads\.net\/avatar\/([A-Za-z0-9_]{1,16})/i)?.[1] ?? null;
}

async function lookUpUUID(username) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await getUUID(username);
    } catch (error) {
      if (String(error).includes("Invalid username")) return null;
      // Rate limited or a network blip: wait and try again.
      await delay(30000);
    }
  }

  return null;
}

module.exports = {
  name: "import-former-members",
  description: "One-off: record everyone from the old join/leave/kick logs as a former member, for the Veteran role.",
  moderatorOnly: true,

  execute: async (interaction) => {
    const channel = await interaction.client.channels.fetch(config.discord.channels.loggingChannel).catch(() => null);
    if (!channel?.messages) {
      throw new HypixelDiscordChatBridgeError("The logging channel couldn't be found.");
    }

    const progress = (text) => interaction.editReply({ embeds: [new SuccessEmbed(text)] }).catch(() => {});

    // 1. Read the whole channel history for the player names.
    const usernames = new Set();
    let before;
    let scanned = 0;
    while (true) {
      const messages = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (messages.size === 0) break;

      for (const message of messages.values()) {
        for (const embed of message.embeds) {
          const username = getEventUsername(embed);
          if (username) usernames.add(username.toLowerCase());
        }
      }

      scanned += messages.size;
      before = messages.last().id;
      if (scanned % 2000 === 0) await progress(`Reading the logging channel... ${scanned.toLocaleString("en-US")} messages so far.`);
    }

    // 2. Look up each name's account. Names are the ones they had at the time, so renamed players may not be found.
    const uuids = [];
    const notFound = [];
    let checked = 0;
    for (const username of usernames) {
      const uuid = await lookUpUUID(username);
      if (uuid) uuids.push(uuid);
      else notFound.push(username);

      checked++;
      if (checked % 50 === 0) await progress(`Looking up players... ${checked}/${usernames.size}.`);
      await delay(150);
    }

    // 3. Save them in one go.
    const added = recordGuildMembers(uuids, "logging channel import");

    await progress(
      `Read **${scanned.toLocaleString("en-US")}** messages and found **${usernames.size}** player names.\n` +
        `Recorded **${added}** new former members (${uuids.length - added} were already known).\n` +
        `**${notFound.length}** names no longer exist, most likely because the player renamed.\n\n` +
        `Run \`/force-update everyone:True\` to give linked former members the Veteran role.`
    );
  },

  getEventUsername
};
