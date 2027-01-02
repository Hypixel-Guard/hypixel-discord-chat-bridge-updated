// The weekly guild competitions, kept in data/competition.json:
// - `entrants`: who takes part, { [uuid]: { username, discordId } }. They're in every week until they leave.
// - `startsAt`: when the next week starts, in milliseconds.
// - `current`: the running one, { stat, start, end, members: { [uuid]: { username, profileId, level, start, latest, division } } }.
//   `start` and `latest` are values of the stat, and null while someone's API doesn't show it.
// - `next`: the same for the coming week, only while the bot is changing from one week to the next.
// - `pledges`: coins for the prize pool, { id, uuid, username, amount, at, received }. Only received ones count.
// - `past`: the results, newest first.

const HypixelDiscordChatBridgeError = require("./errorHandler.js");
const { getOverflowSkillAverage } = require("../../API/constants/skills.js");
const config = require("../../config.json");
const { randomUUID } = require("crypto");
const fs = require("fs");

const FILE = "data/competition.json";
const HOUR_MS = 60 * 60 * 1000;
const PRIZES = [60, 30, 10];
const MIN_ENTRANTS = 2;
const MIN_FOR_DIVISIONS = 6;
const MAX_PAST = 20;
const MAX_OPEN_PLEDGES = 3;
const MIN_PLEDGE = 1e6;
const MAX_PLEDGE = 1e11;

const skill = (name) => ({ name: `${name} XP`, unit: "XP", getValue: (profile) => profile.player_data?.experience?.[`SKILL_${name.toUpperCase()}`] });

// Only things that have to be earned. Networth would just be a trade away. Each gives undefined when the API doesn't show it.
const STATS = {
  level: { name: "SkyBlock level", unit: "levels", getValue: (profile) => profile.leveling?.experience / 100 },
  skills: { name: "Overflow skill average", unit: "levels", getValue: (profile) => (profile.player_data?.experience ? getOverflowSkillAverage(profile) : undefined) },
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
  fishing: skill("Fishing")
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
  return { entrants: {}, startsAt: getNextStart(), current: null, next: null, pledges: [], past: [], ...data };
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

function addPledge({ uuid, username, amount }) {
  const coins = parseCoins(amount);
  return updateCompetition(({ pledges }) => {
    if (pledges.filter((pledge) => pledge.uuid === uuid && !pledge.received).length >= MAX_OPEN_PLEDGES) {
      refuse("You have 3 pledges waiting already. Hand those in first, or cancel one.");
    }
    const pledge = { id: randomUUID(), uuid, username, amount: coins, at: Date.now(), received: null };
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
  });
}

const getHolders = () => config.website?.competitions?.holders ?? [];

function receivePledge({ id, holder, staffId }) {
  if (!getHolders().includes(holder)) refuse("Please pick who has the coins.");
  updateCompetition((data) => {
    const pledge = findPledge(id, data);
    if (pledge.received) refuse("Those coins were already handed in.");
    pledge.received = { holder, by: staffId, at: Date.now() };
  });
}

/** A random stat that wasn't used in the last 3 weeks. */
function pickStat({ current, past }, random = Math.random) {
  const recent = [current, ...past].filter(Boolean).map(({ stat }) => stat);
  const choices = Object.keys(STATS).filter((stat) => !recent.slice(0, 3).includes(stat));
  return choices[Math.floor(random() * choices.length)];
}

/** The stat and SkyBlock level in a profile, with null for what the API doesn't show. */
function measure(profile, stat) {
  const [value, level] = [STATS[stat], STATS.level].map(({ getValue }) => getValue(profile ?? {})).map((number) => (Number.isFinite(number) ? number : null));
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
      .map(([uuid, { username, level, start, latest }]) => ({
        uuid,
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
 * Prizes without a winner go to the others, so the whole pool is always given out. Someone who gained nothing can't win.
 */
function getWinners(competition, pool) {
  const divisions = getStandings(competition)
    .map(({ number, members }) => ({ number, winners: members.filter(({ gain }) => gain > 0).slice(0, PRIZES.length) }))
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
    result = { stat: current.stat, start: current.start, end: next.start, pool, held: getHeldCoins(received), divisions };
    data.past = [result, ...data.past].slice(0, MAX_PAST);
    // Without a winner the coins stay in the pool for the next week.
    if (divisions.length > 0) data.pledges = data.pledges.filter((pledge) => !pledge.received);
  }

  delete next.checked;
  assignDivisions(next.members);
  data.current = Object.keys(next.members).length >= MIN_ENTRANTS ? next : null;
  data.startsAt = next.end;
  data.next = null;
  return { result, started: data.current };
}

/** What the website shows. It leaves out what someone may not see, such as other people's open pledges. */
function describeCompetition() {
  if (!config.website?.competitions?.enabled) return null;

  const { entrants, startsAt, current, pledges, past } = loadCompetition();
  const describeStat = (stat) => ({ stat: STATS[stat]?.name ?? stat, unit: STATS[stat]?.unit ?? "" });
  return {
    startsAt,
    holders: getHolders(),
    prizes: PRIZES,
    entrants: Object.entries(entrants).map(([uuid, { username }]) => ({ uuid, name: username })),
    current: current && {
      ...describeStat(current.stat),
      start: current.start,
      end: current.end,
      updatedAt: current.updatedAt ?? current.start,
      divisions: getStandings(current).map(({ number, members }) => ({
        number,
        minLevel: Math.floor(Math.min(...members.map(({ level }) => level ?? 0))),
        members: members.map(({ uuid, username, gain }) => ({ uuid, name: username, gain }))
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
  describeCompetition,
  findPledge,
  getNextStart,
  getStandings,
  getWinners,
  joinCompetition,
  leaveCompetition,
  loadCompetition,
  measure,
  parseCoins,
  pickStat,
  receivePledge,
  removePledge,
  updateCompetition
};
