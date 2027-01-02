// Who joined, left, was kicked, promoted or demoted, for the guild website. Kept in data/guildHistory.json:
// - `events`: what happened, oldest first.
// - `since`: when the bot began, in milliseconds.
// - `members`: who was in the guild at the last look, with their rank. What the bot missed while it was offline
//   shows up as a difference from this.

const { getUUID } = require("./API/mowojangAPI.js");
const config = require("../../config.json");
const fs = require("fs");

const FILE = "data/guildHistory.json";
// Hypixel's API can be a few minutes behind the chat, so someone who just joined may still be missing from it.
const SETTLE_MS = 15 * 60 * 1000;

function loadGuildHistory() {
  if (!fs.existsSync(FILE)) return { members: null, events: [] };
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function saveGuildHistory(history) {
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(history));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

/** "[VIP] Alex was promoted from Member to Elite" gives { from: "Member", to: "Elite" }. */
function parseRankChange(message) {
  const match = message.match(/ was (?:promoted|demoted) from (.+) to (.+?)\s*$/);
  return match ? { from: match[1], to: match[2] } : {};
}

/**
 * Records something the bot saw in chat. Never throws: what can't be recorded is found by the next checkGuildHistory.
 * @param {{ type: "join" | "leave" | "kick" | "promote" | "demote", username: string, at?: number, by?: string | null, from?: string, to?: string }} event
 */
async function recordGuildEvent({ type, username, at = Date.now(), by = null, from, to }) {
  if (!config.website?.staffFile) return;

  try {
    const uuid = await getUUID(username);
    const history = loadGuildHistory();
    history.events.push({ type, uuid, username, at, by, from, to });
    if (history.members) {
      if (type === "leave" || type === "kick") delete history.members[uuid];
      else history.members[uuid] = { username, rank: to ?? history.members[uuid]?.rank ?? null };
    }
    saveGuildHistory(history);
  } catch (error) {
    console.error(`Unable to record that ${username} had a "${type}" in the guild: ${error?.message ?? error}`);
  }
}

/**
 * Compares the guild with the last look, and records what the bot missed.
 * @param {{ members: { uuid: string, rank?: string, joined?: number }[], ranks?: { name: string, priority: number }[] }} guild
 * @param {(uuid: string) => string | undefined} getName
 */
function checkGuildHistory(guild, getName, now = Date.now()) {
  const history = loadGuildHistory();
  const previous = history.members;
  const recent = new Set(history.events.filter((event) => now - event.at < SETTLE_MS).map((event) => event.uuid));
  // The guild master isn't in Hypixel's list of ranks.
  const priority = (name) => guild.ranks?.find((rank) => rank.name.toLowerCase() === name.toLowerCase())?.priority ?? Infinity;

  // Joins that were only noticed later can be from before the bot began.
  const seen = history.events.filter((event) => event.type !== "join" || event.approximate === undefined);
  history.since ??= Math.min(now, ...seen.map((event) => event.at));

  const members = {};
  for (const { uuid, rank = null, joined } of guild.members) {
    const before = previous?.[uuid];
    // Left or was kicked a moment ago, and the API doesn't know yet.
    if (previous && !before && recent.has(uuid)) continue;

    const username = getName(uuid) ?? before?.username ?? "Unknown";
    const settled = !recent.has(uuid);
    members[uuid] = { username, rank: settled ? rank : before?.rank ?? rank };
    if (!previous || !settled) continue;

    if (!before) {
      // Hypixel knows exactly when they joined.
      history.events.push({ type: "join", uuid, username, at: joined ?? now, by: null, approximate: !joined });
    } else if (before.rank && rank && before.rank.toLowerCase() !== rank.toLowerCase()) {
      const type = priority(rank) >= priority(before.rank) ? "promote" : "demote";
      history.events.push({ type, uuid, username, at: now, by: null, from: before.rank, to: rank, approximate: true });
    }
  }

  for (const [uuid, member] of Object.entries(previous ?? {})) {
    if (members[uuid]) continue;
    // Joined a moment ago, and the API doesn't know yet.
    if (recent.has(uuid)) members[uuid] = member;
    else history.events.push({ type: "leave", uuid, username: member.username, at: now, by: null, approximate: true });
  }

  history.members = members;
  saveGuildHistory(history);
}

module.exports = { loadGuildHistory, recordGuildEvent, checkGuildHistory, parseRankChange };
