// Runs the weekly guild competitions: looks up who takes part, changes to a new one every Monday at midnight Eastern, and
// posts the results on Discord. What it knows is saved after every member, so it goes on where it stopped after a restart.

const {
  STATS,
  changeWeek,
  getNextStart,
  getSponsors,
  isPickDue,
  loadCompetition,
  offerPick,
  measure,
  pickStat,
  updateCompetition
} = require("../../contracts/competition.js");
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
const MAX_SPONSORS = 15;
// Discord's code for someone who isn't in the server.
const UNKNOWN_MEMBER = 10007;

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
    data.next ??= { stat: data.offer?.choice ?? pickStat(data), start: Date.now(), end: getNextStart(), members: {}, checked: [] };
  });

  // Also true for other accounts of whoever chose the stat.
  const addMember = (data, uuid) => {
    const { username, discordId } = data.entrants[uuid];
    const picker = Boolean(data.offer?.choice) && data.offer.discordId === discordId;
    data.next.members[uuid] = { username, profileId: null, level: null, start: null, latest: null, ...(picker && { picker }) };
  };
  const checkMember = (data, uuid, profiles) => {
    const member = data.current?.members[uuid];
    if (member) updateMember(member, data.current.stat, profiles);
    if (data.entrants[uuid]) {
      addMember(data, uuid);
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
      if (data.entrants[uuid]) addMember(data, uuid);
    }
    return changeWeek(data);
  });
  await announce(news).catch((error) => console.error(`Unable to post about the competition: ${error?.message ?? error}`));
}

function buildResults({ stat, pool, held, sponsors, divisions }) {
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
    const names = sponsors.slice(0, MAX_SPONSORS).map(({ username, amount }) => `**${escape(username)}** (${formatNumber(amount)})`);
    const others = sponsors.length > MAX_SPONSORS ? ` and ${sponsors.length - MAX_SPONSORS} more` : "";
    embed.setDescription(`Prize pool: **${formatNumber(pool)} coins**, held by ${holders.join(", ")}.\n\n💜 Thanks to our sponsors: ${names.join(", ")}${others}`);
  }
  return embed;
}

const getLink = () => (config.website.competitions.url ? `Go to ${config.website.competitions.url}` : "Go to Competition on the guild website.");

function buildStart({ stat, end, members }) {
  const entrants = Object.keys(members).length;
  return new Embed()
    .setTitle(`New competition: ${STATS[stat].name}`)
    .setDescription(
      `Gain the most before <t:${Math.floor(end / 1000)}:F>. ${entrants} members are taking part.\n\nWant in next week, or to add to the prize pool? ${getLink()}`
    );
}

async function announce({ result, started }) {
  const embeds = [result && buildResults(result), started && buildStart(started)].filter(Boolean);
  if (embeds.length > 0) await post({ embeds });
}

/** Everyone hears the options and the choice at the same time as the donor. Only the donor is pinged. */
async function announceOffer({ discordId, username, options, choice }) {
  const { startsAt } = loadCompetition();
  const embed = new Embed();
  if (choice) {
    embed
      .setTitle(`Next competition: ${STATS[choice].name}`)
      .setDescription(
        `Chosen by **${escape(username)}**, our top donor, who can't win prizes in it. It starts <t:${Math.floor(startsAt / 1000)}:F>.\n\nWant to take part? ${getLink()}`
      );
    return post({ embeds: [embed] });
  }
  embed
    .setTitle("The top donor chooses the next competition")
    .setDescription(
      `**${escape(username)}** gave the most this week, and can choose between ${options.map((stat) => `**${STATS[stat].name}**`).join(", ")} until <t:${Math.floor(startsAt / 1000)}:F>.\n\n` +
        `Whoever chooses can't win prizes that week. Without a choice it's random, and they can win as usual. ${getLink()}`
    );
  return post({ content: `<@${discordId}>`, embeds: [embed], allowedMentions: { users: [discordId] } });
}

async function post(message) {
  const id = config.website.competitions.channel || config.discord.channels.guildChatChannel;
  const channel = client.channels.cache.get(id);
  if (!channel) throw new Error(`the channel ${id} could not be found.`);
  await channel.send({ allowedMentions: { parse: [] }, ...message });
}

const failedRoles = new Set();

/** Gives the sponsor role to who gave enough in the last 7 days, and takes it back after. Only from who got it from here. */
async function updateSponsorRole() {
  const roleId = config.website.competitions.sponsorRole;
  if (!roleId) return;

  const data = loadCompetition();
  const sponsors = getSponsors(data);
  const changes = [
    ...sponsors.filter((id) => !data.sponsors.includes(id)).map((id) => [id, "add"]),
    ...data.sponsors.filter((id) => !sponsors.includes(id)).map((id) => [id, "remove"])
  ];
  for (const [id, change] of changes) {
    try {
      const member = await client.guilds.cache.get(config.discord.bot.serverID).members.fetch(id);
      await member.roles[change](roleId, "Competition sponsor");
    } catch (error) {
      // Who left the server has no roles to take back. Anything else is tried again, but only logged once.
      if (error.code !== UNKNOWN_MEMBER || change === "add") {
        if (!failedRoles.has(id)) console.error(`Unable to ${change} the sponsor role of ${id}: ${error.message}`);
        failedRoles.add(id);
        continue;
      }
    }
    failedRoles.delete(id);
    updateCompetition((data) => {
      data.sponsors = data.sponsors.filter((other) => other !== id);
      if (change === "add") data.sponsors.push(id);
    });
  }
}

async function offerNextPick() {
  const inGuild = await getGuildMembers();
  const offer = updateCompetition((data) => offerPick(data, inGuild));
  if (offer) await announceOffer(offer).catch((error) => console.error(`Unable to post about the competition: ${error?.message ?? error}`));
}

let running = false;

/** Does what's due: a new week, or the hourly update. `onChange` is called when the website has something new to show. */
async function runCompetition(onChange, { pause } = {}) {
  if (running) return;

  running = true;
  try {
    await updateSponsorRole();
    const data = loadCompetition();
    const { startsAt, current, next } = data;
    if (next || Date.now() >= startsAt) await startNextWeek(pause);
    else if (isPickDue(data)) await offerNextPick();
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

module.exports = { announceOffer, runCompetition, startCompetitions };
