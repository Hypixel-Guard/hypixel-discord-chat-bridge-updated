const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(jest.requireActual("../config.example.json")));
    const requirements = { skyblockLevel: 100, skyblockDungeonsLevel: 20, skyblockNetworth: 1_000_000_000 };
    config.minecraft.guildAutoRank.rules = [
      { name: "Member to Trusted", fromRank: "Member", requiredToHave: 2, requirements },
      { name: "Trusted drop", action: "demote", fromRank: "Trusted", requirements },
      { name: "second", action: "promote", fromRanks: ["Trusted"], requirements },
      { name: "Elite to Hero", action: "promote", fromRank: "Elite", requirements }
    ];
    config.minecraft.guildRequirements = { requiredToHave: 1, requirements: { skyblockLevel: 50, skyblockSkillsAverageLevel: 30 } };
    return config;
  },
  { virtual: true }
);

let mockRank;
let mockStats;
let mockProfileError;
let mockGuildError;
// Deliberately out of order: the priority decides.
const mockRanks = ["Hero", "Member", "Elite", "Trusted"].map((name) => ({ name, priority: ["Member", "Trusted", "Elite", "Hero"].indexOf(name) + 1 }));
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async (name) => `uuid-${name}`, getUsername: async (uuid) => uuid.slice(5) }));
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({
  getGuild: async () => {
    if (mockGuildError) throw mockGuildError;
    return { members: [{ uuid: "uuid-Alex", rank: mockRank }], ranks: mockRanks };
  },
  getPlayer: async () => ({})
}));
jest.mock("../API/functions/getLatestProfile.js", () => ({
  getLatestProfile: async () => {
    if (mockProfileError) throw mockProfileError;
    return {};
  }
}));
jest.mock("../src/contracts/getVariableStats.js", () => ({ getPlayerVariableStats: async () => mockStats }));

const ReqsCommand = require("../src/minecraft/commands/reqsCommand.js");
const RankCheckCommand = require("../src/minecraft/commands/rankCheckCommand.js");
const config = require("../config.json");
const { formatAmount, formatPlayerAmount, formatProgress, getRankLadder, getRequirementResults } = require("../src/contracts/rankRules.js");

async function run(Command, message) {
  const command = new Command({});
  const sent = [];
  command.send = async (text) => void sent.push(text);
  command.sendLong = command.send;
  await command.onCommand("Alex", message);
  return sent.join("\n");
}

beforeEach(() => {
  global.bot = { username: "Bot" };
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockRank = "Member";
  mockStats = { skyblockLevel: 100, skyblockDungeonsLevel: 10, skyblockNetworth: 250_000_000 };
  mockProfileError = null;
  mockGuildError = null;
});

describe("amounts", () => {
  it.each([
    [30_000_000_000, "30B"],
    [2_500_000_000, "2.5B"],
    [1_250_000_000, "1.25B"],
    [10_050_000_000, "10.05B"],
    [100_000_000, "100M"],
    [100_000, "100K"],
    [1500, "1,500"],
    [100, "100"],
    [0, "0"]
  ])("shortens the required amount %d to %s", (value, expected) => {
    expect(formatAmount(value)).toBe(expected);
  });

  it.each([
    [29_996_000_000, "29.99B"],
    [29_999_999_999, "29.99B"],
    [30_000_000_000, "30.00B"],
    [999_999_999, "999.99M"],
    [100_000, "100.00K"],
    [99_999.999, "99,999.99"],
    [2701.91, "2,701.91"],
    [1.15, "1.15"],
    [49.999, "49.99"],
    ["55.50", "55.5"],
    [0, "0"]
  ])("rounds the player's amount %s down to %s", (value, expected) => {
    expect(formatPlayerAmount(value)).toBe(expected);
  });

  it.each([
    [{ skyblockNetworth: 25_680_000_000 }, { skyblockNetworth: 30_000_000_000 }, "NW 25.68B/30B"],
    [{ skyblockNetworth: 25_000_000_000 }, { skyblockNetworth: 30_000_000_000 }, "NW 25.00B/30B"],
    [{ skyblockNetworth: 2_500_000_000 }, { skyblockNetworth: 2_500_000_000 }, "NW 2.50B/2.5B"],
    [{ skyblockColeweight: 1000 }, { skyblockColeweight: 1500 }, "CW 1,000/1,500"],
    [{ skyblockLevel: 51 }, { skyblockLevel: 100 }, "Level 51/100"],
    [{}, { skyblockNetworth: 30_000_000_000 }, "NW 0/30B"]
  ])("only shortens the required amount in the progress of %j", (stats, requirements, expected) => {
    expect(getRequirementResults(stats, { requirements }).map(formatProgress)).toEqual([expected]);
  });
});

describe("!reqs", () => {
  it("shows the name and requirements of each rank, skipping demote rules", async () => {
    expect(await run(ReqsCommand, "!reqs 1")).toBe("Rank 1: Member (entrance) | Needs 1 of 2: Level 50 | Skill Avg 30");
    expect(await run(ReqsCommand, "!reqs 2")).toBe("Rank 2: Trusted | Needs 2 of 3: Level 100 | Cata 20 | NW 1B");
    expect(await run(ReqsCommand, "!reqs 3")).toMatch(/^Rank 3: Elite \| Needs all: /);
    expect(await run(ReqsCommand, "!reqs  4")).toMatch(/^Rank 4: Hero /);
  });

  it("falls back to the names in the config when Hypixel's API is down", async () => {
    mockGuildError = new Error("down");
    expect(await run(ReqsCommand, "!reqs 2")).toMatch(/^Rank 2: Trusted /);
    expect(await run(ReqsCommand, "!reqs 4")).toMatch(/^Rank 4: Hero /);
  });

  it.each(["0", "5", "-1", "1.5", "abc"])("explains the command for invalid input %s", async (input) => {
    expect(await run(ReqsCommand, `!reqs ${input}`)).toBe(
      "That isn't a valid rank number. Use !reqs <1-4> to see what a guild rank requires, e.g. !reqs 1 | Ranks: 1 = Member, 2 = Trusted, 3 = Elite, 4 = Hero"
    );
  });

  it("ignores anything after the rank number", async () => {
    expect(await run(ReqsCommand, "!reqs 1 2")).toBe("Rank 1: Member (entrance) | Needs 1 of 2: Level 50 | Skill Avg 30");
    expect(await run(ReqsCommand, "!reqs 4 randomtexthere")).toMatch(/^Rank 4: Hero /);
  });

  it("explains the command without input", async () => {
    expect(await run(ReqsCommand, "!reqs")).toMatch(/^Use !reqs <1-4> /);
  });
});

describe("rank ladder", () => {
  const originalRules = config.minecraft.guildAutoRank.rules;
  const rule = (fromRank, toRank, level) => ({ name: `${fromRank} to ${toRank}`, fromRank, requirements: { skyblockLevel: level } });
  const names = (ranks) => getRankLadder(ranks).map(({ rank }) => rank);

  afterEach(() => {
    config.minecraft.guildAutoRank.rules = originalRules;
  });

  it("names the entrance rank after the guild's default rank", () => {
    const ranks = [{ name: "Recruit", priority: 0, default: true }, ...mockRanks];
    expect(names(ranks)).toEqual(["Recruit", "Trusted", "Elite", "Hero"]);
  });

  it("keeps the same order without the guild's ranks when the rules are listed out of order", () => {
    config.minecraft.guildAutoRank.rules = [rule("Elite", "Hero", 300), rule("Member", "Trusted", 100), rule("Trusted", "Elite", 200)];
    expect(names()).toEqual(["Member", "Trusted", "Elite", "Hero"]);
    expect(names()).toEqual(names(mockRanks));
  });

  it("keeps the config order when the rules don't follow on from each other", () => {
    config.minecraft.guildAutoRank.rules = [rule("Elite", "Hero", 300), rule("Member", "Trusted", 100)];
    expect(names()).toEqual(["Elite", "Hero", "Trusted"]);
  });

  it("remembers the guild's ranks when the API goes down later", async () => {
    config.minecraft.guildAutoRank.rules = [rule("Elite", "x", 300), rule("Member", "y", 100)].map((entry) => ({ ...entry, name: "unnamed" }));
    const command = new ReqsCommand({});
    const sent = [];
    command.sendLong = async (text) => void sent.push(text);
    await command.onCommand("Alex", "!reqs");
    mockGuildError = new Error("down");
    await command.onCommand("Alex", "!reqs");
    expect(sent[0]).toMatch(/1 = Member, 2 = Trusted, 3 = Hero$/);
    expect(sent[1]).toBe(sent[0]);
  });

  it("shows two rules for the same promotion as one rank", async () => {
    config.minecraft.guildAutoRank.rules = [rule("Member", "Trusted", 100), rule("Member", "Trusted", 150), rule("Trusted", "Elite", 200)];
    expect(await run(ReqsCommand, "!reqs 2")).toBe("Rank 2: Trusted | Needs all: Level 100 | OR Needs all: Level 150");
    expect(await run(ReqsCommand, "!reqs 3")).toBe("Rank 3: Elite | Needs all: Level 200");
  });
});

describe("!rankcheck", () => {
  it("shows progress on the missing requirements", async () => {
    expect(await run(RankCheckCommand, "!rankCheck")).toBe("Alex's rank: Member | Next: Trusted | 1/2 reqs met | Missing: Cata 10/20 | NW 250.00M/1B");
  });

  it("says when the next rank's requirements are met", async () => {
    mockStats.skyblockDungeonsLevel = 20;
    expect(await run(RankCheckCommand, "!rankcheck")).toBe("Alex's rank: Member | Next: Trusted | All requirements met!");
    mockRank = "Trusted"; // needs all three
    expect(await run(RankCheckCommand, "!rankcheck")).toMatch(/2\/3 reqs met \| Missing: NW/);
  });

  it("says to ask staff when auto rank is off", async () => {
    mockStats.skyblockDungeonsLevel = 20;
    config.minecraft.guildAutoRank.enabled = false;
    const reply = await run(RankCheckCommand, "!rankcheck");
    config.minecraft.guildAutoRank.enabled = true;
    expect(reply).toBe("Alex's rank: Member | Next: Trusted | All requirements met! Auto rank is off, so ask staff for a promotion.");
  });

  it("handles the top rank and players outside the guild", async () => {
    mockRank = "Hero";
    expect(await run(RankCheckCommand, "!rankcheck")).toMatch(/rank: Hero \| There is no higher rank/);
    expect(await run(RankCheckCommand, "!rankcheck Steve")).toBe("Steve is not in the guild.");
  });

  it("reports an API failure instead of showing no progress", async () => {
    mockProfileError = "Request to Hypixel API failed. Please try again!";
    expect(await run(RankCheckCommand, "!rankcheck")).toBe("[ERROR] Request to Hypixel API failed. Please try again!");
  });
});
