// The weekly guild competitions, kept in data/competition.json:
// - `entrants`: who takes part, { [uuid]: { username, discordId } }. They're in every week until they leave.
// - `startsAt`: when the next week starts, in milliseconds.
// - `current`: the running one. Each member also has a `log` for data/competitionLog.json.
//   { stat, start, end, members: { [uuid]: { username, profileId, start, latest, division, boost } } }.
//   `start` and `latest` are values of the stat, and null while someone's API doesn't show it.
// - `next`: the same for the coming week, only while the bot is changing from one week to the next.
// - `pledges`: coins for the prize pool, { id, uuid, username, amount, at, received }. Only received ones count.
// - `past`: the results, newest first.
// - `donations`: every pledge that was handed in, { id, discordId, uuid, username, amount, at }. These stay after the pool is paid out.
// - `bans`: stats the sponsors took out of the next draw, { discordId, uuid, username, stat }.
// - `bansFrom`: donations from this time on count for a ban in this draw, so one donation is never good for two.
// - `logIds`: the number each member has in the log.
// - `sponsors`: the Discord ids of who has the sponsor role from the bot.

const HypixelDiscordChatBridgeError = require("./errorHandler.js");
const { getBestiary } = require("../../API/stats/bestiary.js");
const config = require("../../config.json");
const { randomUUID } = require("crypto");
const fs = require("fs");

const FILE = "data/competition.json";
const HOUR_MS = 60 * 60 * 1000;
const PRIZES = [60, 30, 10];
const MIN_ENTRANTS = 2;
const MIN_FOR_DIVISIONS = 6;
const MAX_PAST = 20;
const WEEK_MS = 7 * 24 * HOUR_MS;
// How many stats sponsors can take out of each draw.
const MAX_BANS = 4;
const MAX_TOP_DONORS = 10;
const MAX_OPEN_PLEDGES = 3;
const MIN_PLEDGE = 1e6;
const MAX_PLEDGE = 1e11;

// Who never did something has 0, which isn't the same as a hidden API.
const getXp = (section, key) => (section ? section[key] ?? 0 : undefined);
const skill = (name) => ({ name: `${name} XP`, unit: "XP", getValue: (profile) => getXp(profile.player_data?.experience, `SKILL_${name.toUpperCase()}`) });

// Only things that have to be earned. Networth would just be a trade away. Each gives undefined when the API doesn't show it.
const STATS = {
  catacombs: { name: "Catacombs XP", unit: "XP", getValue: (profile) => getXp(profile.dungeons?.dungeon_types?.catacombs, "experience") },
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
  hunting: skill("Hunting"),
  secrets: { name: "Dungeon secrets", unit: "secrets", getValue: (profile) => getXp(profile.dungeons, "secrets") },
  trophies: {
    name: "Trophy fish and frogs",
    unit: "caught",
    getValue: (profile) => {
      const fished = profile.player_stats?.items_fished;
      return profile.player_stats ? (fished?.trophy_fish ?? 0) + (fished?.trophy_frog ?? 0) : undefined;
    }
  },
  // Without a boost, as the first tiers of a mob take far fewer kills, so who has less is already faster.
  bestiary: { name: "Bestiary tiers", unit: "tiers", boost: false, getValue: (profile) => (profile.bestiary ? getBestiary(profile)?.familyTiers : undefined) }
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
    bans: [],
    bansFrom: 0,
    sponsors: [],
    logIds: {},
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
    data.bans = data.bans.filter(({ discordId }) => discordId !== pledge.discordId || canBan(data, discordId));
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

/** What the next stat can be: anything but last week's, and what sponsors banned. */
function getOptions({ current, past, bans }) {
  const last = (current ?? past[0])?.stat;
  return Object.keys(STATS).filter((stat) => stat !== last && !bans.some((ban) => ban.stat === stat));
}

function pickStat(data, random = Math.random) {
  const options = getOptions(data);
  return options[Math.floor(random() * options.length)];
}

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

/** The Discord ids of who handed in enough for a ban in the next draw. */
const getBanners = ({ donations, bansFrom }) => {
  const counted = donations.filter(({ at }) => at >= bansFrom);
  return rankDonors(counted, "discordId")
    .filter(({ amount }) => amount >= getSponsorMinimum())
    .map(({ discordId }) => discordId);
};
const canBan = (data, discordId) => getBanners(data).includes(discordId);

function banStat({ discordId, uuid, username, stat }) {
  updateCompetition((data) => {
    if (data.next || Date.now() >= data.startsAt) refuse("You're too late, the new week is starting.");
    if (!canBan(data, discordId)) refuse("Only sponsors of this week can ban a stat.");
    if (data.bans.some((ban) => ban.discordId === discordId)) refuse("You already banned a stat this week.");
    if (data.bans.length >= MAX_BANS) refuse("All bans of this week are used.");
    if (!getOptions(data).includes(stat)) refuse("That stat is already out of the draw.");
    data.bans.push({ discordId, uuid, username, stat });
  });
}

/** Who gave enough in the last 7 days for the sponsor role. */
function getSponsors({ donations }) {
  const recent = donations.filter(({ at }) => Date.now() - at < WEEK_MS);
  return rankDonors(recent, "discordId")
    .filter(({ amount }) => amount >= getSponsorMinimum())
    .map(({ discordId }) => discordId);
}

/** The stat in a profile, or null when the API doesn't show it. */
function measure(profile, stat) {
  const value = STATS[stat].getValue(profile ?? {});
  return Number.isFinite(value) ? value : null;
}

const getMaxBoost = (stat) => (STATS[stat]?.boost === false ? 1 : Math.max(config.website?.competitions?.maxBoost ?? 2, 1));

/**
 * Puts the half with the most of the stat in division 1, and small groups together. Who has less than the top of their
 * division gets a boost, as it's slower with worse gear. Both go by what someone has in total, because that never goes down,
 * so nobody can look weaker than they are. Whoever hides it is in division 1, without a boost.
 */
function assignDivisions({ stat, members }) {
  const sorted = Object.values(members)
    .filter(({ start }) => start !== null)
    .sort((a, b) => b.start - a.start);
  const first = sorted.length >= MIN_FOR_DIVISIONS ? Math.floor(sorted.length / 2) : sorted.length;
  for (const member of Object.values(members)) Object.assign(member, { division: 1, boost: 1 });
  for (const [index, division] of [sorted.slice(0, first), sorted.slice(first)].entries()) {
    for (const member of division) {
      // Dividing by 0 gives infinity, so who starts from nothing gets the full boost. Nobody does when the top has nothing either.
      const boost = division[0].start > 0 ? Math.min(Math.sqrt(division[0].start / member.start), getMaxBoost(stat)) : 1;
      Object.assign(member, { division: index + 1, boost: Number(boost.toFixed(2)) });
    }
  }
}

/** Each division's members by their score, which is what they gained times their boost. Null is for who has no data yet. */
function getStandings({ members }) {
  const divisions = [1, 2].map((number) => {
    const list = Object.entries(members)
      .filter(([, member]) => member.division === number)
      .map(([uuid, { username, start, latest, boost }]) => {
        const gain = start === null || latest === null ? null : Math.round(Math.max(latest - start, 0));
        return { uuid, username, start, boost, gain, score: gain === null ? null : Math.round(gain * boost) };
      })
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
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
      winners: winners.map(({ uuid, username, gain, boost, score }, index) => ({
        uuid,
        username,
        gain,
        boost,
        score,
        prize: Math.floor((pool / divisions.length) * (PRIZES[index] / total))
      }))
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
  assignDivisions(next);
  data.current = Object.keys(next.members).length >= MIN_ENTRANTS ? next : null;
  data.startsAt = next.end;
  // When too few members take part, the bans stay for the next draw.
  if (data.current) {
    data.bans = [];
    data.bansFrom = next.start;
  }
  data.next = null;
  return { result, started: data.current };
}

/** What the website shows. It leaves out what someone may not see, such as other people's open pledges. */
function describeCompetition() {
  if (!config.website?.competitions?.enabled) return null;

  const data = loadCompetition();
  const { entrants, startsAt, current, pledges, past, donations, bans } = data;
  const banners = bans.length < MAX_BANS ? getBanners(data).filter((id) => !bans.some(({ discordId }) => discordId === id)) : [];
  const describeStat = (stat) => ({ stat: STATS[stat]?.name ?? stat, unit: STATS[stat]?.unit ?? "" });
  return {
    startsAt,
    holders: getHolders(),
    prizes: PRIZES,
    sponsorMinimum: getSponsorMinimum(),
    maxBans: MAX_BANS,
    options: getOptions(data).map((stat) => ({ id: stat, name: STATS[stat].name })),
    bans: bans.map(({ uuid, username, stat }) => ({ uuid, name: username, stat: STATS[stat].name })),
    // Who can still ban one, with all the accounts they gave coins from.
    banners: [...new Set(donations.filter(({ discordId }) => banners.includes(discordId)).map(({ uuid }) => uuid))],
    donors: rankDonors(donations, "uuid")
      .slice(0, MAX_TOP_DONORS)
      .map(({ uuid, username, amount }) => ({ uuid, name: username, amount })),
    entrants: Object.entries(entrants).map(([uuid, { username }]) => ({ uuid, name: username })),
    current: current && {
      ...describeStat(current.stat),
      start: current.start,
      end: current.end,
      maxBoost: getMaxBoost(current.stat),
      updatedAt: current.updatedAt ?? current.start,
      divisions: getStandings(current).map(({ number, members }) => ({
        number,
        // The least that someone in it started with.
        from: Math.min(...members.map(({ start }) => start).filter((start) => start !== null)),
        members: members.map(({ uuid, username, gain, boost, score }) => ({ uuid, name: username, gain, boost, score }))
      }))
    },
    pool: sumPledges(pledges.filter((pledge) => pledge.received)),
    pledges: pledges.map(({ id, uuid, username, amount, at, received }) => ({ id, uuid, name: username, amount, at, holder: received?.holder ?? null })),
    past: past.map(({ stat, start, end, pool, divisions }) => ({
      ...describeStat(stat),
      start,
      end,
      pool,
      divisions: divisions.map(({ number, winners }) => ({
        number,
        winners: winners.map(({ username, gain, boost, score, prize }) => ({ name: username, gain, boost, score, prize }))
      }))
    }))
  };
}

module.exports = {
  STATS,
  PRIZES,
  addPledge,
  assignDivisions,
  banStat,
  changeWeek,
  describeCompetition,
  findPledge,
  getMaxBoost,
  getNextStart,
  getSponsors,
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
