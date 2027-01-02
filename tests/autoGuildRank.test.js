const { describe, it, expect, beforeEach, afterEach, jest: mockJest } = require("@jest/globals");
const { EventEmitter } = require("events");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.minecraft.guildAutoRank = {
      enabled: false,
      rules: [
        { name: "Up", action: "promote", fromRank: "Member", requiredToHave: 1, requirements: { skyblockLevel: 100 } },
        { name: "Down", action: "demote", fromRank: "Elite", requiredToHave: 1, requirements: { skyblockLevel: 300 } }
      ]
    };
    return config;
  },
  { virtual: true }
);
jest.mock("skyhelper-networth", () => ({ NetworthManager: class {}, ProfileNetworthCalculator: class {} }));
jest.mock("axios", () => ({ get: () => new Promise(() => {}) }));
jest.mock("../src/contracts/demotionBlacklist.js", () => ({ loadDemotionBlacklist: () => ({}), isDemotionBlacklisted: () => false }));
jest.mock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: async () => ({}) }));
jest.mock("../src/contracts/getVariableStats.js", () => ({ getPlayerVariableStats: async (uuid) => ({ username: uuid, skyblockLevel: 200 }) }));
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({
  getPlayer: async () => ({}),
  getGuild: async () => ({
    members: [
      { uuid: "Alice", rank: "Member" },
      { uuid: "Bob", rank: "Member" },
      { uuid: "Cara", rank: "Elite" }
    ]
  })
}));

const { runAutoGuildRank } = require("../src/discord/other/autoGuildRank.js");
const autorank = require("../src/discord/commands/autorankCommand.js");

const ANSWERS = {
  "/g promote Alice": "[MVP+] Alice was promoted from Member to Trusted",
  "/g promote Bob": "You can only promote up to your own rank!",
  "/g demote Cara": "[VIP] Cara was demoted from Elite to Trusted"
};
let answers;
let sent;
let logged;

beforeEach(() => {
  mockJest.useFakeTimers();
  for (const level of ["discord", "warn", "error"]) console[level] = () => {};
  answers = { ...ANSWERS };
  sent = [];
  logged = [];
  global.client = { channels: { cache: { get: () => ({ send: async ({ embeds }) => logged.push(embeds[0]) }) } } };
  global.bot = Object.assign(new EventEmitter(), {
    username: "HG_Bridge",
    _client: { chat() {} },
    chat(text) {
      sent.push(text);
      if (answers[text]) setTimeout(() => bot.emit("message", { toString: () => answers[text] }), 50);
    }
  });
});
afterEach(() => mockJest.useRealTimers());

async function finish(promise) {
  await mockJest.advanceTimersByTimeAsync(60 * 1000);
  return promise;
}

describe("auto rank", () => {
  it("only counts and logs what Hypixel confirmed, and keeps going after a refusal", async () => {
    const result = await finish(runAutoGuildRank());

    expect(sent).toEqual(Object.keys(ANSWERS));
    expect(result.changes.map(({ username }) => username)).toEqual(["Alice", "Cara"]);
    expect(result.failed).toEqual(["**Bob** (Member), promote: Hypixel said: You can only promote up to your own rank!"]);
    expect(logged.map(({ title }) => title)).toEqual(["Alice was auto promoted", "Cara was auto demoted", "Auto rank couldn't change 1 member(s)"]);
  });

  it("reports a change Hypixel never answered", async () => {
    delete answers["/g promote Bob"];
    const result = await finish(runAutoGuildRank());
    expect(result.failed[0]).toContain("Hypixel didn't answer");
    expect(result.changes).toHaveLength(2);
  });

  it("changes and logs nothing in a preview", async () => {
    const result = await finish(runAutoGuildRank({ dryRun: true }));
    expect(result.changes).toHaveLength(3);
    expect([sent, logged, result.failed]).toEqual([[], [], []]);
  });

  it("shows the refused changes in /autorank", async () => {
    const replies = [];
    await finish(autorank.execute({ options: { getBoolean: () => true }, editReply: async (reply) => replies.push(reply) }));
    const { description } = replies.at(-1).embeds[0].data;
    expect(description).toContain("**Promoted (1)**\n**Alice**");
    expect(description).toContain("**Couldn't change (1)**\n**Bob**");
  });
});
