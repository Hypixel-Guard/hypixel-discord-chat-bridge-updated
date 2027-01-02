const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Collection } = require("discord.js");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.minecraft.guildAutoRank.rules = [
      {
        name: "Elite to Legend",
        action: "promote",
        fromRank: "Elite",
        requiredToHave: 1,
        requirements: { skyblockLevel: 250, skyblockNetworth: 5000000000, bedwarsStar: 10 }
      }
    ];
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
    bea: { username: "Bea", days: {} },
    left: { username: "FormerMember", days: { "2026-12-20": 500 } }
  }
};
jest.mock("../src/minecraft/other/gexpTracker.js", () => ({
  refreshGexpHistory: async () => ({ guild: mockGuild, history: mockHistory }),
  populateUsernames: async () => {}
}));

const config = require("../config.json");
const { buildStaffData, exportWebsiteData } = require("../src/minecraft/other/websiteExport.js");

describe("website export", () => {
  const root = process.cwd();
  let folder;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "website-export-"));
    process.chdir(folder);
    fs.mkdirSync("data");
    fs.writeFileSync("data/memberStats.json", JSON.stringify({ alex: { "2027-01-01": { level: 300 } } }));
    fs.writeFileSync("data/memberRankStats.json", JSON.stringify({ alex: { skyblockDay: "2027-01-01", stats: { skyblockLevel: 200, skyblockNetworth: 4999900000 } } }));
    fs.writeFileSync("data/linked.json", JSON.stringify({ alex: "200" }));
    fs.writeFileSync(
      "data/inactivity.json",
      JSON.stringify({ alex: { id: "200", reason: "exams", expire: 99999999999 }, bea: { id: "300", expire: null }, old: { id: "1", expire: 5 } })
    );
    fs.writeFileSync(
      "data/blacklist.json",
      JSON.stringify([{ id: "x", uuid: "grief", username: "Griefer", discordId: null, reason: "griefing", addedBy: "100", addedAt: 9 }])
    );

    const discordMember = (username, roles) => ({ user: { username }, roles: { cache: new Collection(roles.map((id) => [id, {}])) } });
    const members = new Collection([
      ["100", discordMember("staff_discord", [config.discord.commands.commandRole])],
      ["200", discordMember("alex_discord", ["other"])]
    ]);
    global.client = { guilds: { cache: new Map([[config.discord.bot.serverID, { members: { fetch: async () => members } }]]) } };
  });

  afterEach(() => {
    process.chdir(root);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("writes only public data, counted back from the newest day Hypixel has", async () => {
    const file = path.join(folder, "new", "guild.json");
    await exportWebsiteData({ file });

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
      members: [{ name: "Alex", rank: "Elite", joined: 5, daily: 7, weekly: 27, monthly: 1027, days: { "2026-12-20": 1000, "2026-12-31": 20, "2027-01-01": 7 } }]
    });
  });

  it("writes the staff data to its own file, which others on the server can't read", async () => {
    const [file, staffFile] = ["guild.json", "staff.json"].map((name) => path.join(folder, name));
    await exportWebsiteData({ file, staffFile });

    expect(fs.statSync(staffFile).mode & 0o777).toBe(0o640);
    const data = JSON.parse(fs.readFileSync(staffFile, "utf8"));
    expect(data.staff).toEqual(["100"]);
    expect(data.members).toEqual([
      {
        uuid: "alex",
        name: "Alex",
        rank: "Elite",
        joined: 5,
        weekly: 27,
        status: "incomplete",
        inactive: true,
        discord: { id: "200", name: "alex_discord" },
        blacklisted: false,
        stats: { "2027-01-01": { level: 300 } },
        nextRank: {
          rank: "Legend",
          passed: false,
          requiredToHave: 1,
          requirements: [
            { name: "Skyblock Level", has: "200", required: "250", progress: 0.8, passed: false },
            { name: "Skyblock Networth", has: "4.99B", required: "5B", progress: expect.closeTo(0.9999, 3), passed: false },
            { name: "Bedwars Star", has: null, required: "10", progress: 0, passed: false }
          ],
          checked: "2027-01-01"
        }
      }
    ]);
    // Bea isn't in the guild, and their notice never expires. The expired notice is gone.
    expect(data.inactivity).toEqual([
      { uuid: "alex", name: "Alex", discord: { id: "200", name: "alex_discord" }, reason: "exams", expire: 99999999999, inGuild: true },
      { uuid: "bea", name: "Bea", discord: { id: "300", name: null }, reason: null, expire: null, inGuild: false }
    ]);
    expect(data.blacklist).toEqual([{ id: "x", name: "Griefer", discord: null, reason: "griefing", addedBy: { id: "100", name: "staff_discord" }, addedAt: 9 }]);
    // Nothing happened yet, but from here on the bot knows who was in the guild.
    expect(data.history).toEqual([]);
    expect(JSON.parse(fs.readFileSync("data/guildHistory.json", "utf8")).members).toEqual({ alex: { username: "Alex", rank: "Elite" } });
    expect(data.commands).toMatchObject({ since: expect.any(String), all: expect.any(Array) });
  });

  it("goes by the same 7 full days as /gexp for who is below the requirement", async () => {
    const days = (gexp) => Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`2026-12-${20 + index}`, gexp]));
    const member = (uuid) => ({ uuid, rank: "Member", joined: 1 });
    const { members } = await buildStaffData(
      { members: [member("low"), member("enough"), member("new")] },
      { members: { low: { days: days(10) }, enough: { days: days(50000 / 7 + 1) }, new: { days: { "2026-12-26": 5 } } } }
    );
    expect(members.map(({ status }) => status)).toEqual(["below", "met", "incomplete"]);
  });
});
