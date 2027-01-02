// Writes the data for the guild website (the hypixel-guard-website repository), to two files:
// - `file` has what everyone may see. Nothing private (Discord links, inactivity, blacklist) may ever go in it.
// - `staffFile` has what the website only shows after a Discord login: everything to staff, and to members what's about them.

const { loadInactivity, isNoticeActive } = require("../../contracts/inactivity.js");
const { checkGuildHistory, loadGuildHistory } = require("../../contracts/guildHistory.js");
const { getCommandStats } = require("../../contracts/commandStats.js");
const { calculateMemberActivity } = require("../../contracts/gexpActivity.js");
const { loadMemberStats, loadRankStats, setTrackedMembers } = require("./statTracker.js");
const { startWebsiteRequests } = require("./websiteRequests.js");
const { populateUsernames, refreshGexpHistory } = require("./gexpTracker.js");
const { loadBlacklist, findBlacklisted } = require("../../contracts/guildBlacklist.js");
const { loadLinked } = require("../../contracts/linkedAccounts.js");
const { describeCompetition } = require("../../contracts/competition.js");
const { titleCaseCamel } = require("../../contracts/helperFunctions.js");
const {
  formatAmount,
  formatPlayerAmount,
  getFromRanks,
  getPromotionRules,
  getRequiredToHave,
  getRequirementResults,
  getTargetRank,
  passesRequirements
} = require("../../contracts/rankRules.js");
const config = require("../../../config.json");
const cron = require("node-cron");
const path = require("path");
const fs = require("fs");

/** Guild GEXP per day. Former members count too, as they earned it while they were in the guild. */
function getGuildDays(members) {
  const days = {};
  for (const member of Object.values(members)) {
    for (const [date, gexp] of Object.entries(member.days ?? {})) {
      days[date] = (days[date] ?? 0) + Number(gexp);
    }
  }

  return Object.fromEntries(Object.entries(days).sort(([a], [b]) => a.localeCompare(b)));
}

/** Hypixel starts its day later than UTC does, so counting back from today would show 0 for everyone for a few hours. */
function getLatestDay(days) {
  const latest = Object.keys(days).at(-1);
  return latest ? new Date(latest) : new Date();
}

function buildWebsiteData(guild, history) {
  const days = getGuildDays(history.members);
  const end = getLatestDay(days);
  const { requirements = {}, requiredToHave = 0 } = config.minecraft.guildRequirements ?? {};

  return {
    version: 1,
    updatedAt: history.updatedAt,
    guild: { name: guild.name, tag: guild.tag ?? null, created: guild.created ?? null },
    requirements: {
      weeklyGexp: config.minecraft.gexpTracking?.kickThresholds?.weekly ?? null,
      requiredToHave,
      stats: Object.entries(requirements).map(([key, required]) => ({ name: titleCaseCamel(key), required: formatAmount(required) }))
    },
    days,
    members: guild.members.map((member) => {
      const entry = history.members[member.uuid];
      const total = (length) => calculateMemberActivity(entry?.days, length, end).total;
      return {
        name: entry?.username ?? "Unknown",
        rank: member.rank ?? "Member",
        joined: member.joined ?? null,
        daily: total(1),
        weekly: total(7),
        monthly: total(30),
        days: entry?.days ?? {}
      };
    })
  };
}

/** Linked accounts, or none when verification was never used. */
function getLinked() {
  try {
    return loadLinked();
  } catch (error) {
    console.error(`The website's staff pages are missing the linked accounts: ${error.message}`);
    return {};
  }
}

/** How far a member is from the next rank, by the same rules as auto rank. Null when no rule goes up from theirs. */
function getRankProgress(rank, saved, guildRanks) {
  const rules = getPromotionRules().filter((rule) => getFromRanks(rule).includes(rank));
  if (rules.length === 0) return null;

  // Like auto rank, the first rule that passes counts when a rank has several.
  const stats = saved?.stats ?? {};
  const rule = rules.find((rule) => passesRequirements(stats, rule)) ?? rules[0];
  const days = [saved?.skyblockDay, saved?.playerDay].filter(Boolean).sort();
  return {
    rank: getTargetRank(rule, guildRanks, rank),
    passed: passesRequirements(stats, rule),
    requiredToHave: getRequiredToHave(rule),
    requirements: getRequirementResults(stats, rule).map(({ key, has, required, missing, passed }) => ({
      name: titleCaseCamel(key),
      has: missing ? null : formatPlayerAmount(has),
      required: formatAmount(required),
      progress: missing ? 0 : Math.min(Math.max(has / (required || 1), 0), 1),
      passed
    })),
    checked: days[0] ?? null
  };
}

/** @param {{ refresh?: boolean }} [options] - Without `refresh` it goes by the Discord members that are already loaded. */
async function buildStaffData(guild, history, { refresh = true } = {}) {
  const server = client.guilds.cache.get(config.discord.bot.serverID);
  if (!server) throw new Error("the Discord server isn't loaded yet.");

  // Roles and names come from this list, so it has to be complete.
  const discordMembers = refresh ? await server.members.fetch() : server.members.cache;
  const discordUser = (id) => {
    if (!id) return null;
    const member = discordMembers.get(id);
    return { id, name: member?.user.username ?? null };
  };

  const end = getLatestDay(getGuildDays(history.members));
  const required = config.minecraft.gexpTracking?.kickThresholds?.weekly ?? 0;
  const inactivity = Object.entries(loadInactivity()).filter(([, entry]) => isNoticeActive(entry));
  const inactive = new Set(inactivity.map(([uuid]) => uuid));
  const inGuild = new Set(guild.members.map(({ uuid }) => uuid));
  const blacklist = loadBlacklist();
  const linked = getLinked();
  const stats = loadMemberStats();
  const rankStats = loadRankStats();
  const commands = (days) => getCommandStats({ days }).ranking;

  return {
    version: 1,
    updatedAt: history.updatedAt,
    // Who may open the staff pages. Someone who loses the role is gone from here within the hour.
    staff: [...discordMembers.filter((member) => member.roles.cache.has(config.discord.commands.commandRole)).keys()],
    weeklyGexp: required,
    // The longest notice members can add for themselves, or null when notices are turned off.
    maxInactivityDays: config.verification.inactivity?.enabled ? config.verification.inactivity.maxInactivityTime : null,
    members: guild.members.map((member) => {
      const activity = calculateMemberActivity(history.members[member.uuid]?.days, 7, end);
      return {
        uuid: member.uuid,
        name: history.members[member.uuid]?.username ?? "Unknown",
        rank: member.rank ?? "Member",
        joined: member.joined ?? null,
        weekly: activity.total,
        // The same rule as /gexp: without all 7 days recorded, nobody counts as below.
        status: activity.recordedDays < 7 ? "incomplete" : activity.total < required ? "below" : "met",
        inactive: inactive.has(member.uuid),
        discord: discordUser(linked[member.uuid]),
        blacklisted: Boolean(findBlacklisted({ uuid: member.uuid, discordId: linked[member.uuid] }, blacklist)),
        // Only shown to the member and staff, except for the latest stats, which are on the leaderboards.
        stats: stats[member.uuid] ?? {},
        nextRank: getRankProgress(member.rank, rankStats[member.uuid], guild.ranks)
      };
    }),
    inactivity: inactivity.map(([uuid, entry]) => ({
      uuid,
      name: history.members[uuid]?.username ?? null,
      discord: discordUser(entry.id),
      reason: entry.reason ?? null,
      expire: entry.expire ?? null,
      inGuild: inGuild.has(uuid)
    })),
    blacklist: blacklist.map((entry) => ({
      id: entry.id,
      name: entry.username ?? null,
      discord: discordUser(entry.discordId),
      reason: entry.reason ?? null,
      addedBy: discordUser(entry.addedBy),
      addedAt: entry.addedAt ?? null
    })),
    historySince: loadGuildHistory().since ?? null,
    history: loadGuildHistory().events.map(({ uuid, username, ...event }) => ({ uuid, name: history.members[uuid]?.username ?? username, ...event })),
    competition: describeCompetition(),
    commands: { since: getCommandStats().since, week: commands(7), month: commands(30), all: commands(null) }
  };
}

/** Renamed into place, so the website never reads a half-written file. */
function writeData(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.tmp`;
  fs.rmSync(temporaryFile, { force: true });
  fs.writeFileSync(temporaryFile, JSON.stringify(data), { mode });
  fs.renameSync(temporaryFile, file);
}

// What the last export went by, to write the staff file again in between without asking Hypixel.
let latest = null;

/** Only the bot and the file's group may read this one. The website is in that group. */
async function writeStaffData(staffFile, options) {
  writeData(staffFile, await buildStaffData(latest.guild, latest.history, options), 0o640);
}

/** Writes it again after something in it changed. */
async function refreshStaffData() {
  if (!latest || !config.website.staffFile) return;
  await writeStaffData(config.website.staffFile, { refresh: false }).catch((error) => console.error(`Unable to update the website's staff data: ${error.message}`));
}

async function exportWebsiteData({ file, staffFile } = config.website) {
  const { guild, history } = await refreshGexpHistory();
  await populateUsernames(guild.members, history);
  writeData(file, buildWebsiteData(guild, history), 0o644);

  latest = { guild, history };
  setTrackedMembers(guild.members);
  if (!staffFile) return;

  checkGuildHistory(guild, (uuid) => history.members[uuid]?.username);
  await writeStaffData(staffFile);
}

let started = false;

function startWebsiteExport() {
  if (started || !config.website?.enabled) return;

  started = true;
  const run = () => exportWebsiteData().catch((error) => console.error(`Unable to update the website's data: ${error.message}`));
  run();
  // 25 minutes past the hour, away from the daily GEXP collection (:05) and the weekly report (:15).
  cron.schedule("25 * * * *", run);

  const { staffFile } = config.website;
  if (staffFile) {
    startWebsiteRequests(path.join(path.dirname(staffFile), "bot.sock"), refreshStaffData);
  }
}

module.exports = { buildStaffData, buildWebsiteData, exportWebsiteData, refreshStaffData, startWebsiteExport };
