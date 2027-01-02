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

jest.mock("../API/stats/bestiary.js", () => ({ getBestiary: (profile) => ({ familyTiers: profile.bestiary.kills.zombie }) }));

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
    dungeons: { secrets: xp, dungeon_types: { catacombs: { experience: xp } } },
    player_stats: { items_fished: { trophy_fish: xp } },
    bestiary: { kills: { zombie: xp } },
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
    expect(onChange).toHaveBeenCalledTimes(1);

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
      members: { a: { username: "a", profileId: "main", start: 7, latest: 7 } }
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

  it("splits larger groups by what they have of the stat, and boosts who has less", () => {
    const week = (starts, stat = "mining") => {
      const members = Object.fromEntries(starts.map((start, index) => [`p${index}`, { username: `p${index}`, start, latest: start === null ? null : start + 1000 }]));
      competition.assignDivisions({ stat, members });
      return { members };
    };
    const describe = (starts) => competition.getStandings(week(starts)).map(({ members }) => members.map(({ start, score }) => [start, score]));
    // Who hides it doesn't get an easier division, a boost, or someone else's place in division 1.
    expect(describe([50, 400, 100, 300, null, 200, 0])).toEqual([
      [
        [200, 1410],
        [300, 1150],
        [400, 1000],
        [null, null]
      ],
      [
        [50, 1410],
        [0, 2000],
        [100, 1000]
      ].sort((a, b) => b[1] - a[1])
    ]);
    expect(describe([1e6, 10])).toEqual([
      [
        [10, 2000],
        [1e6, 1000]
      ]
    ]);
    expect(competition.getStandings(week([10, 40], "bestiary"))[0].members.map(({ boost }) => boost)).toEqual([1, 1]);
    expect(describe([0, 0])).toEqual([
      [
        [0, 1000],
        [0, 1000]
      ]
    ]);
    const winners = competition.getWinners(week([1, 2, 3, 4, 5, 6]), 200);
    expect(winners.map(({ winners }) => winners.map(({ prize }) => prize))).toEqual([
      [60, 30, 10],
      [60, 30, 10]
    ]);
  });

  it("knows a beginner from someone with a hidden API", () => {
    const profile = { player_data: { experience: { SKILL_MINING: 5 } }, slayer: { slayer_bosses: {} } };
    expect(["mining", "fishing", "slayer", "catacombs", "trophies", "secrets"].map((stat) => competition.measure(profile, stat))).toEqual([5, 0, 0, null, null, null]);
    const fisher = { player_stats: { items_fished: { trophy_fish: 7, trophy_frog: 3 } }, dungeons: { secrets: 12 } };
    expect(["trophies", "secrets"].map((stat) => competition.measure(fisher, stat))).toEqual([10, 12]);
    expect(competition.measure({ player_stats: {} }, "trophies")).toBe(0);
    expect(competition.measure(undefined, "mining")).toBeNull();
  });

  it("logs every stat of the week without names", async () => {
    join("a", "b");
    await startWeek();
    fs.writeFileSync("data/memberStats.json", JSON.stringify({ a: { "2027-01-04": { level: 99, networth: 5e9 }, "2027-01-05": { bedwars: 3 } } }));
    for (const xp of [500, 500, 900]) {
      players.a = [100, xp];
      now += 60 * 60 * 1000;
      await run();
    }
    now = MONDAY + WEEK;
    await run();
    now = MONDAY + 2 * WEEK;
    await run();

    const text = fs.readFileSync("data/competitionLog.json", "utf8");
    expect(text).not.toMatch(/"a"|d-a|username/);
    const [first, second] = JSON.parse(text);
    expect(first.players[0]).toMatchObject({ player: 1, level: 99, networth: 5e9, stats: { secrets: [0, 900, 2], mining: [1e6, 1e6 + 900, 2] } });
    expect(Object.keys(first.players[0].stats).sort()).toEqual(Object.keys(competition.STATS).sort());
    expect(second.players.map(({ player, stats }) => [player, stats.secrets])).toEqual([
      [1, [900, 900, 0]],
      [2, [0, 0, 0]]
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

  it("draws anything but last week's stat and the banned ones", () => {
    const data = { current: { stat: "combat" }, past: [{ stat: "slayer" }], bans: [{ stat: "fishing" }, { stat: "mining" }] };
    const draw = (data) => [...new Set(Array.from({ length: 90 }, (_, index) => competition.pickStat(data, () => index / 90)))].sort();
    expect(draw(data)).toEqual(["bestiary", "catacombs", "farming", "foraging", "hunting", "secrets", "slayer", "trophies"]);
    expect(draw({ ...data, current: null })).not.toContain("slayer");
  });

  const startWeek = async () => {
    now = MONDAY + 1000;
    await run();
    send.mockClear();
  };

  it("lets each sponsor ban one stat from the next draw", async () => {
    join("a", "b");
    await startWeek();
    const ban = (name, stat) => competition.banStat({ discordId: `d-${name}`, uuid: name, username: name, stat });
    const banners = () => competition.describeCompetition().banners;
    const { stat: current } = load().current;
    const stats = Object.keys(competition.STATS).filter((stat) => stat !== current);

    pledge("a", "9m");
    pledge("b", "500m", null);
    expect(() => ban("a", stats[0])).toThrow(/Only sponsors/);
    expect(() => ban("b", stats[0])).toThrow(/Only sponsors/);
    pledge("a", "1m");
    expect(banners()).toEqual(["a"]);
    for (const wrong of [current, "networth", undefined]) expect(() => ban("a", wrong)).toThrow(/already out/);
    ban("a", stats[0]);
    expect(banners()).toEqual([]);
    expect(() => ban("a", stats[1])).toThrow(/already banned/);

    for (const name of ["c", "d", "e", "f"]) pledge(name, "10m");
    expect(() => ban("c", stats[0])).toThrow(/already out/);
    ["c", "d", "e"].forEach((name, index) => ban(name, stats[index + 1]));
    expect(() => ban("f", stats[4])).toThrow(/All bans/);
    expect(competition.describeCompetition()).toMatchObject({ banners: [], options: stats.slice(4).map(() => ({})) });

    now = MONDAY + WEEK;
    expect(() => ban("f", stats[4])).toThrow(/too late/);
    await run();
    expect(stats.slice(4)).toContain(load().current.stat);
    // The same coins aren't good for another ban, even though they're from less than 7 days ago.
    expect(load().bans).toEqual([]);
    expect(banners()).toEqual([]);
    pledge("f", "10m");
    expect(banners()).toEqual(["f"]);
  });

  it("keeps the bans when there are too few members for a week", async () => {
    join("a");
    pledge("a", "10m");
    competition.banStat({ discordId: "d-a", uuid: "a", username: "a", stat: "mining" });
    now = MONDAY;
    await run();
    expect(load()).toMatchObject({ current: null, bans: [{ stat: "mining" }] });
  });

  it("takes a ban back when the coins turn out to be missing, and lets staff confirm their own", async () => {
    const id = pledge("a", "10m");
    const extra = pledge("a", "10m");
    competition.banStat({ discordId: "d-a", uuid: "a", username: "a", stat: "mining" });
    competition.removePledge({ id: extra });
    expect(load().bans).toHaveLength(1);
    competition.removePledge({ id });
    expect(load()).toMatchObject({ bans: [], donations: [] });

    const own = pledge("b", "50m", null);
    competition.receivePledge({ id: own, holder: "Duck_", staffId: "d-b" });
    expect(load().donations).toMatchObject([{ username: "b", amount: 5e7 }]);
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
