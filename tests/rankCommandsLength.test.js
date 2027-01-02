const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");

// Runs !rankcheck and !reqs through the real send()/sendLong(), against a fake Hypixel that echoes what the bot
// says back to the real ChatHandler, so both the Minecraft lines and what Discord receives are checked.

const RANKS = ["Sergeant", "Lieutenant", "Commander", "General", "Elite"];
const mockRequirements = (level, skills, cata, networth, coleweight) => ({
  skyblockLevel: level,
  skyblockSkillsAverageLevel: skills,
  skyblockDungeonsLevel: cata,
  skyblockNetworth: networth,
  ...(coleweight ? { skyblockColeweight: coleweight } : {})
});

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(jest.requireActual("../config.example.json")));
    config.discord.channels.debugMode = false;
    config.minecraft.guildRequirements = { requiredToHave: 2, requirements: mockRequirements(220, 30, 32, 5e9) };
    config.minecraft.guildAutoRank.rules = [
      { name: "Sergeant to Lieutenant", fromRank: "Sergeant", requiredToHave: 3, requirements: mockRequirements(340, 42, 38, 10e9, 300) },
      { name: "Lieutenant to Commander", fromRank: "Lieutenant", requiredToHave: 3, requirements: mockRequirements(420, 50, 45, 18e9, 750) },
      { name: "Commander to General", fromRank: "Commander", requiredToHave: 3, requirements: mockRequirements(500, 55, 50, 30e9, 1500) }
    ];
    return config;
  },
  { virtual: true }
);

let mockRank;
let mockStats;
let mockProfileError;
let mockMembers;
const mockRanks = RANKS.map((name, index) => ({ name, priority: index + 1 }));
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async (name) => `uuid-${name}`, getUsername: async (uuid) => uuid.slice(5) }));
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({
  getGuild: async () => ({ members: mockMembers.map((name) => ({ uuid: `uuid-${name}`, rank: mockRank })), ranks: mockRanks }),
  getPlayer: async () => ({})
}));
jest.mock("../API/functions/getLatestProfile.js", () => ({
  getLatestProfile: async () => {
    if (mockProfileError) throw mockProfileError;
    return {};
  }
}));
jest.mock("../src/contracts/getVariableStats.js", () => ({ getPlayerVariableStats: async () => mockStats }));

const config = require("../config.json");
const minecraftCommand = require("../src/contracts/minecraftCommand.js");
const ReqsCommand = require("../src/minecraft/commands/reqsCommand.js");
const RankCheckCommand = require("../src/minecraft/commands/rankCheckCommand.js");
const ChatHandler = require("../src/minecraft/handlers/ChatHandler.js");
const { formatProgress, getRequirementResults } = require("../src/contracts/rankRules.js");

const CHAT_LIMIT = 256;
const LONGEST_NAMES = ["WWWWWWWWWWWWWWWW", "____Longest_____"];
const LONG_KEYS = [
  "skyblockDungeonsClassBerserkLevel",
  "skyblockCrimsonIsleReputationBarbarian",
  "skyblockChocolateFactoryChocolateSincePrestige",
  "skyblockNetwrothPersonalVaultUnsoulbound",
  "skyblockSkillsRunecraftingLevel",
  "skyblockDungeonsEssenceCrimson",
  "skyblockSlayerEndermanLevel",
  "skyblockNetwrothAccessoriesUnsoulbound",
  "skyblockJacobPersonalBestNetherWart",
  "skyblockCrimsonIsleKuudraInfernal",
  "skyblockSkillsOverflowAverageLevel",
  "skyblockDungeonsClassAverageLevel"
];
const OVERSIZED = {
  name: "Lieutenant to Commander",
  fromRank: "Lieutenant",
  requirements: Object.fromEntries(LONG_KEYS.map((key, index) => [key, 1_250_000_000 + index * 10_000_000]))
};
const OVERSIZED_STATS = Object.fromEntries(LONG_KEYS.map((key, index) => [key, 111_110_000 + index * 1_000_000]));

const originalRules = config.minecraft.guildAutoRank.rules;

/** Runs a command to the end. `reject` can answer a line with one of Hypixel's errors instead of showing it in chat. */
async function run(Command, message, { player = "Alex", officer = false, reject = () => null, setUp = () => {} } = {}) {
  const sent = [];
  const discord = [];
  const listeners = new Set();
  const handler = new ChatHandler({ broadcastMessage: (event) => discord.push(event), broadcastCleanEmbed() {}, broadcastHeadedEmbed() {} }, { handle() {} });

  const receive = (line) => {
    const event = { toString: () => line, toMotd: () => line };
    listeners.forEach((listener) => listener(event));
    handler.onMessage(event);
  };
  global.bot = {
    username: "HG_Bridge",
    _client: { chat: true },
    on: (_, listener) => listeners.add(listener),
    removeListener: (_, listener) => listeners.delete(listener),
    chat: (line) => {
      sent.push(line);
      const error = reject(line, sent.length);
      const chatType = line.startsWith("/oc ") ? "Officer" : "Guild";
      setTimeout(() => receive(error ?? `${chatType} > [MVP+] HG_Bridge [Bridge]: ${line.slice(4)}`), 50);
    }
  };
  handler.bot = global.bot;

  const command = new Command({});
  command.officer = officer;
  setUp(command);
  const done = command.onCommand(player, message);
  await jest.advanceTimersByTimeAsync(120_000);
  await done;

  expect(listeners.size).toBe(0);
  const prefix = officer ? "/oc " : "/gc ";
  expect(sent.filter((line) => !line.startsWith(prefix))).toEqual([]);
  expect(discord.filter(({ chat }) => chat !== (officer ? "Officer" : "Guild"))).toEqual([]);
  return { sent, lines: sent.map((line) => line.slice(prefix.length)), discord: discord.map((event) => event.message) };
}

/** What's wrong with the way `full` was split over the sent lines, if anything. */
function splitProblems({ sent, lines }, full, requirements) {
  const problems = sent.filter((line) => line.length > CHAT_LIMIT).map((line) => `${line.length} characters: ${line}`);
  // Every break replaces exactly one " | ", so this also covers lost, repeated and reordered text.
  if (lines.join(" | ") !== full) problems.push("the lines don't add up to the full reply");
  for (const requirement of requirements) {
    const count = lines.flatMap((line) => line.replace(/^.*(?:Missing|Needs [^:]*): /, "").split(" | ")).filter((entry) => entry === requirement).length;
    if (count !== 1) problems.push(`"${requirement}" is there ${count} times`);
  }
  return problems;
}

const DUPLICATE = "You cannot say the same message twice!";
const TOO_FAST = "You are sending commands too fast! Please slow down.";

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, "error").mockImplementation(() => {});
  config.minecraft.guildAutoRank.rules = originalRules;
  mockRank = "Lieutenant";
  // Just short of the requirements, which gives the longest values.
  mockStats = mockRequirements(419, "49.99", 44, 999_999_999, 749.99);
  mockProfileError = null;
  mockMembers = [...LONGEST_NAMES, "Alex"];
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the longest replies with the real requirements", () => {
  const missing = {
    Sergeant: [
      "Lieutenant",
      mockRequirements(339, "41.99", 37, 999_999_999, 299.99),
      "Level 339/340 | Skill Avg 41.99/42 | Cata 37/38 | NW 999.99M/10B | CW 299.99/300",
      159
    ],
    Lieutenant: [
      "Commander",
      mockRequirements(419, "49.99", 44, 999_999_999, 749.99),
      "Level 419/420 | Skill Avg 49.99/50 | Cata 44/45 | NW 999.99M/18B | CW 749.99/750",
      160
    ],
    Commander: [
      "General",
      mockRequirements(499, "54.99", 49, 29_990_000_000, 1499.99),
      "Level 499/500 | Skill Avg 54.99/55 | Cata 49/50 | NW 29.99B/30B | CW 1,499.99/1,500",
      160
    ]
  };

  describe.each(LONGEST_NAMES)("%s", (name) => {
    it.each(Object.keys(missing))("fits !rankcheck of a %s in one line, in guild and officer chat", async (rank) => {
      const [next, stats, progress, length] = missing[rank];
      mockRank = rank;
      mockStats = stats;
      const full = `${name}'s rank: ${rank} | Next: ${next} | 0/3 reqs met | Missing: ${progress}`;

      expect(full).toHaveLength(length);
      expect(await run(RankCheckCommand, "!rankcheck", { player: name })).toEqual({ sent: [`/gc ${full}`], lines: [full], discord: [full] });
      expect(await run(RankCheckCommand, "!rankcheck", { player: name, officer: true })).toEqual({ sent: [`/oc ${full}`], lines: [full], discord: [full] });
    });

    it("accepts the name as an argument", async () => {
      const byPlayer = await run(RankCheckCommand, "!rankcheck", { player: name });
      expect(await run(RankCheckCommand, `!rankcheck ${name}`)).toEqual(byPlayer);
      expect(await run(RankCheckCommand, `!rc   ${name} `)).toEqual(byPlayer);
    });

    it("has room for the ID that gets around the same message twice error", async () => {
      const { sent, lines, discord } = await run(RankCheckCommand, "!rankcheck", { player: name, reject: (_, count) => (count <= 2 ? DUPLICATE : null) });

      expect(sent).toHaveLength(3);
      expect(sent.every((line) => line.length <= CHAT_LIMIT)).toBe(true);
      expect(lines[2].slice(0, -24)).toBe(`${lines[0]} - `);
      expect(lines[2].slice(-24)).toMatch(/^[a-e0-9]{24}$/);
      expect(discord).toEqual([lines[0]]);
    });

    it("keeps the other replies whole", async () => {
      const once = (text) => ({ sent: [`/gc ${text}`], lines: [text], discord: [text] });

      mockStats = mockRequirements(500, 60, 50, 30e9, 1500);
      expect(await run(RankCheckCommand, "!rankcheck", { player: name })).toEqual(once(`${name}'s rank: Lieutenant | Next: Commander | All requirements met!`));
      mockRank = "General";
      expect(await run(RankCheckCommand, "!rankcheck", { player: name })).toEqual(
        once(`${name}'s rank: General | There is no higher rank to earn through requirements.`)
      );
      mockMembers = [];
      expect(await run(RankCheckCommand, "!rankcheck", { player: name })).toEqual(once(`${name} is not in the guild.`));
    });
  });

  it("sends an error reply whole", async () => {
    mockProfileError = "Request to Hypixel API failed. Please try again!";
    expect((await run(RankCheckCommand, "!rankcheck")).discord).toEqual([`[ERROR] ${mockProfileError}`]);

    mockProfileError = new Error("Rate limit exceeded");
    const { sent, discord } = await run(RankCheckCommand, "!rankcheck", { officer: true });
    expect(sent).toEqual(["/oc [ERROR] Rate limit exceeded. Hypixel is rate-limiting the bot; this usually clears within a few minutes."]);
    expect(discord).toEqual([sent[0].slice(4)]);
  });

  it("fits every !reqs reply in one line", async () => {
    const replies = [];
    for (const input of ["1", "2", "3", "4", "nope", ""]) {
      const { sent, lines, discord } = await run(ReqsCommand, `!reqs ${input}`);
      expect(sent).toHaveLength(1);
      expect(discord).toEqual(lines);
      replies.push(lines[0]);
    }

    expect(replies.slice(0, 5)).toEqual([
      "Rank 1: Sergeant (entrance) | Needs 2 of 4: Level 220 | Skill Avg 30 | Cata 32 | NW 5B",
      "Rank 2: Lieutenant | Needs 3 of 5: Level 340 | Skill Avg 42 | Cata 38 | NW 10B | CW 300",
      "Rank 3: Commander | Needs 3 of 5: Level 420 | Skill Avg 50 | Cata 45 | NW 18B | CW 750",
      "Rank 4: General | Needs 3 of 5: Level 500 | Skill Avg 55 | Cata 50 | NW 30B | CW 1,500",
      "That isn't a valid rank number. Use !reqs <1-4> to see what a guild rank requires, e.g. !reqs 1 | Ranks: 1 = Sergeant, 2 = Lieutenant, 3 = Commander, 4 = General"
    ]);
    expect(Math.max(...replies.map((reply) => reply.length))).toBe(161);
  });
});

describe("a rule that is too long for one line", () => {
  const progress = getRequirementResults(OVERSIZED_STATS, OVERSIZED).map(formatProgress);
  const rankCheckReply = (name) => `${name}'s rank: Lieutenant | Next: Commander | 0/12 reqs met | Missing: ${progress.join(" | ")}`;

  beforeEach(() => {
    config.minecraft.guildAutoRank.rules = [OVERSIZED];
    mockStats = OVERSIZED_STATS;
  });

  it.each(
    LONGEST_NAMES.flatMap((name) => [
      [name, false],
      [name, true]
    ])
  )("splits !rankcheck %s between requirements (officer chat: %s)", async (name, officer) => {
    const result = await run(RankCheckCommand, `!rankcheck ${name}`, { officer });

    expect(result.sent.length).toBeGreaterThan(1);
    expect(splitProblems(result, rankCheckReply(name), progress)).toEqual([]);
    expect(result.discord).toEqual([rankCheckReply(name)]);
  });

  it("splits !reqs between requirements", async () => {
    const { lines: ranks } = await run(ReqsCommand, "!reqs");
    expect(ranks[0]).toMatch(/2 = Commander$/);

    const result = await run(ReqsCommand, "!reqs 2");
    const requirements = progress.map((entry) => entry.replace(/[^ ]+\//, ""));

    expect(result.sent.length).toBeGreaterThan(1);
    expect(splitProblems(result, `Rank 2: Commander | Needs all: ${requirements.join(" | ")}`, requirements)).toEqual([]);
    expect(result.discord).toEqual([result.lines.join(" | ")]);
  });

  it("resends a line that was rate limited", async () => {
    const result = await run(RankCheckCommand, `!rankcheck ${LONGEST_NAMES[0]}`, { reject: (_, count) => (count === 1 || count === 3 ? TOO_FAST : null) });
    const [first, again, second, secondAgain, ...rest] = result.lines;

    expect([again, secondAgain]).toEqual([first, second]);
    const shown = [first, second, ...rest];
    expect(splitProblems({ sent: shown.map((line) => `/gc ${line}`), lines: shown }, rankCheckReply(LONGEST_NAMES[0]), progress)).toEqual([]);
    expect(result.discord).toEqual([rankCheckReply(LONGEST_NAMES[0])]);
  });

  it("still sends Discord the full reply once when every line needs an ID", async () => {
    const { discord } = await run(RankCheckCommand, `!rankcheck ${LONGEST_NAMES[0]}`, { reject: (line) => (/ - [a-e0-9]{24}$/.test(line) ? null : DUPLICATE) });
    expect(discord).toEqual([rankCheckReply(LONGEST_NAMES[0])]);
  });

  // These two make sure the checks above notice a bad split.
  it("would notice lines that are too long", () => {
    const line = "x".repeat(CHAT_LIMIT);
    expect(splitProblems({ sent: [`/gc ${line}`], lines: [line] }, line, []).join("\n")).toMatch(/characters: /);
  });

  it("would notice breaks inside a requirement", async () => {
    const setUp = (command) => (command.sendLong = (text) => minecraftCommand.prototype.sendLong.call(command, text, { separator: " " }));
    const result = await run(RankCheckCommand, `!rankcheck ${LONGEST_NAMES[0]}`, { setUp });

    expect(splitProblems(result, rankCheckReply(LONGEST_NAMES[0]), progress).join("\n")).toMatch(/add up|is there 0 times/);
  });
});

// Known defects in the shared src/contracts/minecraftCommand.js. No reply with the real requirements is long enough
// to hit them. Once they're fixed these fail: change `it.failing` to `it` then.
describe("known limits of send()", () => {
  it.failing("keeps a full-length line whole and within the limit when an ID is added", async () => {
    config.minecraft.guildAutoRank.rules = [OVERSIZED];
    mockStats = OVERSIZED_STATS;
    const hasId = (line) => / - [a-e0-9]{24}$/.test(line);
    const { sent } = await run(RankCheckCommand, `!rankcheck ${LONGEST_NAMES[0]}`, { reject: (line) => (hasId(line) ? null : DUPLICATE) });

    const retries = sent.filter(hasId);
    expect(retries.filter((line) => line.length > CHAT_LIMIT)).toEqual([]);
    expect(retries.map((line) => line.slice(4, -27))).toEqual(sent.filter((line) => !hasId(line)).map((line) => line.slice(4)));
  });

  it("counts the /gc prefix when it splits a very long error", async () => {
    mockProfileError = `Request failed: ${"x".repeat(300)}`;
    const { sent } = await run(RankCheckCommand, "!rankcheck");

    expect(sent.filter((line) => line.length > CHAT_LIMIT)).toEqual([]);
  });
});
