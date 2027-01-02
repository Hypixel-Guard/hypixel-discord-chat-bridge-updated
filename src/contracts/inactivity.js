// Shared access to data/inactivity.json: { [uuid]: { id, reason, expire, addedBy? } }
// `expire` is a unix timestamp in seconds, or null for a notice that never expires (staff-added only).

const HypixelDiscordChatBridgeError = require("./errorHandler.js");
const { Embed, FOOTER } = require("./embedHandler.js");
const { getUsername } = require("./API/mowojangAPI.js");
const { loadLinked } = require("./linkedAccounts.js");
const config = require("../../config.json");
const { existsSync, readFileSync, writeFileSync } = require("fs");

const FILE = "data/inactivity.json";

function loadInactivity() {
  if (!existsSync(FILE)) return {};

  const data = JSON.parse(readFileSync(FILE, "utf8"));
  if (!data || typeof data !== "object") {
    throw new Error("The inactivity data file is malformed. Please contact an administrator.");
  }

  return data;
}

function saveInactivity(inactivity) {
  writeFileSync(FILE, JSON.stringify(inactivity, null, 2));
}

function isIndefinite(entry) {
  return entry?.expire === null;
}

/** @param {number} [now] unix seconds */
function isNoticeActive(entry, now = Math.floor(Date.now() / 1000)) {
  return Boolean(entry) && (isIndefinite(entry) || now < Number(entry.expire));
}

/** Notices that are still in effect, keyed by uuid. */
function getActiveInactivity(now) {
  return Object.fromEntries(Object.entries(loadInactivity()).filter(([, entry]) => isNoticeActive(entry, now)));
}

function removeExpiredInactivity(now = Math.floor(Date.now() / 1000)) {
  const inactivity = loadInactivity();
  for (const [uuid, entry] of Object.entries(inactivity)) {
    if (!isNoticeActive(entry, now)) delete inactivity[uuid];
  }
  saveInactivity(inactivity);
}

/** "until <t:..:F> (<t:..:R>)" or "indefinitely", for Discord messages. */
function describeExpiry(entry) {
  return isIndefinite(entry) ? "indefinitely" : `until <t:${entry.expire}:F> (<t:${entry.expire}:R>)`;
}

/**
 * Adds someone's own notice and tells staff about it. Used by /inactivity and by the guild website.
 * @param {{ discordId: string, uuid?: string, seconds: number, reason?: string | null }} request - `uuid` picks one of several linked accounts.
 * @returns {Promise<{ entry: { id: string, reason: string, expire: number | null }, alreadyActive: boolean }>}
 */
async function submitInactivity({ discordId, uuid: wanted, seconds, reason }) {
  const { enabled, channel: channelId, maxInactivityTime } = config.verification.inactivity;
  if (!enabled) throw new HypixelDiscordChatBridgeError("Inactivity notices are turned off.");

  const uuid = Object.entries(loadLinked()).find(([uuid, id]) => id === discordId && (!wanted || uuid === wanted))?.[0];
  if (!uuid) throw new HypixelDiscordChatBridgeError("You are not linked to a Minecraft account.");

  const current = loadInactivity()[uuid];
  if (isNoticeActive(current)) return { entry: current, alreadyActive: true };

  if (seconds > maxInactivityTime * 86400) {
    throw new HypixelDiscordChatBridgeError(
      `You can only request inactivity for ${maxInactivityTime} day(s) or less. Please contact an administrator if you need more time.`
    );
  }
  if (seconds < 0) throw new HypixelDiscordChatBridgeError("Time can't be in the past");

  const channel = client.channels.cache.get(channelId);
  if (channel === undefined) throw new HypixelDiscordChatBridgeError("Inactivity channel not found. Please contact an administrator.");

  const username = await getUsername(uuid);
  const date = Math.floor(Date.now() / 1000);
  const entry = { id: discordId, reason: reason || "None", expire: date + seconds };
  const embed = new Embed()
    .setTitle("Inactivity Request")
    .setDescription(
      `\`User:\` <@${discordId}>\n\`Username:\` ${username}\n\`Requested:\` <t:${date}:F> (<t:${date}:R>)\n\`Expiration:\` <t:${entry.expire}:F> (<t:${entry.expire}:R>)\n\`Reason:\` ${entry.reason}`
    )
    .setThumbnail(`https://www.mc-heads.net/avatar/${username}`)
    .setFooter(FOOTER);

  // Read again, as someone else may have added one while the username was looked up.
  const inactivity = loadInactivity();
  if (isNoticeActive(inactivity[uuid])) return { entry: inactivity[uuid], alreadyActive: true };
  inactivity[uuid] = entry;
  saveInactivity(inactivity);
  await channel.send({ embeds: [embed] });
  return { entry, alreadyActive: false };
}

module.exports = { submitInactivity, loadInactivity, saveInactivity, isIndefinite, isNoticeActive, getActiveInactivity, removeExpiredInactivity, describeExpiry };
