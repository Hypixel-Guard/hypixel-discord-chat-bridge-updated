const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const path = require("path");
const fs = require("fs");
const os = require("os");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });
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
jest.mock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: jest.fn() }));

const hypixel = require("../src/contracts/API/HypixelRebornAPI.js");
const { getLatestProfile } = require("../API/functions/getLatestProfile.js");
const { loadMemberStats, trackMemberStats } = require("../src/minecraft/other/statTracker.js");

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
    await trackMemberStats({ pause: 0 });
    const saved = loadMemberStats();
    expect(saved.alex[today]).toMatchObject({ bedwars: 150, level: 312.45, networth: 1234568 });
    expect(saved.alex[today].skills).toBeGreaterThan(0);
    expect(saved.alex[today].catacombs % 1).toBeGreaterThan(0);
    // No SkyBlock profile isn't level 0, and a failed request isn't either.
    expect(saved.bea[today]).toEqual({ bedwars: 150 });
    expect(saved.cara).toBeUndefined();

    hypixel.getPlayer.mockClear();
    getLatestProfile.mockResolvedValue({ profile: PROFILE, profileData: { members: { alex: PROFILE } }, museum: null });
    await trackMemberStats({ pause: 0 });
    expect(hypixel.getPlayer.mock.calls).toEqual([["cara"]]);
    expect(loadMemberStats().cara[today].level).toBe(312.45);
  });

  it("keeps earlier days", async () => {
    fs.mkdirSync("data");
    fs.writeFileSync("data/memberStats.json", JSON.stringify({ alex: { "2026-12-31": { level: 300 } } }));
    await trackMemberStats({ pause: 0 });
    expect(Object.keys(loadMemberStats().alex)).toEqual(["2026-12-31", today]);
  });
});
