const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.website.competitions = {
      enabled: true,
      channel: "1",
      url: "https://example.com/competition",
      holders: ["AirVeil", "Duck_"],
      sponsorRole: "gold",
      sponsorMinimum: 1e7
    };
    return config;
  },
  { virtual: true }
);
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({ getGuild: jest.fn() }));
jest.mock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: jest.fn() }));

const competition = require("../src/contracts/competition.js");
const hypixel = require("../src/contracts/API/HypixelRebornAPI.js");
const { getLatestProfile } = require("../API/functions/getLatestProfile.js");
const { runCompetition } = require("../src/minecraft/other/competitionRunner.js");

const MONDAY = Date.parse("2027-01-04T05:00:00Z");
const WEEK = 7 * 24 * 60 * 60 * 1000;

describe("weekly competitions", () => {
  const cwd = process.cwd();
  let roles, now, players, send, onChange;
  const run = () => runCompetition(onChange, { pause: 0 });
  const load = competition.loadCompetition;
  const posts = () => send.mock.calls.flatMap(([{ embeds }]) => embeds.map(({ data }) => data));
  const join = (...names) => names.forEach((name) => competition.joinCompetition({ uuid: name, username: name, discordId: `d-${name}` }));
  const pledge = (name, amount, holder = "AirVeil") => {
    const { id } = competition.addPledge({ discordId: `d-${name}`, uuid: name, username: name, amount });
    if (holder) competition.receivePledge({ id, holder, staffId: "9" });
    return id;
  };
  // Every stat goes up by the same, so it doesn't matter which one is picked.
  const profile = (level, xp) => ({
    leveling: { experience: (level + xp / 1000) * 100 },
    dungeons: { dungeon_types: { catacombs: { experience: xp } } },
    slayer: { slayer_bosses: { zombie: { xp } } },
    player_data: { experience: Object.fromEntries(["COMBAT", "MINING", "FARMING", "FORAGING", "FISHING", "HUNTING"].map((name) => [`SKILL_${name}`, 1e6 + xp])) }
  });

  beforeEach(() => {
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "competition-")));
    now = MONDAY - 1000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    jest.spyOn(console, "error").mockImplementation(() => {});
    send = jest.fn().mockResolvedValue({});
    onChange = jest.fn();
    global.bot = { username: "Bridge" };
    roles = { add: jest.fn(), remove: jest.fn() };
    const fetchMember = jest.fn(async () => ({ roles }));
    global.client = {
      channels: { cache: new Map([["1", { send }]]) },
      guilds: { cache: new Map([[require("../config.json").discord.bot.serverID, { members: { fetch: fetchMember } }]]) }
    };
    players = { a: [100, 0], b: [200, 0], c: [300, 0] };
    hypixel.getGuild.mockImplementation(async () => ({ members: Object.keys(players).map((uuid) => ({ uuid })) }));
    getLatestProfile.mockImplementation(async (uuid) => {
      const player = players[uuid];
      if (player === "broken") throw "Request to Hypixel API failed. Please try again!";
      if (player === "none") throw "Player has no SkyBlock profiles.";
      const main = { profile_id: "main", members: { [uuid]: player === "hidden" ? {} : profile(...player) } };
      const other = { profile_id: "other", members: { [uuid]: profile(player[0] ?? 1, 9e9) } };
      return { profiles: [main, other], profileData: Array.isArray(player) && player[2] ? other : main };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.chdir(cwd);
  });

  it("starts on Monday at midnight Eastern, in winter and summer", () => {
    const next = (date) => new Date(competition.getNextStart(Date.parse(date))).toISOString();
    expect(next("2027-01-02T06:00:00Z")).toBe("2027-01-04T05:00:00.000Z");
    expect(next("2027-01-04T05:00:00Z")).toBe("2027-01-11T05:00:00.000Z");
    // The clocks change on Sunday March 14.
    expect(next("2027-03-10T12:00:00Z")).toBe("2027-03-15T04:00:00.000Z");
  });

  it("runs a week, gives out the pool, and starts the next one", async () => {
    join("a", "b", "c");
    expect(() => join("a")).toThrow(/already/);
    pledge("a", "50m");
    pledge("c", "50m", "Duck_");
    pledge("b", "1b", null);
    await run();
    expect(load().current).toBeNull();

    now = MONDAY + 1000;
    await run();
    const { stat, end } = load().current;
    expect(end).toBe(MONDAY + WEEK);
    expect(posts()).toHaveLength(1);
    // Once for the top donor's choice, which nobody got, and once for the new week.
    expect(onChange).toHaveBeenCalledTimes(2);

    // Nothing to do yet, then the hourly update.
    getLatestProfile.mockClear();
    now += 10 * 60 * 1000;
    await run();
    expect(getLatestProfile).not.toHaveBeenCalled();
    Object.assign(players, { a: [100, 500], b: [200, 900], c: [300, 0] });
    now += 60 * 60 * 1000;
    await run();
    const [{ members }] = competition.describeCompetition().current.divisions;
    expect(members.map(({ name }) => name)).toEqual(["b", "a", "c"]);
    expect(members[0].gain).toBeGreaterThan(0);

    now = MONDAY + WEEK + 1000;
    players.a = [100, 1000];
    await run();
    const [result] = load().past;
    expect(result).toMatchObject({ stat, pool: 1e8, held: { AirVeil: 5e7, Duck_: 5e7 } });
    // Nobody is third, as c gained nothing, so the first two share everything.
    expect(result.divisions[0].winners.map(({ username, prize }) => [username, prize])).toEqual([
      ["a", 66666666],
      ["b", 33333333]
    ]);
    expect(load().pledges.map(({ amount }) => amount)).toEqual([1e9]);
    expect(load().current.stat).not.toBe(stat);
    expect(load().current.members.a).toMatchObject({ start: expect.any(Number) });
    const [results] = posts().slice(1);
    expect(results.description).toMatch(/AirVeil \(50.00M\), Duck\\_ \(50.00M\)/);
  });

  it("goes on where it stopped after a restart in the middle of a change", async () => {
    join("a", "b", "c");
    now = MONDAY + 1000;
    hypixel.getGuild.mockResolvedValueOnce({ members: [{ uuid: "a" }, { uuid: "b" }, { uuid: "c" }] });
    await run();
    const changing = load();
    // Only a was looked up, and b's progress of last week is still missing.
    changing.next = {
      stat: "slayer",
      start: now,
      end: MONDAY + 2 * WEEK,
      checked: ["a"],
      members: { a: { username: "a", profileId: "main", level: 100, start: 7, latest: 7 } }
    };
    fs.writeFileSync("data/competition.json", JSON.stringify(changing));
    getLatestProfile.mockClear();
    players.b = [200, 50];
    await run();
    expect(getLatestProfile.mock.calls.map(([uuid]) => uuid)).toEqual(["b", "c"]);
    expect(load().current).toMatchObject({ stat: "slayer", members: { a: { start: 7 }, b: { start: 50 }, c: { start: 0 } } });
    expect(load().past[0].divisions[0].winners.map(({ username }) => username)).toEqual(["b"]);
    expect(load().next).toBeNull();
  });

  it("doesn't count another profile, a hidden API or a failed request as progress", async () => {
    Object.assign(players, { a: [100, 10], b: "hidden", c: "broken", d: "none" });
    join("a", "b", "c", "d");
    now = MONDAY + 1000;
    await run();
    const gains = () => Object.fromEntries(competition.describeCompetition().current.divisions[0].members.map(({ name, gain }) => [name, gain]));
    expect(gains()).toEqual({ a: 0, b: null, c: null, d: null });

    // a now plays another profile with far more of everything. The others show up for the first time.
    Object.assign(players, { a: [100, 10, true], b: [200, 5000], c: [300, 5000] });
    now += 60 * 60 * 1000;
    await run();
    expect(gains()).toEqual({ a: 0, b: 0, c: 0, d: null });
    players.b = "hidden";
    now += 60 * 60 * 1000;
    await run();
    expect(gains().b).toBe(0);
  });

  it("needs two members, and keeps the pool until someone wins it", async () => {
    join("a");
    pledge("a", "10m");
    now = MONDAY + 1000;
    await run();
    expect(load()).toMatchObject({ current: null, startsAt: MONDAY + WEEK });
    expect(send).not.toHaveBeenCalled();

    join("b");
    now = MONDAY + WEEK;
    await run();
    now = MONDAY + 2 * WEEK;
    await run();
    expect(load().past[0].divisions).toEqual([]);
    expect(competition.describeCompetition().pool).toBe(1e7);
    expect(posts().some(({ description }) => /10.00M coins stay in the pool/.test(description))).toBe(true);
  });

  it("drops who left the guild or the competition", async () => {
    join("a", "b", "c");
    now = MONDAY + 1000;
    await run();
    competition.leaveCompetition("b");
    expect(Object.keys(load().current.members)).toEqual(["a", "c"]);
    delete players.a;
    now = MONDAY + WEEK;
    await run();
    expect(Object.keys(load().entrants)).toEqual(["c"]);
    expect(() => competition.leaveCompetition("b")).toThrow(/aren't taking part/);
  });

  it("splits larger groups by level, and the pool between them", () => {
    const members = Object.fromEntries(
      [50, 400, 100, 300, null, 200, 250].map((level, index) => [`p${index}`, { username: `p${index}`, level, start: 0, latest: (index + 1) * 10 }])
    );
    competition.assignDivisions(members);
    const week = { members };
    expect(competition.getStandings(week).map(({ members }) => members.map(({ level }) => level))).toEqual([
      [250, 300, 400],
      [200, null, 100, 50]
    ]);
    const winners = competition.getWinners(week, 200);
    expect(winners.map(({ winners }) => winners.map(({ prize }) => prize))).toEqual([
      [60, 30, 10],
      [60, 30, 10]
    ]);
  });

  it("reads coins, and only takes real amounts", () => {
    expect(["50m", "1.5B", "2,000,000", " 100 000k "].map(competition.parseCoins)).toEqual([5e7, 1.5e9, 2e6, 1e8]);
    for (const bad of ["", "0", "-5m", "5", "1e9", "200b", "m", null, {}, "50m; x"]) expect(() => competition.parseCoins(bad)).toThrow(/from 1M to 100B/);
  });

  it("only lets someone cancel their own open pledge, and staff any", () => {
    const open = pledge("a", "5m", null);
    expect(() => competition.removePledge({ id: open, uuid: "b" })).toThrow(/isn't yours|isn't your/);
    expect(() => competition.receivePledge({ id: open, holder: "Someone", staffId: "9" })).toThrow(/who has the coins/);
    competition.receivePledge({ id: open, holder: "Duck_", staffId: "9" });
    expect(() => competition.receivePledge({ id: open, holder: "Duck_", staffId: "9" })).toThrow(/already/);
    expect(() => competition.removePledge({ id: open, uuid: "a" })).toThrow(/ask staff/);
    competition.removePledge({ id: open });
    expect(load().pledges).toEqual([]);
    for (let time = 0; time < 3; time++) pledge("a", "5m", null);
    expect(() => pledge("a", "5m", null)).toThrow(/3 pledges/);
  });

  it("picks a stat that wasn't used lately", () => {
    const data = { current: { stat: "combat" }, past: [{ stat: "slayer" }, { stat: "mining" }, { stat: "fishing" }] };
    const picked = new Set(Array.from({ length: 90 }, (_, index) => competition.pickStat(data, () => index / 90)));
    expect([...picked].sort()).toEqual(["catacombs", "farming", "fishing", "foraging", "hunting"]);
  });

  const DAY = WEEK / 7;
  const startWeek = async () => {
    now = MONDAY + 1000;
    await run();
    send.mockClear();
  };

  it("lets the top donor choose, but not win", async () => {
    join("a", "b", "c");
    // Another account of a.
    competition.joinCompetition({ uuid: "alt", username: "alt", discordId: "d-a" });
    players.alt = [50, 0];
    await startWeek();
    pledge("b", "30m");
    pledge("a", "20m");
    pledge("a", "20m");
    now = MONDAY + 6 * DAY - 1000;
    await run();
    expect(load().offer).toBeNull();

    now += 2000;
    pledge("b", "1b"); // Too late for this one.
    await run();
    const { options } = load().offer;
    expect(load().offer).toMatchObject({ username: "a", choice: null });
    expect(new Set(options).size).toBe(3);
    expect(options).not.toContain(load().current.stat);
    expect(send.mock.calls[0][0]).toMatchObject({ content: "<@d-a>", allowedMentions: { users: ["d-a"] } });
    now += 60 * 60 * 1000;
    await run();
    expect(send).toHaveBeenCalledTimes(1);

    expect(() => competition.choosePick({ discordId: "d-b", stat: options[0] })).toThrow(/your turn/);
    expect(() => competition.choosePick({ discordId: "d-a", stat: "networth" })).toThrow(/one of the options/);
    competition.choosePick({ discordId: "d-a", stat: options[1] });
    expect(() => competition.choosePick({ discordId: "d-a", stat: options[0] })).toThrow(/already/);

    now = MONDAY + WEEK + 1000;
    await run();
    expect(load()).toMatchObject({ offer: null, lastPicker: "d-a", current: { stat: options[1] } });
    Object.assign(players, { a: [100, 9000], alt: [50, 8000], b: [200, 10], c: [300, 5] });
    pledge("a", "900m");
    now = MONDAY + WEEK + 6 * DAY;
    await run();
    // a gave more again, but chose last time. b's coins from after the last choice count now.
    expect(load().offer.username).toBe("b");

    now = MONDAY + 2 * WEEK;
    await run();
    expect(load().past[0].divisions[0].winners.map(({ username }) => username)).toEqual(["b", "c"]);
    // b didn't choose, so it was random and they can win.
    expect(load().lastPicker).toBeNull();
    expect(Object.values(load().current.members).some(({ picker }) => picker)).toBe(false);
  });

  it("has nobody choose without a real donation", async () => {
    join("a", "b");
    await startWeek();
    pledge("a", "9m");
    pledge("b", "500m", null);
    const fake = pledge("c", "400m");
    now = MONDAY + 6 * DAY;
    competition.removePledge({ id: fake });
    await run();
    expect(load().offer).toBeNull();
    expect(send).not.toHaveBeenCalled();

    const own = pledge("b", "50m", null);
    expect(() => competition.receivePledge({ id: own, holder: "Duck_", staffId: "d-b" })).toThrow(/Someone else on staff/);
  });

  it("takes the choice back when the coins turn out to be missing", async () => {
    join("a", "b");
    await startWeek();
    const id = pledge("a", "50m");
    now = MONDAY + 6 * DAY;
    await run();
    expect(load().offer.username).toBe("a");
    competition.removePledge({ id });
    expect(load()).toMatchObject({ offer: null, donations: [] });
    await run();
    expect(load().offer).toBeNull();
  });

  it("gives sponsors a role for 7 days, and keeps them in the top donors", async () => {
    join("a", "b");
    await startWeek();
    pledge("a", "6m");
    await run();
    expect(roles.add).not.toHaveBeenCalled();
    roles.add.mockRejectedValueOnce(new Error("Missing Permissions"));
    pledge("a", "4m");
    await run();
    expect(load().sponsors).toEqual([]);
    await run();
    await run();
    expect(roles.add).toHaveBeenCalledTimes(2);
    expect(load().sponsors).toEqual(["d-a"]);

    players.b = [200, 10];
    now = MONDAY + WEEK;
    await run();
    expect(posts().find(({ title }) => /results/.test(title)).description).toMatch(/sponsors: \*\*a\*\* \(10.00M\)/);
    expect(roles.remove).not.toHaveBeenCalled();
    now += 2000;
    await run();
    expect(roles.remove).toHaveBeenCalledWith("gold", expect.any(String));
    expect(load().sponsors).toEqual([]);
    expect(competition.describeCompetition()).toMatchObject({ pool: 0, donors: [{ name: "a", amount: 1e7 }] });
  });
});
