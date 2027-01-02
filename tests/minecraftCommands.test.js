const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });

// Some commands download data while loading, which these tests don't need.
jest.mock("axios", () => ({ get: () => new Promise(() => {}) }));
jest.mock("skyhelper-networth", () => ({ NetworthManager: class {}, ProfileNetworthCalculator: class {} }));

jest.mock("../src/minecraft/constants/words.js", () => ({ getRandomWord: () => "castle", scrambleWord: () => "elcast" }));

let mockProfile = {};
jest.mock("../API/functions/getLatestProfile.js", () => ({
  getLatestProfile: async () => ({ username: "Alex", profile: mockProfile, profileData: {} })
}));
jest.mock("../src/contracts/commandBlacklist.js", () => ({ isPlayerBlacklisted: async () => false }));
jest.mock("../src/contracts/commandStats.js", () => ({ recordCommandUse() {} }));

const { Collection } = require("discord.js");
const minecraftCommand = require("../src/contracts/minecraftCommand.js");
const CommandHandler = require("../src/minecraft/CommandHandler.js");

async function reply(name, message) {
  const Command = require(`../src/minecraft/commands/${name}Command.js`);
  const command = new Command({});
  const sent = [];
  command.send = async (text) => sent.push(text);
  await command.onCommand("Alex", message);
  return sent[0];
}

describe("CommandHandler", () => {
  const handlerWith = (...commands) =>
    Object.assign(Object.create(CommandHandler.prototype), {
      prefix: "!",
      cooldowns: new Map(),
      commands: new Collection(commands.map((command) => [command.name, command]))
    });

  beforeEach(() => {
    console.minecraft = () => {};
  });

  it("answers in the chat each use came from, even when two overlap", async () => {
    const sent = [];
    class Slow extends minecraftCommand {
      name = "slow";
      send(text) {
        sent.push([text, this.officer ? "officer" : "guild", this.discordUserId]);
      }
      async onCommand(player) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        this.send(player);
      }
    }
    const handler = handlerWith(new Slow({}));

    handler.handle("Officer", "!slow", true, true, "1");
    await new Promise((resolve) => setTimeout(resolve, 10));
    handler.handle("Member", "!slow", false);
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(sent).toEqual([
      ["Officer", "officer", "1"],
      ["Member", "guild", null]
    ]);
  });

  it("still shares anything else a command remembers, such as being busy", async () => {
    class Busy extends minecraftCommand {
      name = "busy";
      uses = 0;
      onCommand() {
        this.uses++;
      }
    }
    const command = new Busy({});
    const handler = handlerWith(command);

    handler.handle("Alex", "!busy", false);
    handler.handle("Steve", "!busy", false);
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(command.uses).toBe(2);
  });

  it("flips a coin for !coin", () => {
    const { commands } = new CommandHandler({});
    expect(commands.find((command) => command.aliases?.includes("coin")).name).toBe("flip");
  });
});

describe("command replies", () => {
  it("!calc understands ^ and x", async () => {
    expect(await reply("calculate", "!calc 2^3")).toBe("2^3 = 8");
    expect(await reply("calculate", "!calc 10x5")).toBe("10*5 = 50");
    expect(await reply("calculate", "!calculate 2 x 3 X 4")).toBe("2*3*4 = 24");
    expect(await reply("calculate", "!calc 7-2/2")).toBe("7-2/2 = 6");
  });

  it("!pb explains a floor it doesn't know, and one that was never finished", async () => {
    mockProfile = { dungeons: { dungeon_types: { catacombs: { times_played: { 0: 1, 1: 2 }, fastest_time: { 0: 61000 }, fastest_time_s_plus: { 1: 90000 } } } } };

    expect(await reply("personalBest", "!pb Alex zz")).toMatch(/Invalid Usage/);
    expect(await reply("personalBest", "!pb Alex f7")).toMatch(/no PB on f7/);
    expect(await reply("personalBest", "!pb Alex f1")).toBe("Alex's PB on F1 with S+ rank is 1m 30s");
    expect(await reply("personalBest", "!pb Alex e any")).toBe("Alex's PB on E with ANY rank is 1m 1s");
  });

  it("!fairysouls says when there is no data", async () => {
    mockProfile = {};
    expect(await reply("fairysouls", "!fairysouls")).toBe("Alex has no Fairy Soul data.");
  });
});

describe("!quickmaths", () => {
  let listener;

  beforeEach(() => {
    jest.useFakeTimers();
    global.bot = { username: "HG_Bridge", on: (event, callback) => (listener = callback), removeListener() {} };
  });

  afterEach(() => {
    jest.useRealTimers();
    delete global.bot;
  });

  it.each([
    ["a player", (answer) => `[MVP+] Bob [Elite]: ${answer}`, "Bob"],
    ["a Discord user", (answer) => `[VIP] HG_Bridge [Member]: Kevin » ${answer}`, "Kevin"],
    ["a Discord user replying to someone", (answer) => `HG_Bridge: Kevin replying to Bob » ${answer}`, "Kevin"]
  ])("accepts the answer of %s", async (who, line, winner) => {
    const Command = require("../src/minecraft/commands/quickMathsCommand.js");
    const command = new Command({});
    const sent = [];
    command.send = (text) => sent.push(text);
    command.onCommand("Alex", "!qm");
    await jest.advanceTimersByTimeAsync(300);

    // eslint-disable-next-line no-eval
    const answer = eval(sent[0].match(/is (.*)\?/)[1]);
    listener("Guild", line(answer + 1));
    expect(sent).toHaveLength(1);
    listener("Guild", line(answer));
    expect(sent[1]).toMatch(new RegExp(`^${winner} Correct!`));
  });

  it("!unscramble names the Discord user who guessed it", async () => {
    const Command = require("../src/minecraft/commands/unscrambleCommand.js");
    const command = new Command({});
    const sent = [];
    command.send = (text) => sent.push(text);
    await command.onCommand("Alex", "!unscramble");

    listener("Guild", "[VIP] HG_Bridge [Member]: Kevin J » castle");
    expect(sent[1]).toMatch(/^Kevin J guessed it right!/);
  });
});
