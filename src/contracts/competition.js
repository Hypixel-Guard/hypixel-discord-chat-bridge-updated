// The weekly guild competitions, kept in data/competition.json:
// - `entrants`: who takes part, { [uuid]: { username, discordId } }. They're in every week until they leave.
// - `startsAt`: when the next week starts, in milliseconds.
// - `current`: the running one, { stat, start, end, members: { [uuid]: { username, profileId, level, start, latest, division } } }.
//   `start` and `latest` are values of the stat, and null while someone's API doesn't show it.
// - `next`: the same for the coming week, only while the bot is changing from one week to the next.
// - `pledges`: coins for the prize pool, { id, uuid, username, amount, at, received }. Only received ones count.
// - `past`: the results, newest first.
// - `donations`: every pledge that was handed in, { id, discordId, uuid, username, amount, at }. These stay after the pool is paid out.
// - `offer`: the top donor's choice for the next week, { discordId, uuid, username, options, choice }.
// - `pickFrom`: donations from this time on count for the next choice. `lastPicker`: who chose the last one.
// - `sponsors`: the Discord ids of who has the sponsor role from the bot.
//
// Whoever chooses the stat can't win prizes in that week, so they can't pick what they're best at and win their coins back.

const HypixelDiscordChatBridgeError = require("./errorHandler.js");
const config = require("../../config.json");
const { randomUUID } = require("crypto");
const fs = require("fs");

const FILE = "data/competition.json";
const HOUR_MS = 60 * 60 * 1000;
const PRIZES = [60, 30, 10];
const MIN_ENTRANTS = 2;
const MIN_FOR_DIVISIONS = 6;
const MAX_PAST = 20;
const PICK_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;
const PICK_OPTIONS = 3;
const MAX_TOP_DONORS = 10;
const MAX_OPEN_PLEDGES = 3;
const MIN_PLEDGE = 1e6;
const MAX_PLEDGE = 1e11;

const skill = (name) => ({ name: `${name} XP`, unit: "XP", getValue: (profile) => profile.player_data?.experience?.[`SKILL_${name.toUpperCase()}`] });

// For the divisions.
const getSkyblockLevel = (profile) => profile.leveling?.experience / 100;

// Only things that have to be earned. Networth would just be a trade away. Each gives undefined when the API doesn't show it.
const STATS = {
  catacombs: { name: "Catacombs XP", unit: "XP", getValue: (profile) => profile.dungeons?.dungeon_types?.catacombs?.experience },
  slayer: {
    name: "Slayer XP",
    unit: "XP",
    getValue: (profile) => (profile.slayer?.slayer_bosses ? Object.values(profile.slayer.slayer_bosses).reduce((total, boss) => total + (boss?.xp ?? 0), 0) : undefined)
  },
  combat: skill("Combat"),
  mining: skill("Mining"),
  farming: skill("Farming"),
  foraging: skill("Foraging"),
  fishing: skill("Fishing"),
  hunting: skill("Hunting")
};

const refuse = (message) => {
  throw new HypixelDiscordChatBridgeError(message);
};

const easternTime = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" });

/** The next Monday at midnight Eastern, when SkyBlock's day starts. Goes by the clock there, so summer time is right too. */
function getNextStart(now = Date.now()) {
  let time = Math.floor(now / HOUR_MS) * HOUR_MS;
  let parts;
  do {
    time += HOUR_MS;
    parts = Object.fromEntries(easternTime.formatToParts(time).map(({ type, value }) => [type, value]));
  } while (parts.weekday !== "Mon" || Number(parts.hour) !== 0);
  return time;
}

function loadCompetition() {
  const data = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
  return {
    entrants: {},
    startsAt: getNextStart(),
    current: null,
    next: null,
    pledges: [],
    past: [],
    donations: [],
    offer: null,
    pickFrom: 0,
    lastPicker: null,
    sponsors: [],
    ...data
  };
}

function saveCompetition(data) {
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

/** Changes the file in one go. `change` can't wait for anything, so nobody else's change gets lost in between. */
function updateCompetition(change) {
  const data = loadCompetition();
  const result = change(data);
  saveCompetition(data);
  return result;
}

function joinCompetition({ uuid, username, discordId }) {
  updateCompetition(({ entrants }) => {
    if (entrants[uuid]) refuse("You're already taking part.");
    entrants[uuid] = { username, discordId };
  });
}

/** Also takes them out of the running week, as their progress is only shown because they chose to take part. */
function leaveCompetition(uuid) {
  updateCompetition(({ entrants, current, next }) => {
    if (!entrants[uuid] && !current?.members[uuid]) refuse("You aren't taking part.");
    delete entrants[uuid];
    delete current?.members[uuid];
    delete next?.members[uuid];
  });
}

/** Reads amounts like people type them: 50m, 1.5b or 2,000,000. */
function parseCoins(text) {
  const match = String(text ?? "")
    .replace(/[\s,]/g, "")
    .match(/^(\d{1,15}(?:\.\d{1,6})?)([kmb]?)$/i);
  const amount = match ? Math.round(Number(match[1]) * { "": 1, k: 1e3, m: 1e6, b: 1e9 }[match[2].toLowerCase()]) : NaN;
  if (!(amount >= MIN_PLEDGE && amount <= MAX_PLEDGE)) refuse("Please enter an amount from 1M to 100B, like 50M or 1.5B.");
  return amount;
}

function addPledge({ discordId, uuid, username, amount }) {
  const coins = parseCoins(amount);
  return updateCompetition(({ pledges }) => {
    if (pledges.filter((pledge) => pledge.uuid === uuid && !pledge.received).length >= MAX_OPEN_PLEDGES) {
      refuse("You have 3 pledges waiting already. Hand those in first, or cancel one.");
    }
    const pledge = { id: randomUUID(), discordId, uuid, username, amount: coins, at: Date.now(), received: null };
    pledges.push(pledge);
    return pledge;
  });
}

function findPledge(id, { pledges } = loadCompetition()) {
  return pledges.find((pledge) => pledge.id === id) ?? refuse("That pledge isn't there anymore.");
}

/** @param {{ id: string, uuid?: string }} request - With `uuid` it has to be their own, and not handed in yet. */
function removePledge({ id, uuid }) {
  updateCompetition((data) => {
    const pledge = findPledge(id, data);
    if (uuid && pledge.uuid !== uuid) refuse("That isn't your pledge.");
    if (uuid && pledge.received) refuse("Those coins were already handed in. Please ask staff.");
    data.pledges = data.pledges.filter((other) => other !== pledge);
    if (!pledge.received) return;
    // The coins weren't there after all, so they don't get anything for them either.
    data.donations = data.donations.filter((donation) => donation.id !== id);
    if (data.offer?.discordId === pledge.discordId) data.offer = null;
  });
}

const getHolders = () => config.website?.competitions?.holders ?? [];

function receivePledge({ id, holder, staffId }) {
  if (!getHolders().includes(holder)) refuse("Please pick who has the coins.");
  updateCompetition((data) => {
    const pledge = findPledge(id, data);
    if (pledge.received) refuse("Those coins were already handed in.");
    if (pledge.discordId === staffId) refuse("Someone else on staff has to confirm your own coins.");
    pledge.received = { holder, by: staffId, at: Date.now() };
    const { discordId, uuid, username, amount } = pledge;
    data.donations.push({ id, discordId, uuid, username, amount, at: Date.now() });
  });
}

/** Random stats that weren't used in the last 3 weeks. */
function pickStats({ current, past }, count, random = Math.random) {
  const recent = [current, ...past].filter(Boolean).map(({ stat }) => stat);
  const choices = Object.keys(STATS).filter((stat) => !recent.slice(0, 3).includes(stat));
  return Array.from({ length: count }, () => choices.splice(Math.floor(random() * choices.length), 1)[0]);
}

const pickStat = (data, random) => pickStats(data, 1, random)[0];

/** What each donor gave, the most first, and who gave it first when it's the same. `key` is what makes them the same donor. */
function rankDonors(donations, key) {
  const donors = new Map();
  for (const donation of donations) {
    const donor = donors.get(donation[key]) ?? { discordId: donation.discordId, amount: 0 };
    donors.set(donation[key], Object.assign(donor, { uuid: donation.uuid, username: donation.username, amount: donor.amount + donation.amount }));
  }
  return [...donors.values()].sort((a, b) => b.amount - a.amount);
}

const getSponsorMinimum = () => config.website?.competitions?.sponsorMinimum ?? 1e7;

/** A day before the next week, so everyone hears the stat at the same time and can prepare for it. */
const getPickTime = ({ startsAt }) => startsAt - PICK_MS;
const isPickDue = (data) => !data.offer && !data.next && data.pickFrom < getPickTime(data) && Date.now() >= getPickTime(data) && Date.now() < data.startsAt;

/** Lets the top donor since the last time choose between 3 random stats. Not the same person twice in a row. */
function offerPick(data, inGuild) {
  const cutoff = getPickTime(data);
  const donations = data.donations.filter(({ at }) => at >= data.pickFrom && at < cutoff);
  const donor = rankDonors(donations, "discordId").find(
    ({ discordId, uuid, amount }) => amount >= getSponsorMinimum() && discordId !== data.lastPicker && inGuild.has(uuid)
  );
  data.pickFrom = cutoff;
  if (!donor) return null;

  const { discordId, uuid, username } = donor;
  data.offer = { discordId, uuid, username, options: pickStats(data, PICK_OPTIONS), choice: null };
  return data.offer;
}

function choosePick({ discordId, stat }) {
  return updateCompetition((data) => {
    const { offer } = data;
    if (offer?.discordId !== discordId) refuse("It isn't your turn to choose the stat.");
    if (offer.choice) refuse("You already chose the stat.");
    if (data.next || Date.now() >= data.startsAt) refuse("You're too late, the new week is starting.");
    if (!offer.options.includes(stat)) refuse("Please choose one of the options.");
    offer.choice = stat;
    return offer;
  });
}

/** Who gave enough in the last 7 days for the sponsor role. */
function getSponsors({ donations }) {
  const recent = donations.filter(({ at }) => Date.now() - at < WEEK_MS);
  return rankDonors(recent, "discordId")
    .filter(({ amount }) => amount >= getSponsorMinimum())
    .map(({ discordId }) => discordId);
}

/** The stat and SkyBlock level in a profile, with null for what the API doesn't show. */
function measure(profile, stat) {
  const [value, level] = [STATS[stat].getValue, getSkyblockLevel].map((getValue) => getValue(profile ?? {})).map((number) => (Number.isFinite(number) ? number : null));
  return { value, level };
}

/** Puts the half with the highest SkyBlock levels in division 1. Small groups stay together. */
function assignDivisions(members) {
  const sorted = Object.values(members).sort((a, b) => (b.level ?? -1) - (a.level ?? -1));
  const first = sorted.length >= MIN_FOR_DIVISIONS ? Math.floor(sorted.length / 2) : sorted.length;
  sorted.forEach((member, index) => (member.division = index < first ? 1 : 2));
}

/** Each division's members by what they gained. Null is for who has no data yet. */
function getStandings({ members }) {
  const divisions = [1, 2].map((number) => {
    const list = Object.entries(members)
      .filter(([, member]) => member.division === number)
      .map(([uuid, { username, level, start, latest, picker = false }]) => ({
        uuid,
        picker,
        username,
        level,
        gain: start === null || latest === null ? null : Number(Math.max(latest - start, 0).toFixed(2))
      }))
      .sort((a, b) => (b.gain ?? -1) - (a.gain ?? -1));
    return { number, members: list };
  });
  return divisions.filter((division) => division.members.length > 0);
}

/**
 * The top 3 of each division with their prize. The pool is shared equally between the divisions, and then 60/30/10.
 * Prizes without a winner go to the others, so the whole pool is always given out. Someone who gained nothing can't win,
 * and neither can who chose the stat.
 */
function getWinners(competition, pool) {
  const divisions = getStandings(competition)
    .map(({ number, members }) => ({ number, winners: members.filter(({ gain, picker }) => gain > 0 && !picker).slice(0, PRIZES.length) }))
    .filter(({ winners }) => winners.length > 0);

  return divisions.map(({ number, winners }) => {
    const total = PRIZES.slice(0, winners.length).reduce((sum, share) => sum + share, 0);
    return {
      number,
      winners: winners.map(({ uuid, username, gain }, index) => ({ uuid, username, gain, prize: Math.floor((pool / divisions.length) * (PRIZES[index] / total)) }))
    };
  });
}

const sumPledges = (pledges) => pledges.reduce((total, { amount }) => total + amount, 0);

/** How much of the pool each holder has, for paying the winners. */
function getHeldCoins(pledges) {
  const held = {};
  for (const { amount, received } of pledges) if (received) held[received.holder] = (held[received.holder] ?? 0) + amount;
  return held;
}

/** Ends the running week and starts the one in `next`. Changes `data`, and gives what to announce. */
function changeWeek(data) {
  const { current, next } = data;
  const received = data.pledges.filter((pledge) => pledge.received);
  const pool = sumPledges(received);
  let result = null;

  if (current) {
    const divisions = getWinners(current, pool);
    const sponsors = rankDonors(received, "uuid").map(({ username, amount }) => ({ username, amount }));
    result = { stat: current.stat, start: current.start, end: next.start, pool, held: getHeldCoins(received), sponsors, divisions };
    data.past = [result, ...data.past].slice(0, MAX_PAST);
    // Without a winner the coins stay in the pool for the next week.
    if (divisions.length > 0) data.pledges = data.pledges.filter((pledge) => !pledge.received);
  }

  delete next.checked;
  assignDivisions(next.members);
  data.current = Object.keys(next.members).length >= MIN_ENTRANTS ? next : null;
  data.startsAt = next.end;
  // When too few members take part, the choice stays for the week after.
  if (data.current) {
    data.lastPicker = data.offer?.choice ? data.offer.discordId : null;
    data.offer = null;
  }
  data.next = null;
  return { result, started: data.current };
}

/** What the website shows. It leaves out what someone may not see, such as other people's open pledges. */
function describeCompetition() {
  if (!config.website?.competitions?.enabled) return null;

  const data = loadCompetition();
  const { entrants, startsAt, current, pledges, past, donations, offer } = data;
  const describeStat = (stat) => ({ stat: STATS[stat]?.name ?? stat, unit: STATS[stat]?.unit ?? "" });
  return {
    startsAt,
    holders: getHolders(),
    prizes: PRIZES,
    sponsorMinimum: getSponsorMinimum(),
    picksAt: getPickTime(data),
    offer: offer && {
      uuid: offer.uuid,
      name: offer.username,
      options: offer.options.map((stat) => ({ id: stat, name: STATS[stat].name })),
      choice: offer.choice && STATS[offer.choice].name
    },
    donors: rankDonors(donations, "uuid")
      .slice(0, MAX_TOP_DONORS)
      .map(({ uuid, username, amount }) => ({ uuid, name: username, amount })),
    entrants: Object.entries(entrants).map(([uuid, { username }]) => ({ uuid, name: username })),
    current: current && {
      ...describeStat(current.stat),
      start: current.start,
      end: current.end,
      updatedAt: current.updatedAt ?? current.start,
      divisions: getStandings(current).map(({ number, members }) => ({
        number,
        minLevel: Math.floor(Math.min(...members.map(({ level }) => level ?? 0))),
        members: members.map(({ uuid, username, gain, picker }) => ({ uuid, name: username, gain, picker }))
      }))
    },
    pool: sumPledges(pledges.filter((pledge) => pledge.received)),
    pledges: pledges.map(({ id, uuid, username, amount, at, received }) => ({ id, uuid, name: username, amount, at, holder: received?.holder ?? null })),
    past: past.map(({ stat, start, end, pool, divisions }) => ({
      ...describeStat(stat),
      start,
      end,
      pool,
      divisions: divisions.map(({ number, winners }) => ({ number, winners: winners.map(({ username, gain, prize }) => ({ name: username, gain, prize })) }))
    }))
  };
}

module.exports = {
  STATS,
  PRIZES,
  addPledge,
  assignDivisions,
  changeWeek,
  choosePick,
  describeCompetition,
  findPledge,
  getNextStart,
  getSponsors,
  getStandings,
  getWinners,
  isPickDue,
  joinCompetition,
  leaveCompetition,
  loadCompetition,
  measure,
  offerPick,
  parseCoins,
  pickStat,
  receivePledge,
  removePledge,
  updateCompetition
};
