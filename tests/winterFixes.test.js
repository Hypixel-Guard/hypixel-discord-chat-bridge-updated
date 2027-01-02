const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const { EventEmitter } = require("events");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.minecraft.guildRequirements = { enabled: true, autoAccept: true, requiredToHave: 1, requirements: { skyblockLevel: 200 } };
    config.minecraft.hypixelUpdates = { enabled: true, hypixelNews: true };
    config.discord.other.messageMode = "webhook";
    config.web = { enabled: true, port: 0, token: "secret" };
    return config;
  },
  { virtual: true }
);
jest.mock("skyhelper-networth", () => ({
  NetworthManager: class {},
  ProfileNetworthCalculator: class {
    getNetworth = async () => ({});
  }
}));
jest.mock("axios", () => ({ get: jest.fn(() => new Promise(() => {})) }));
const mockFeed = jest.fn(async () => ({ items: [] }));
jest.mock(
  "rss-parser",
  () =>
    class {
      parseURL = (url) => mockFeed(url);
    }
);
jest.mock("../src/contracts/commandStats.js", () => ({ recordCommandUse() {} }));
jest.mock("../src/contracts/commandBlacklist.js", () => ({
  isBlacklisted: (id) => id === "666",
  isPlayerBlacklisted: async (name) => name === "BlockedPlayer"
}));
jest.mock("../src/contracts/warpoutSettings.js", () => ({ getWarpoutMode: () => "normal" }));
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async () => "u".repeat(32), getUsername: async () => "Applicant" }));
const mockProfile = jest.fn();
jest.mock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: (...args) => mockProfile(...args) }));
const mockPlayer = jest.fn();
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({
  getGuild: async () => ({ name: "Guild", members: [] }),
  getPlayer: (...args) => mockPlayer(...args)
}));

const axios = require("axios");
const config = require("../config.json");
const RealPlayer = require("hypixel-api-reborn/src/structures/Player.js");

let said;
const connectBot = () => {
  said = [];
  global.bot = Object.assign(new EventEmitter(), { username: "HG_Bridge", player: {}, _client: { chat() {} }, chat: (text) => said.push(text) });
};
const hear = (text) => bot.emit("message", { toString: () => text, toMotd: () => text });
const wait = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  for (const level of ["minecraft", "discord", "web", "broadcast", "warn", "error"]) console[level] = jest.fn();
  connectBot();
  mockPlayer.mockResolvedValue({ nickname: "Applicant", stats: {} });
});
afterEach(() => jest.useRealTimers());

async function use(file, message = "!command") {
  const Command = require(`../src/minecraft/commands/${file}.js`);
  const command = new Command({});
  const replies = [];
  command.send = async (text) => replies.push(text);
  await command.onCommand("Alex", message);
  return replies;
}

describe("requirement checks", () => {
  const { checkRequirements } = require("../src/discord/commands/requirementsCommand.js");

  it("fails instead of counting the player's stats as 0 when Hypixel's API is down", async () => {
    mockProfile.mockRejectedValue("Request to Hypixel API failed. Please try again!");
    await expect(checkRequirements("u".repeat(32))).rejects.toThrow("isn't returning this player's SkyBlock stats");
  });

  it("still counts someone without a SkyBlock profile as 0", async () => {
    mockProfile.mockRejectedValue("Player has no SkyBlock profiles.");
    expect(await checkRequirements("u".repeat(32))).toMatchObject({ passed: false, requirementsPassed: 0 });
  });

  it("tells staff to check a join request by hand when the stats can't be loaded", async () => {
    mockProfile.mockRejectedValue("Request to Hypixel API failed. Please try again!");
    const edit = jest.fn(async () => {});
    global.client = { channels: { cache: { get: () => ({ send: async () => ({ edit }) }) } } };
    const ChatHandler = require("../src/minecraft/handlers/ChatHandler.js");
    const handler = new ChatHandler({ broadcastMessage() {} }, {});
    handler.checkBlacklist = async () => ({ entry: undefined, checked: true });
    handler.registerEvents(bot);
    await handler.onMessage({ toString: () => "[MVP+] Applicant has requested to join the Guild!", toMotd: () => "" });

    expect(said).toEqual(["/oc Couldn't check Applicant's requirements, please check them by hand"]);
    expect(edit.mock.calls[0][0].embeds[1].description).toContain("Couldn't check");
  });
});

describe("command blacklist", () => {
  const CommandHandler = require("../src/minecraft/CommandHandler.js");
  const { Collection } = require("discord.js");
  const ran = jest.fn();
  const handler = Object.assign(Object.create(CommandHandler.prototype), {
    prefix: "!",
    cooldowns: new Map(),
    commands: new Collection([["test", { name: "test", onCommand: ran }]])
  });
  const handle = async (name, discordId) => {
    ran.mockClear();
    handler.handle(name, "!test", false, false, discordId);
    await wait(5);
    return ran.mock.calls.length === 1;
  };

  it("goes by the Discord id for commands typed in Discord, not by the display name", async () => {
    expect(await handle("SomeNickname", "666")).toBe(false);
    expect(await handle("BlockedPlayer", "1")).toBe(true);
    expect(await handle("BlockedPlayer", null)).toBe(false);
  });

  it("logs a command that fails", async () => {
    ran.mockRejectedValueOnce(new Error("broken"));
    handler.handle("Alex", "!test", false);
    await wait(5);
    expect(console.error).toHaveBeenCalledWith(new Error("broken"));
  });

  it("sends Soopy the whole command, including an &", async () => {
    handler.handle("Alex", "-define a&b", false);
    await wait(5);
    expect(new URL(axios.get.mock.calls.at(-1)[0]).searchParams.get("cmd")).toBe("define a&b");
  });
});

describe("/guildtop", () => {
  const top = async (...lines) => {
    const replies = [];
    bot.chat = () => lines.forEach(hear);
    await require("../src/discord/commands/guildTopCommand.js").execute({
      options: { getString: () => null },
      followUp: async ({ embeds }) => replies.push(embeds[0].data.description)
    });
    return replies[0];
  };

  it("ignores other chat lines that arrive in between", async () => {
    const list = await top("  Top Guild Experience  ", "  1. [MVP+] Alex 12,345 Guild Experience  ", "Guild > Bob: brb.", "2. Steve 300 Guild Experience");
    expect(list).toBe("`1.` **Alex** - `12,345` Guild Experience\n`2.` **Steve** - `300` Guild Experience\n");
  });

  it("says so when there is no list", async () => {
    await expect(top("Guild > Bob: brb.")).rejects.toThrow("Could not retrieve");
  });
});

describe("restarting", () => {
  it("leaves nothing of the old run behind", async () => {
    jest.useFakeTimers();
    const MinecraftState = require("../src/minecraft/handlers/StateHandler.js");
    const connect = jest.fn();
    const waiting = new MinecraftState({ connect });
    waiting.bot = bot;
    waiting.onEnd("kicked");
    waiting.stop();
    waiting.onEnd("restart");

    const DiscordManager = require("../src/discord/DiscordManager.js");
    const DiscordState = require("../src/discord/handlers/StateHandler.js");
    const setPresence = jest.fn();
    const manager = Object.create(DiscordManager.prototype);
    manager.client = { uptime: 1, user: { tag: "bot", setPresence }, destroy: jest.fn(async () => {}) };
    manager.onInterrupt = () => {};
    process.on("SIGINT", manager.onInterrupt);
    manager.stateHandler = new DiscordState(manager);
    global.client = { guilds: { fetch: () => new Promise(() => {}) } };
    manager.stateHandler.onReady();
    await manager.stop();
    jest.advanceTimersByTime(10 * 60 * 1000);

    expect(connect).not.toHaveBeenCalled();
    expect(setPresence).toHaveBeenCalledTimes(1);
    expect(process.listeners("SIGINT")).not.toContain(manager.onInterrupt);
    expect(manager.client.destroy).toHaveBeenCalled();
  });
});

describe("websocket", () => {
  it("survives bad messages, keeps working after a reconnect and frees its port", async () => {
    const WebSocket = require("ws");
    const WebServer = require("../src/web/WebsiteManager.js");
    const web = new WebServer({});
    await web.connect();
    await new Promise((resolve) => web.server.once("listening", resolve));
    const ws = new WebSocket(`ws://localhost:${web.server.address().port}/message`);
    await new Promise((resolve) => ws.once("open", resolve));

    for (const text of ["not json", "null", JSON.stringify({ type: "message", token: "wrong", data: "/g disband" })]) ws.send(text);
    connectBot();
    ws.send(JSON.stringify({ type: "message", token: "secret", data: "/gc hi" }));
    await wait(50);
    expect(said).toEqual(["/gc hi"]);

    const received = new Promise((resolve) => ws.once("message", (data) => resolve(JSON.parse(data))));
    web.broadcast({ text: "hello" });
    expect(await received).toEqual({ text: "hello" });

    const closed = new Promise((resolve) => web.server.once("close", resolve));
    web.stop();
    await closed;
  });
});

describe("relayed messages", () => {
  const relay = async (content) => {
    jest.useFakeTimers();
    const MessageHandler = require("../src/discord/handlers/MessageHandler.js");
    const sent = [];
    const handler = new MessageHandler({ broadcastMessage: ({ message }) => sent.push(message) });
    handler.shouldBroadcastMessage = () => true;
    handler.stripDiscordContent = async () => content;
    global.client = { user: { id: "bot" } };
    handler.onMessage({
      author: { id: "1" },
      member: { displayName: "Bob", user: {} },
      channel: { id: "c" },
      attachments: new Map(),
      guild: { members: { fetch: async () => ({ roles: { cache: [] } }) } }
    });
    await jest.advanceTimersByTimeAsync(60 * 1000);
    return sent;
  };

  it("cuts off after 4 lines, even when the lines are the same", async () => {
    const line = "a".repeat(199);
    expect(await relay(Array(10).fill(line).join(" "))).toEqual([line, line, line, line, "Message too long. Truncated."]);
  });

  it("doesn't say a message was cut off when all of it was sent", async () => {
    const lines = ["a", "b", "c", "d"].map((letter) => letter.repeat(199));
    expect(await relay(lines.join(" "))).toEqual(lines);
  });

  it("doesn't let text typed in Minecraft ping people on Discord", async () => {
    const DiscordManager = require("../src/discord/DiscordManager.js");
    const send = jest.fn();
    const manager = Object.create(DiscordManager.prototype);
    Object.assign(manager, { app: { discord: {} }, toggleChains: new Map(), stateHandler: { getChannel: async () => ({ id: "c" }) }, getWebhook: async () => ({ send }) });
    await manager.onBroadcast({ fullMessage: "", chat: "Guild", chatType: "Guild", username: "Bob", guildRank: "[Member]", message: "hi <@123>" });
    expect(send.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
  });
});

describe("Minecraft commands", () => {
  it("!warpout: an old timeout doesn't end the next warpout", async () => {
    jest.useFakeTimers();
    const Warpout = require("../src/minecraft/commands/warpoutCommand.js");
    const command = new Warpout({});
    const replies = [];
    command.send = async (text) => replies.push(text);

    command.onCommand("Alex", "!warpout First");
    await jest.advanceTimersByTimeAsync(1000);
    hear("You cannot invite that player since they're not online.");
    await jest.advanceTimersByTimeAsync(40 * 1000);
    command.onCommand("Alex", "!warpout Second");
    await jest.advanceTimersByTimeAsync(30 * 1000);
    expect(replies).toEqual(["First is offline!"]);

    await jest.advanceTimersByTimeAsync(40 * 1000);
    expect(replies).toEqual(["First is offline!", "Second didn't accept the party invite in time."]);
  });

  it("!specialmayor follows the SkyBlock year while the bot keeps running", async () => {
    jest.useFakeTimers();
    const yearMs = 446400000;
    const during = (year) => jest.setSystemTime(1560275700000 + (year - 1) * yearMs + 1000);
    during(366);
    expect(await use("specialMayorCommand")).toEqual(["Not Special Mayor, 2 years until the next one! It is speculated to be Derpy."]);
    during(368);
    expect(await use("specialMayorCommand")).toEqual(["Special Mayor this year! It is speculated to be Derpy."]);
    during(369);
    expect(await use("specialMayorCommand")).toEqual(["Not Special Mayor, 7 years until the next one! It is speculated to be Jerry."]);
  });

  it("!mayor shows the running election, not the one the mayor already won", async () => {
    const mayor = { name: "Diana", perks: [], election: { candidates: [{ name: "Diana", votes: 10 }] } };
    axios.get.mockResolvedValueOnce({ data: { mayor, current: { candidates: [{ name: "Cole", votes: 3 }, { name: "Paul", votes: 1 }] } } });
    expect((await use("mayorCommand"))[1]).toBe("[MAYOR] Current Election: Cole has 75.00% of the votes.");
    axios.get.mockResolvedValueOnce({ data: { mayor } });
    expect(await use("mayorCommand")).toHaveLength(1);
  });

  it("reads the stats the Hypixel library really has", async () => {
    const stats = {
      Duels: { wins: 12, uhc_duel_wins: 7, uhc_duel_losses: 2 },
      WoolGames: { progression: { experience: 0 }, wool_wars: { stats: { wins: 6, games_played: 10, wool_placed: 50, blocks_broken: 25 } } },
      MurderMystery: { wins: 3, games: 9, kills: 4 }
    };
    mockPlayer.mockResolvedValue(new RealPlayer({ uuid: "a", displayname: "Alex", stats, achievements: {} }, {}));
    expect((await use("duelsStatsCommand", "!duels Alex uhc"))[0]).toContain("Alex Wins: 7 ");
    expect((await use("duelsStatsCommand", "!duels Alex boxing"))[0]).toContain("Boxing duel stats aren't available");
    expect((await use("woolwarsCommand"))[0]).toContain("Alex: W: 6 | WLR: 1.50");
    expect((await use("woolwarsCommand"))[0]).toContain("(5.00 per game)");
    expect((await use("murderMysteryCommand"))[0]).toContain("KDR: 4.00");
  });
});

it("reads dungeon stats when a class was never played", () => {
  const { getDungeons } = require("../API/stats/dungeons.js");
  const dungeons = getDungeons({ dungeons: { dungeon_types: { catacombs: { experience: 1000 } }, player_classes: { mage: { experience: 1000 } } } });
  expect(dungeons.dungeons.level).toBeGreaterThan(0);
  expect(dungeons.classes.tank.level).toBe(0);
});

it("announces a Hypixel update once and doesn't keep downloading old ones", async () => {
  jest.useFakeTimers();
  const now = Math.floor(Date.now() / 1000);
  mockFeed.mockResolvedValue({ items: [] });
  require("../src/minecraft/other/skyblockNotifier.js");
  await jest.advanceTimersByTimeAsync(100);

  mockFeed.mockImplementation(async (url) => ({ items: url.includes("news") ? [{ title: "New", link: "new" }, { title: "Old", link: "old" }] : [] }));
  axios.get.mockClear();
  // Takes longer than the 10 seconds between checks.
  axios.get.mockImplementation(
    (url) => new Promise((resolve) => setTimeout(() => resolve({ data: `<time class="u-dt" data-time="${url === "new" ? now : now - 90000}"></time>` }), 15000))
  );
  await jest.advanceTimersByTimeAsync(2 * 60 * 1000);

  expect(said).toEqual(["/gc [HYPIXEL UPDATE] New | new"]);
  expect(axios.get.mock.calls.map(([url]) => url)).toEqual(["new", "old"]);
});
