const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");

jest.mock("../config.json", () => JSON.parse(JSON.stringify(require("../config.example.json"))), { virtual: true });
jest.mock("../src/contracts/staffCommandLog.js", () => ({ isStaffCommand: () => false, formatInput: () => "", logStaffAction: async () => {} }));
jest.mock("../src/contracts/commandStats.js", () => ({ recordCommandUse() {} }));
// The contest lookup is down; anything else that downloads while loading just never finishes.
jest.mock("axios", () => ({ get: (url) => (url.includes("dawjaw") ? Promise.reject(new Error("down")) : new Promise(() => {})) }));
jest.mock("skyhelper-networth", () => ({ NetworthManager: class {}, ProfileNetworthCalculator: class {} }));
jest.mock("../API/functions/getCalendar.js", () => ({ getSkyblockCalendar: jest.fn() }));

const config = require("../config.json");
const MessageHandler = require("../src/discord/handlers/MessageHandler.js");
const StateHandler = require("../src/minecraft/handlers/StateHandler.js");

beforeEach(() => {
  console.minecraft = () => {};
  console.warn = () => {};
  console.error = () => {};
});

describe("Discord messages", () => {
  const strip = (content, mentions = {}) => {
    const message = {
      content,
      toString: () => content,
      embeds: [],
      attachments: new Map(),
      stickers: new Map(),
      mentions,
      guild: { members: { cache: new Map() }, channels: { cache: new Map() } }
    };
    return new MessageHandler({}).stripDiscordContent(message).then((text) => text.trim());
  };

  it("keeps a message that mentions someone who isn't cached", async () => {
    expect(await strip("hi <@123>", { members: new Map([["123", { displayName: "Bob" }]]) })).toBe("hi @Bob");
    expect(await strip("hi <@123> in <#456>")).toBe("hi @unknown-user in #unknown-channel");
  });

  it("hides IP addresses but not ordinary numbers", async () => {
    expect(await strip("join 192.168.10.25.")).toBe("join [Content Redacted].");
    expect(await strip("join 192.168.10.25:25565")).toBe("join [Content Redacted]:25565");
    expect(await strip("slots 1 2 3 4, 1.5m, v1.8.9, 999.999.999.999")).toBe("slots 1 2 3 4, 1.5m, v1.8.9, 999.999.999.999");
  });
});

describe("reconnecting", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("waits longer after each failure, and starts over once a connection lasts", () => {
    const connect = jest.fn();
    const handler = new StateHandler({ connect });
    handler.bot = { username: "HG_Bridge" };

    for (const seconds of [5, 10, 20, 40, 60, 60]) {
      connect.mockClear();
      handler.onLogin();
      handler.onEnd();
      jest.advanceTimersByTime(seconds * 1000 - 1);
      expect(connect).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(connect).toHaveBeenCalledTimes(1);
    }

    handler.onLogin();
    jest.advanceTimersByTime(60000);
    connect.mockClear();
    handler.onEnd();
    jest.advanceTimersByTime(5000);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe("join request button", () => {
  const press = async (roles) => {
    global.bot = { chat: jest.fn(), _client: { chat() {} } };
    const replies = [];
    await require("../src/discord/events/interactionCreate.js").execute({
      customId: "joinRequestAccept:NewPlayer",
      isChatInputCommand: () => false,
      isButton: () => true,
      deferred: true,
      deferReply: async () => {},
      followUp: async ({ embeds }) => replies.push(embeds[0].data.description),
      editReply: async ({ embeds }) => replies.push(embeds[0].data.description),
      user: { id: "1", username: "someone" },
      member: { id: "1", roles: { cache: roles.map((id) => ({ id })) } },
      client: { commands: new Map() }
    });
    return { said: global.bot.chat.mock.calls.flat(), reply: replies[0] };
  };

  it("only works for staff", async () => {
    const refused = await press([]);
    expect(refused.said).toEqual([]);
    expect(refused.reply).toMatch(/don't have permission/);

    expect((await press([config.discord.commands.commandRole])).said).toEqual(["/g accept NewPlayer"]);
  });
});

describe("SkyBlock events", () => {
  const interaction = (action) => {
    const replies = [];
    return {
      replies,
      options: { getString: (name) => (name === "action" ? action : null) },
      member: { roles: { cache: new Map([[config.discord.commands.commandRole, {}]]) } },
      user: { id: "1" },
      followUp: async ({ embeds }) => replies.push(embeds[0].data)
    };
  };

  it("/edit-events lists the events", async () => {
    const list = interaction("list");
    await require("../src/discord/commands/eventsCommand.js").execute(list);
    expect(list.replies[0].description).toContain("DARK_AUCTION");
  });

  it("still announces events when the contest crops can't be looked up, and stops when turned off", async () => {
    jest.useFakeTimers();
    const Command = require("../src/contracts/minecraftCommand.js");
    const send = jest.spyOn(Command.prototype, "send").mockResolvedValue(undefined);
    const at = (name) => ({ name, events: [{ start_timestamp: Date.now() + 90 * 1000 }] });
    const { getSkyblockCalendar } = require("../API/functions/getCalendar.js");
    getSkyblockCalendar.mockReturnValue({ events: { JACOBS_CONTEST: at("Jacob's Contest"), DARK_AUCTION: at("Dark Auction") } });

    require("../src/minecraft/other/eventNotifier.js");
    await jest.advanceTimersByTimeAsync(65 * 1000);
    expect(send.mock.calls.flat()).toEqual(["[EVENT] Jacob's Contest: Starting now!", "[EVENT] Dark Auction: Starting now!"]);

    send.mockClear();
    config.minecraft.skyblockEventsNotifications.enabled = false;
    getSkyblockCalendar.mockReturnValue({ events: { DARK_AUCTION: at("Dark Auction") } });
    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(send).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe("/help", () => {
  const help = async (command) => {
    const { Collection } = require("discord.js");
    const commands = new Collection([["verify", require("../src/discord/commands/verifyCommand.js")]]);
    const replies = [];
    await require("../src/discord/commands/helpCommand.js").execute({
      client: { commands },
      options: { getString: () => command },
      followUp: async ({ embeds }) => replies.push(embeds[0].data)
    });
    return replies[0];
  };

  it("finds commands built with SlashCommandBuilder", async () => {
    expect((await help("verify")).title).toBe("**/verify**");
    expect(JSON.stringify(await help(null))).not.toContain("undefined");
  });

  it("says when a command doesn't exist instead of never answering", async () => {
    await expect(help("nope")).rejects.toThrow("not found");
  });
});
