// Saves every member's stats once a day, for the guild website.
// - data/memberStats.json: { [uuid]: { [date]: { level, skills, overflow, catacombs, networth, bedwars } } }, for the graphs.
// - data/memberRankStats.json: { [uuid]: { skyblockDay, playerDay, stats } }, the latest value of everything the auto
//   rank rules look at. The days say when each half was last saved.
//
// Most of it comes for free: commands and auto rank fetch the same data, and the first time each day it's used here too.
// Only what's still missing in the second half of the day (UTC) is asked from Hypixel.

const { getBestProfile, getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getPlayerVariableStats } = require("../../contracts/getVariableStats.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { getPromotionRules, isSkyblockApiError } = require("../../contracts/rankRules.js");
const { onFetchedStats } = require("../../contracts/fetchedStats.js");
const { getDungeons } = require("../../../API/stats/dungeons.js");
const { getMuseum } = require("../../../API/functions/getMuseum.js");
const config = require("../../../config.json");
const cron = require("node-cron");
const fs = require("fs");

const STATS_FILE = "data/memberStats.json";
const RANK_STATS_FILE = "data/memberRankStats.json";
// Each member takes up to 3 requests to Hypixel, so this is at most about 10 a minute.
const PAUSE_MS = 18000;
const ASK_FROM_HOUR_UTC = 12;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const getToday = () => new Date().toISOString().slice(0, 10);

const load = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
const loadMemberStats = () => load(STATS_FILE);
const loadRankStats = () => load(RANK_STATS_FILE);

function save(file, data) {
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}

/** @param {"skyblockDay" | "playerDay"} half */
function saveHalf(uuid, half, entry, variables) {
  const isSkyblock = (key) => key.startsWith("skyblock");
  const wanted = new Set(getPromotionRules().flatMap((rule) => Object.keys(rule.requirements ?? {})));
  const values = [...wanted].filter((key) => isSkyblock(key) === (half === "skyblockDay")).map((key) => [key, variables[key]]);

  const today = getToday();
  const stats = loadMemberStats();
  stats[uuid] = { ...stats[uuid], [today]: { ...stats[uuid]?.[today], ...entry } };
  save(STATS_FILE, stats);

  const rankStats = loadRankStats();
  rankStats[uuid] = { ...rankStats[uuid], [half]: today, stats: { ...rankStats[uuid]?.stats, ...Object.fromEntries(values) } };
  save(RANK_STATS_FILE, rankStats);
}

const number = (value, digits = 0) => Number(Number(value).toFixed(digits)) || 0;
// Only the player's own numbers are used, so it doesn't matter which guild this gets.
const NO_GUILD = { name: "", members: [] };
const NO_PROFILE = { profile: null, profileData: null };

/** @param {{ profile: object | null, profileData: object | null, museum?: object | null }} skyblock */
async function saveSkyblock(uuid, skyblock) {
  // @ts-ignore
  const variables = await getPlayerVariableStats(uuid, NO_GUILD, {}, skyblock);
  const entry = {};
  // Without a profile, SkyBlock stats would read as a drop to 0.
  if (skyblock.profile) {
    entry.level = number((skyblock.profile.leveling?.experience ?? 0) / 100, 2);
    entry.catacombs = number(getDungeons(skyblock.profile)?.dungeons?.levelWithProgress ?? 0, 2);
    // These read as 0 when someone has their API off for them, which would also look like a drop.
    if (number(variables.skyblockSkillsAverageLevel) > 0) entry.skills = number(variables.skyblockSkillsAverageLevel, 2);
    if (number(variables.skyblockSkillsOverflowAverageLevel) > 0) entry.overflow = number(variables.skyblockSkillsOverflowAverageLevel, 2);
    if (number(variables.skyblockNetworth) > 0) entry.networth = number(variables.skyblockNetworth);
  }
  saveHalf(uuid, "skyblockDay", entry, variables);
}

async function savePlayer(uuid, player) {
  // @ts-ignore
  const variables = await getPlayerVariableStats(uuid, NO_GUILD, player, NO_PROFILE);
  saveHalf(uuid, "playerDay", { bedwars: number(variables.bedwarsStar) }, variables);
}

let members = new Set();
const busy = new Set();

/** Whose stats to keep. Others that commands look up are ignored. */
function setTrackedMembers(guildMembers) {
  members = new Set(guildMembers.map(({ uuid }) => uuid));
}

/** Runs `action` unless this half of someone's day is saved or being saved already. */
async function once(uuid, half, action) {
  const key = `${half}:${uuid}`;
  if (!members.has(uuid) || busy.has(key) || loadRankStats()[uuid]?.[half] === getToday()) return false;

  busy.add(key);
  try {
    await action();
    return true;
  } finally {
    busy.delete(key);
  }
}

/**
 * Uses profiles a command fetched. The best one counts, like for the requirements, so switching profiles doesn't make the
 * graph jump. Networth also needs the museum, which is one more request unless the command just fetched it.
 */
function useProfiles(fetchedUuid, profiles) {
  const uuid = fetchedUuid.replace(/-/g, "");
  return once(uuid, "skyblockDay", async () => {
    const profileData = getBestProfile(profiles, uuid);
    if (!profileData) return;
    const { museum } = await getMuseum(profileData.profile_id, uuid);
    await saveSkyblock(uuid, { profile: profileData.members[uuid], profileData, museum });
  });
}

function usePlayer(player) {
  const uuid = String(player?.uuid ?? "").replace(/-/g, "");
  return once(uuid, "playerDay", () => savePlayer(uuid, player));
}

async function askForMissing(uuid) {
  const askedPlayer = await once(uuid, "playerDay", async () => savePlayer(uuid, await hypixelRebornAPI.getPlayer(uuid)));
  const askedSkyblock = await once(uuid, "skyblockDay", async () => {
    const skyblock = await getLatestProfile(uuid, { museum: true, bestProfile: true }).catch((error) => {
      if (isSkyblockApiError(error)) throw error;
      return NO_PROFILE;
    });
    await saveSkyblock(uuid, skyblock);
  });
  return askedPlayer || askedSkyblock;
}

let running = false;

/** Asks Hypixel for what today's commands and auto rank didn't bring in. After a restart it goes on where it stopped. */
async function trackMemberStats({ pause = PAUSE_MS, hour = new Date().getUTCHours() } = {}) {
  if (running) return;

  running = true;
  try {
    const guild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
    setTrackedMembers(guild.members);
    for (const { uuid } of guild.members) {
      // Early in the day there's a good chance it still comes in by itself. Someone new doesn't have to wait for that.
      const saved = loadRankStats()[uuid];
      if (hour < ASK_FROM_HOUR_UTC && saved?.skyblockDay && saved?.playerDay) continue;

      let asked = true;
      try {
        asked = await askForMissing(uuid);
      } catch (error) {
        // The next run tries this member again.
        console.error(`Unable to track the stats of ${uuid}: ${error?.message ?? error}`);
      }
      if (asked) await delay(pause);
    }
  } finally {
    running = false;
  }
}

let started = false;

function startStatTracking() {
  if (started || !config.website?.enabled || !config.website.staffFile || !config.website.trackStats) return;

  started = true;
  onFetchedStats({ profiles: useProfiles, player: usePlayer });
  const run = () => trackMemberStats().catch((error) => console.error(`Unable to track member stats: ${error?.message ?? error}`));
  // Every hour, but each member is only saved once a day, so this is for new days, new members and failed requests.
  cron.schedule("40 * * * *", run);
}

module.exports = { loadMemberStats, loadRankStats, setTrackedMembers, startStatTracking, trackMemberStats, useProfiles, usePlayer };
