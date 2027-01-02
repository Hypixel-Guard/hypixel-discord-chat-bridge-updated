// Runs the weekly guild competitions: looks up who takes part, changes to a new one every Monday at midnight Eastern, and
// posts the results on Discord. What it knows is saved after every member, so it goes on where it stopped after a restart.

const { STATS, changeWeek, getNextStart, loadCompetition, measure, pickStat, updateCompetition } = require("../../contracts/competition.js");
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const { isSkyblockApiError } = require("../../contracts/rankRules.js");
const { formatNumber } = require("../../contracts/helperFunctions.js");
const { Embed } = require("../../contracts/embedHandler.js");
const config = require("../../../config.json");
const cron = require("node-cron");

const UPDATE_MS = 55 * 60 * 1000;
// One request to Hypixel for each member. The change of weeks goes faster, so that everyone starts at about the same time.
const UPDATE_PAUSE_MS = 10000;
const CHANGE_PAUSE_MS = 3000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = (name) => name.replace(/_/g, "\\_");

/** All of someone's profiles and the id of their best one. None if they don't play SkyBlock. Rejects when a request fails. */
async function fetchProfiles(uuid) {
  try {
    const { profiles, profileData } = await getLatestProfile(uuid, { bestProfile: true });
    return { bestId: profileData.profile_id, get: (id) => profiles.find((profile) => profile.profile_id === id)?.members?.[uuid] };
  } catch (error) {
    if (isSkyblockApiError(error)) throw error;
    return { bestId: null, get: () => undefined };
  }
}

/** Updates one member's progress. It stays on the profile they started with, so switching to another one is no progress. */
function updateMember(member, stat, profiles) {
  if (member.start === null) {
    // The first time their API shows it is where they start.
    const { value, level } = measure(profiles.get(profiles.bestId), stat);
    Object.assign(member, { profileId: profiles.bestId, level: member.level ?? level, start: value, latest: value });
    return;
  }
  const { value } = measure(profiles.get(member.profileId), stat);
  if (value !== null) member.latest = value;
}

async function getGuildMembers() {
  const guild = await hypixelRebornAPI.getGuild("player", bot.username, { noCaching: true, noCacheCheck: true });
  return new Set(guild.members.map(({ uuid }) => uuid));
}

/** Looks up everyone in `uuids` and calls `use` with their profiles. Gives back who it didn't work for. */
async function lookUp(uuids, pause, use) {
  const failed = [];
  for (const uuid of uuids) {
    try {
      const profiles = await fetchProfiles(uuid);
      updateCompetition((data) => use(data, uuid, profiles));
    } catch (error) {
      console.error(`Unable to look up ${uuid} for the competition: ${error?.message ?? error}`);
      failed.push(uuid);
    }
    await delay(pause);
  }
  return failed;
}

async function updateStandings(pause = UPDATE_PAUSE_MS) {
  const { current } = loadCompetition();
  const inGuild = await getGuildMembers();
  await lookUp(
    Object.keys(current.members).filter((uuid) => inGuild.has(uuid)),
    pause,
    (data, uuid, profiles) => {
      // They may have left the competition while this was running.
      const member = data.current?.members[uuid];
      if (member) updateMember(member, data.current.stat, profiles);
    }
  );
  updateCompetition(({ current }) => {
    if (current) current.updatedAt = Date.now();
  });
}

/** Everyone's last value of this week is also their first of the next one, so one lookup does both. */
async function startNextWeek(pause = CHANGE_PAUSE_MS) {
  const inGuild = await getGuildMembers();
  updateCompetition((data) => {
    for (const members of [data.entrants, data.current?.members ?? {}]) {
      for (const uuid of Object.keys(members)) if (!inGuild.has(uuid)) delete members[uuid];
    }
    data.next ??= { stat: pickStat(data), start: Date.now(), end: getNextStart(), members: {}, checked: [] };
  });

  const checkMember = (data, uuid, profiles) => {
    const member = data.current?.members[uuid];
    if (member) updateMember(member, data.current.stat, profiles);
    if (data.entrants[uuid]) {
      data.next.members[uuid] = { username: data.entrants[uuid].username, profileId: null, level: null, start: null, latest: null };
      updateMember(data.next.members[uuid], data.next.stat, profiles);
    }
    data.next.checked.push(uuid);
  };
  const { entrants, current, next } = loadCompetition();
  const everyone = new Set([...Object.keys(entrants), ...Object.keys(current?.members ?? {})]);
  let failed = await lookUp(
    [...everyone].filter((uuid) => !next.checked.includes(uuid)),
    pause,
    checkMember
  );
  failed = await lookUp(failed, pause, checkMember);

  const news = updateCompetition((data) => {
    // They take part, and start from the first time it does work.
    for (const uuid of failed) {
      if (data.entrants[uuid]) data.next.members[uuid] = { username: data.entrants[uuid].username, profileId: null, level: null, start: null, latest: null };
    }
    return changeWeek(data);
  });
  await announce(news).catch((error) => console.error(`Unable to post about the competition: ${error?.message ?? error}`));
}

function buildResults({ stat, pool, held, divisions }) {
  const { name, unit } = STATS[stat];
  const embed = new Embed().setTitle(`Competition results: ${name}`);
  if (divisions.length === 0) return embed.setDescription(`Nobody gained anything this week.${pool > 0 ? ` The ${formatNumber(pool)} coins stay in the pool.` : ""}`);

  for (const { number, winners } of divisions) {
    embed.addFields({
      name: divisions.length > 1 ? `Division ${number}` : "Winners",
      value: winners
        .map(
          ({ username, gain, prize }, index) =>
            `${["🥇", "🥈", "🥉"][index]} **${escape(username)}** +${formatNumber(gain)} ${unit}${prize > 0 ? `, wins ${formatNumber(prize)} coins` : ""}`
        )
        .join("\n")
    });
  }
  if (pool > 0) {
    const holders = Object.entries(held).map(([holder, amount]) => `${escape(holder)} (${formatNumber(amount)})`);
    embed.setDescription(`Prize pool: **${formatNumber(pool)} coins**, held by ${holders.join(", ")}.`);
  }
  return embed;
}

function buildStart({ stat, end, members }) {
  const entrants = Object.keys(members).length;
  const url = config.website.competitions.url;
  return new Embed()
    .setTitle(`New competition: ${STATS[stat].name}`)
    .setDescription(
      `Gain the most before <t:${Math.floor(end / 1000)}:F>. ${entrants} members are taking part.\n\nWant in next week, or to add to the prize pool? ${url ? `Go to ${url}` : "Go to Competition on the guild website."}`
    );
}

async function announce({ result, started }) {
  const embeds = [result && buildResults(result), started && buildStart(started)].filter(Boolean);
  if (embeds.length === 0) return;

  const id = config.website.competitions.channel || config.discord.channels.guildChatChannel;
  const channel = client.channels.cache.get(id);
  if (!channel) throw new Error(`the channel ${id} could not be found.`);
  await channel.send({ embeds, allowedMentions: { parse: [] } });
}

let running = false;

/** Does what's due: a new week, or the hourly update. `onChange` is called when the website has something new to show. */
async function runCompetition(onChange, { pause } = {}) {
  if (running) return;

  running = true;
  try {
    const { startsAt, current, next } = loadCompetition();
    if (next || Date.now() >= startsAt) await startNextWeek(pause);
    else if (current && Date.now() - (current.updatedAt ?? current.start) >= UPDATE_MS) await updateStandings(pause);
    else return;
    await onChange();
  } finally {
    running = false;
  }
}

let started = false;

function startCompetitions(onChange) {
  if (started || !config.website?.enabled || !config.website.staffFile || !config.website.competitions?.enabled) return;

  started = true;
  // Saved right away, so a bot that's offline on Monday still knows that a new week was due.
  updateCompetition(() => {});
  cron.schedule("*/10 * * * *", () => runCompetition(onChange).catch((error) => console.error(`Unable to run the competition: ${error?.message ?? error}`)));
}

module.exports = { runCompetition, startCompetitions };
