// Players auto rank must never demote, stored in data/demotionBlacklist.json:
// { [uuid]: { username, reason, addedBy, addedAt } }. They can still be promoted.

const { existsSync, readFileSync, writeFileSync } = require("fs");

const FILE = "data/demotionBlacklist.json";

const normalizeUUID = (uuid) => String(uuid ?? "").replace(/-/g, "").toLowerCase();

function loadDemotionBlacklist() {
  if (!existsSync(FILE)) return {};

  const data = JSON.parse(readFileSync(FILE, "utf8"));
  if (!data || typeof data !== "object") {
    throw new Error("The demotion blacklist file is malformed. Please contact an administrator.");
  }

  return data;
}

function saveDemotionBlacklist(blacklist) {
  writeFileSync(FILE, JSON.stringify(blacklist, null, 2));
}

function isDemotionBlacklisted(uuid, blacklist = loadDemotionBlacklist()) {
  return Object.hasOwn(blacklist, normalizeUUID(uuid));
}

module.exports = { loadDemotionBlacklist, saveDemotionBlacklist, isDemotionBlacklisted, normalizeUUID };
