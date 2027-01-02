// Writes the guild's public data to one file for the guild website (the hypixel-guard-website repository).
// The website can only read this file, so nothing private (Discord links, inactivity, blacklist) may ever go in it.

const { calculateMemberActivity } = require("../../contracts/gexpActivity.js");
const { populateUsernames, refreshGexpHistory } = require("./gexpTracker.js");
const { titleCaseCamel } = require("../../contracts/helperFunctions.js");
const { formatAmount } = require("../../contracts/rankRules.js");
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

function buildWebsiteData(guild, history) {
  const days = getGuildDays(history.members);
  // Hypixel starts its day later than UTC does, so counting back from today would show 0 for everyone for a few hours.
  const latest = Object.keys(days).at(-1);
  const end = latest ? new Date(latest) : new Date();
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
        monthly: total(30)
      };
    })
  };
}

async function exportWebsiteData(file = config.website.file) {
  const { guild, history } = await refreshGexpHistory();
  await populateUsernames(guild.members, history);

  // Renamed into place, so the website never reads a half-written file.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.tmp`;
  fs.writeFileSync(temporaryFile, JSON.stringify(buildWebsiteData(guild, history)));
  fs.renameSync(temporaryFile, file);
}

let started = false;

function startWebsiteExport() {
  if (started || !config.website?.enabled) return;

  started = true;
  const run = () => exportWebsiteData().catch((error) => console.error(`Unable to update the website's data: ${error.message}`));
  run();
  // 25 minutes past the hour, away from the daily GEXP collection (:05) and the weekly report (:15).
  cron.schedule("25 * * * *", run);
}

module.exports = { buildWebsiteData, exportWebsiteData, startWebsiteExport };
