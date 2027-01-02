// Saves every member's stats once a day, for the graphs on the guild website's My page.
// Kept in data/memberStats.json as { [uuid]: { [date]: { level, skills, catacombs, networth, bedwars } } }.

const { getPlayerVariableStats } = require("../../contracts/getVariableStats.js");
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getDungeons } = require("../../../API/stats/dungeons.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { isSkyblockApiError } = require("../../contracts/rankRules.js");
const config = require("../../../config.json");
const cron = require("node-cron");
const fs = require("fs");

const FILE = "data/memberStats.json";
// Each member takes 3 requests to Hypixel, so this is about 10 a minute. That leaves plenty for commands and auto rank.
const PAUSE_MS = 18000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadMemberStats() {
  return fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
}

function saveMemberStats(stats) {
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(stats));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

async function fetchStats(uuid, guild) {
  const [player, skyblock] = await Promise.all([
    hypixelRebornAPI.getPlayer(uuid),
    // The same profile as the requirements use, so switching profiles doesn't make the graph jump.
    getLatestProfile(uuid, { museum: true, bestProfile: true }).catch((error) => {
      if (isSkyblockApiError(error)) throw error;
      return { profile: null, profileData: null };
    })
  ]);

  const stats = await getPlayerVariableStats(uuid, guild, player, skyblock);
  const number = (value, digits = 0) => Number(Number(value).toFixed(digits)) || 0;
  const entry = { bedwars: number(stats.bedwarsStar) };
  // Without a profile, SkyBlock stats would read as a drop to 0.
  if (skyblock.profile) {
    entry.level = number((skyblock.profile.leveling?.experience ?? 0) / 100, 2);
    entry.catacombs = number(getDungeons(skyblock.profile)?.dungeons?.levelWithProgress ?? 0, 2);
    // These read as 0 when someone has their API off for them, which would also look like a drop.
    if (number(stats.skyblockSkillsAverageLevel) > 0) entry.skills = number(stats.skyblockSkillsAverageLevel, 2);
    if (number(stats.skyblockNetworth) > 0) entry.networth = number(stats.skyblockNetworth);
  }
  return entry;
}

let running = false;

/** Saves today's stats of everyone who doesn't have them yet. After a restart it goes on where it stopped. */
async function trackMemberStats({ pause = PAUSE_MS } = {}) {
  if (running) return;

  running = true;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const guild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
    const saved = loadMemberStats();
    for (const { uuid } of guild.members.filter((member) => !saved[member.uuid]?.[today])) {
      try {
        saved[uuid] = { ...saved[uuid], [today]: await fetchStats(uuid, guild) };
        saveMemberStats(saved);
      } catch (error) {
        // The next run tries this member again.
        console.error(`Unable to track the stats of ${uuid}: ${error?.message ?? error}`);
      }
      await delay(pause);
    }
  } finally {
    running = false;
  }
}

let started = false;

function startStatTracking() {
  if (started || !config.website?.enabled || !config.website.staffFile || !config.website.trackStats) return;

  started = true;
  const run = () => trackMemberStats().catch((error) => console.error(`Unable to track member stats: ${error?.message ?? error}`));
  // Every hour, but each member is only saved once a day, so this is for new days, new members and failed requests.
  cron.schedule("40 * * * *", run);
}

module.exports = { loadMemberStats, startStatTracking, trackMemberStats };
