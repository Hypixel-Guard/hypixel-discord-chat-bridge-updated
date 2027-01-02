const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.minecraft.guildRequirements = { requiredToHave: 1, requirements: { skyblockLevel: 200, skyblockNetworth: 2000000000 } };
    return config;
  },
  { virtual: true }
);
const mockGuild = {
  name: "Hypixel Guard",
  tag: "GUARD",
  created: 1,
  members: [{ uuid: "alex", rank: "Elite", joined: 5, quests: 3 }]
};
const mockHistory = {
  updatedAt: "2027-01-02T02:25:00.000Z",
  members: {
    alex: { username: "Alex", days: { "2026-12-20": 1000, "2026-12-31": 20, "2027-01-01": 7 }, lastSeenAt: "x" },
    left: { username: "FormerMember", days: { "2026-12-20": 500 } }
  }
};
jest.mock("../src/minecraft/other/gexpTracker.js", () => ({
  refreshGexpHistory: async () => ({ guild: mockGuild, history: mockHistory }),
  populateUsernames: async () => {}
}));

const { exportWebsiteData } = require("../src/minecraft/other/websiteExport.js");

describe("website export", () => {
  let folder;
  beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), "website-export-"))));
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("writes only public data, counted back from the newest day Hypixel has", async () => {
    const file = path.join(folder, "new", "guild.json");
    await exportWebsiteData(file);

    expect(fs.readdirSync(path.dirname(file))).toEqual(["guild.json"]);
    // The whole file, so a new field can't slip in unnoticed.
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
      version: 1,
      updatedAt: "2027-01-02T02:25:00.000Z",
      guild: { name: "Hypixel Guard", tag: "GUARD", created: 1 },
      requirements: {
        weeklyGexp: 50000,
        requiredToHave: 1,
        stats: [
          { name: "Skyblock Level", required: "200" },
          { name: "Skyblock Networth", required: "2B" }
        ]
      },
      days: { "2026-12-20": 1500, "2026-12-31": 20, "2027-01-01": 7 },
      members: [{ name: "Alex", rank: "Elite", joined: 5, daily: 7, weekly: 27, monthly: 1027 }]
    });
  });
});
