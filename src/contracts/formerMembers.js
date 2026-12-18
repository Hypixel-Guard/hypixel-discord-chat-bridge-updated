// Who has ever been in the guild, for the Veteran role. Two sources:
// - data/gexpHistory.json: the GEXP tracker keeps every member it has seen since tracking started.
// - data/formerMembers.json: { [uuid]: { recordedAt } }, players recorded by role sync, e.g. someone who
//   left before GEXP tracking started but still had the guild member or a rank role on Discord.

const { existsSync, readFileSync, statSync, writeFileSync } = require("fs");

const FORMER_MEMBERS_FILE = "data/formerMembers.json";
const GEXP_HISTORY_FILE = "data/gexpHistory.json";

const normalizeUUID = (uuid) => String(uuid ?? "").replace(/-/g, "").toLowerCase();

// The GEXP history can be large, so it's only re-read when the file changes.
let historyCache = { mtimeMs: null, uuids: new Set() };

function getGexpHistoryUUIDs() {
  if (!existsSync(GEXP_HISTORY_FILE)) return new Set();

  const { mtimeMs } = statSync(GEXP_HISTORY_FILE);
  if (historyCache.mtimeMs !== mtimeMs) {
    try {
      const members = JSON.parse(readFileSync(GEXP_HISTORY_FILE, "utf8"))?.members ?? {};
      historyCache = { mtimeMs, uuids: new Set(Object.keys(members).map(normalizeUUID)) };
    } catch {
      // A half-written or broken file shouldn't stop role updates; the recorded list still works.
      return historyCache.uuids;
    }
  }

  return historyCache.uuids;
}

function loadFormerMembers() {
  if (!existsSync(FORMER_MEMBERS_FILE)) return {};

  try {
    const data = JSON.parse(readFileSync(FORMER_MEMBERS_FILE, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function hasBeenGuildMember(uuid) {
  const id = normalizeUUID(uuid);
  return Object.hasOwn(loadFormerMembers(), id) || getGexpHistoryUUIDs().has(id);
}

function recordGuildMember(uuid) {
  const id = normalizeUUID(uuid);
  const formerMembers = loadFormerMembers();
  if (Object.hasOwn(formerMembers, id)) return;

  formerMembers[id] = { recordedAt: new Date().toISOString() };
  writeFileSync(FORMER_MEMBERS_FILE, JSON.stringify(formerMembers, null, 2));
}

/**
 * Records many players at once with a single write. Returns how many weren't recorded before.
 * @param {string[]} uuids
 * @param {string} [source] where they were found, kept for reference
 */
function recordGuildMembers(uuids, source) {
  const formerMembers = loadFormerMembers();
  let added = 0;
  for (const uuid of uuids) {
    const id = normalizeUUID(uuid);
    if (!id || Object.hasOwn(formerMembers, id)) continue;

    formerMembers[id] = { recordedAt: new Date().toISOString(), ...(source ? { source } : {}) };
    added++;
  }

  if (added > 0) writeFileSync(FORMER_MEMBERS_FILE, JSON.stringify(formerMembers, null, 2));
  return added;
}

module.exports = { hasBeenGuildMember, recordGuildMember, recordGuildMembers };
