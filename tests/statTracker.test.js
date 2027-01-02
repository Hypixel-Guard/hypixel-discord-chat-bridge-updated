const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const path = require("path");
const fs = require("fs");
const os = require("os");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.minecraft.guildAutoRank.rules = [{ name: "A to B", fromRank: "A", requirements: { skyblockLevel: 1, bedwarsStar: 1 } }];
    return config;
  },
  { virtual: true }
);
jest.mock("skyhelper-networth", () => ({
  ProfileNetworthCalculator: class {
    constructor(profile) {
      this.profile = profile;
    }
    async getNetworth() {
      return { networth: this.profile.worth ?? 0 };
    }
  }
}));
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({ getGuild: jest.fn(), getPlayer: jest.fn() }));
jest.mock("../API/functions/getLatestProfile.js", () => ({ ...jest.requireActual("../API/functions/getLatestProfile.js"), getLatestProfile: jest.fn() }));
jest.mock("../API/functions/getMuseum.js", () => ({ getMuseum: jest.fn(async () => ({ museum: null })) }));

const hypixel = require("../src/contracts/API/HypixelRebornAPI.js");
const { getLatestProfile } = require("../API/functions/getLatestProfile.js");
const { getMuseum } = require("../API/functions/getMuseum.js");
const { loadMemberStats, loadRankStats, setTrackedMembers, trackMemberStats, useProfiles, usePlayer } = require("../src/minecraft/other/statTracker.js");

const PROFILE = {
  leveling: { experience: 31245 },
  worth: 1234567.8,
  player_data: { experience: { SKILL_FARMING: 1000000 } },
  dungeons: { dungeon_types: { catacombs: { experience: 100000 } }, player_classes: {} }
};

describe("daily stats", () => {
  const root = process.cwd();
  const today = new Date().toISOString().slice(0, 10);
  let folder;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "stat-tracker-"));
    process.chdir(folder);
    global.bot = { username: "Bridge" };
    jest.spyOn(console, "error").mockImplementation(() => {});
    hypixel.getGuild.mockResolvedValue({ name: "G", members: [{ uuid: "alex" }, { uuid: "bea" }, { uuid: "cara" }] });
    hypixel.getPlayer.mockReset();
    hypixel.getPlayer.mockResolvedValue({ stats: { bedwars: { level: 150, beds: {} } } });
    getLatestProfile.mockImplementation(async (uuid) => {
      if (uuid === "bea") throw "Player has no SkyBlock profiles.";
      if (uuid === "cara") throw "Request to Hypixel API failed. Please try again!";
      return { profile: PROFILE, profileData: { members: { alex: PROFILE } }, museum: null };
    });
  });

  afterEach(() => {
    process.chdir(root);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("saves each member once a day, and tries failed ones again", async () => {
    await trackMemberStats({ pause: 0, hour: 15 });
    const saved = loadMemberStats();
    expect(saved.alex[today]).toMatchObject({ bedwars: 150, level: 312.45, networth: 1234568 });
    expect(saved.alex[today].skills).toBeGreaterThan(0);
    expect(saved.alex[today].overflow).toBeGreaterThan(0);
    expect(saved.alex[today].catacombs % 1).toBeGreaterThan(0);
    // No SkyBlock profile isn't level 0, and a failed request isn't either.
    expect(saved.bea[today]).toEqual({ bedwars: 150 });
    expect(saved.cara).toEqual({ [today]: { bedwars: 150 } });
    expect(loadRankStats().alex).toEqual({ skyblockDay: today, playerDay: today, stats: { skyblockLevel: 312, bedwarsStar: 150 } });

    hypixel.getPlayer.mockClear();
    getLatestProfile.mockClear();
    getLatestProfile.mockResolvedValue({ profile: PROFILE, profileData: { members: { alex: PROFILE } }, museum: null });
    await trackMemberStats({ pause: 0, hour: 15 });
    // Only the half that failed.
    expect(hypixel.getPlayer).not.toHaveBeenCalled();
    expect(getLatestProfile.mock.calls.map(([uuid]) => uuid)).toEqual(["cara"]);
    expect(loadMemberStats().cara[today].level).toBe(312.45);
  });

  it("uses what commands fetched, and doesn't ask for that again", async () => {
    setTrackedMembers([{ uuid: "alex" }]);
    getLatestProfile.mockClear();
    const better = { ...PROFILE, leveling: { experience: 40000 } };
    const profiles = [
      { profile_id: "P1", selected: true, members: { alex: PROFILE } },
      { profile_id: "P2", selected: false, members: { alex: better } }
    ];
    await Promise.all([useProfiles("alex", profiles), useProfiles("alex", profiles), useProfiles("stranger", profiles)]);
    await usePlayer({ uuid: "al-ex", stats: { bedwars: { level: 12, beds: {} } } });
    await useProfiles("alex", profiles);

    expect(loadMemberStats()).toEqual({ alex: { [today]: expect.objectContaining({ level: 400, bedwars: 12 }) } });
    expect(getMuseum.mock.calls).toEqual([["P2", "alex"]]);

    await trackMemberStats({ pause: 0, hour: 15 });
    expect(hypixel.getPlayer.mock.calls.flat()).toEqual(["bea", "cara"]);
  });

  it("waits until noon for members it already knows, but not for new ones", async () => {
    fs.mkdirSync("data");
    fs.writeFileSync("data/memberRankStats.json", JSON.stringify({ alex: { skyblockDay: "2026-01-01", playerDay: "2026-01-01" } }));
    await trackMemberStats({ pause: 0, hour: 3 });
    expect(hypixel.getPlayer.mock.calls.flat()).toEqual(["bea", "cara"]);
    hypixel.getPlayer.mockClear();
    await trackMemberStats({ pause: 0, hour: 12 });
    expect(hypixel.getPlayer.mock.calls.flat()).toEqual(["alex"]);
  });

  it("keeps earlier days", async () => {
    fs.mkdirSync("data");
    fs.writeFileSync("data/memberStats.json", JSON.stringify({ alex: { "2026-12-31": { level: 300 } } }));
    await trackMemberStats({ pause: 0, hour: 15 });
    expect(Object.keys(loadMemberStats().alex)).toEqual(["2026-12-31", today]);
  });
});
