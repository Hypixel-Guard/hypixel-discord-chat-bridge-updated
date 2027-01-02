// People who aren't welcome in the guild, stored in data/blacklist.json:
// [{ id, uuid, username, discordId, reason, addedBy, addedAt }]. Either uuid or discordId can be null.

const { existsSync, readFileSync, writeFileSync } = require("fs");
const { randomUUID } = require("crypto");

const FILE = "data/blacklist.json";

function loadBlacklist() {
  if (!existsSync(FILE)) return [];

  const data = JSON.parse(readFileSync(FILE, "utf8"));
  if (!Array.isArray(data)) {
    throw new Error("The guild blacklist file is malformed. Please contact an administrator.");
  }

  return data;
}

function saveBlacklist(entries) {
  writeFileSync(FILE, JSON.stringify(entries, null, 2));
}

/** The entry matching the Minecraft or the Discord account, if any. */
function findBlacklisted({ uuid, discordId }, entries = loadBlacklist()) {
  return entries.find((entry) => (uuid && entry.uuid === uuid) || (discordId && entry.discordId === discordId));
}

function getBlacklistEntry(id) {
  return loadBlacklist().find((entry) => entry.id === id);
}

function addToGuildBlacklist({ uuid = null, username = null, discordId = null, reason, addedBy }) {
  const entry = { id: randomUUID(), uuid, username, discordId, reason, addedBy, addedAt: Math.floor(Date.now() / 1000) };
  saveBlacklist([...loadBlacklist(), entry]);
  return entry;
}

function removeFromGuildBlacklist(id) {
  saveBlacklist(loadBlacklist().filter((entry) => entry.id !== id));
}

function setBlacklistReason(id, reason) {
  saveBlacklist(loadBlacklist().map((entry) => (entry.id === id ? { ...entry, reason } : entry)));
  return getBlacklistEntry(id);
}

module.exports = { loadBlacklist, findBlacklisted, getBlacklistEntry, addToGuildBlacklist, removeFromGuildBlacklist, setBlacklistReason };
