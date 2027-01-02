const { describe, it, expect, beforeEach } = require("@jest/globals");

// Run against the example config (config.json isn't in git), with debug mirroring off so the
// relay tests only see the messages that are actually relayed.
jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.discord.channels.debugMode = false;
    return config;
  },
  { virtual: true }
);

const ChatHandler = require("../src/minecraft/handlers/ChatHandler.js");

describe("ChatHandler", () => {
  describe("uncoloredRegex", () => {
    const regex = /^(?<chatType>\w+) > (?:(?:\[(?<rank>[^\]]+)\] )?(?:(?<username>\w+)(?: \[(?<guildRank>[^\]]+)\])?: )?)?(?<message>.+)$/;

    it("should match a regular message", () => {
      const message = "Guild > [MVP+] DuckySoLucky [Staff]: Test Message";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("Guild");
      expect(match.groups.rank).toBe("MVP+");
      expect(match.groups.username).toBe("DuckySoLucky");
      expect(match.groups.guildRank).toBe("Staff");
      expect(match.groups.message).toBe("Test Message");
    });

    it("should match a message with rank but without guild rank", () => {
      const message = "Guild > [MVP+] DuckySoLucky: Test Message";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("Guild");
      expect(match.groups.rank).toBe("MVP+");
      expect(match.groups.username).toBe("DuckySoLucky");
      expect(match.groups.guildRank).toBeUndefined();
      expect(match.groups.message).toBe("Test Message");
    });

    it("should match a message without rank but with guild rank", () => {
      const message = "Guild > DuckySoLucky [Staff]: Test Message";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("Guild");
      expect(match.groups.rank).toBeUndefined();
      expect(match.groups.username).toBe("DuckySoLucky");
      expect(match.groups.guildRank).toBe("Staff");
      expect(match.groups.message).toBe("Test Message");
    });

    it("should match a message without rank or guild rank", () => {
      const message = "Guild > DuckySoLucky: Test Message";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("Guild");
      expect(match.groups.rank).toBeUndefined();
      expect(match.groups.username).toBe("DuckySoLucky");
      expect(match.groups.guildRank).toBeUndefined();
      expect(match.groups.message).toBe("Test Message");
    });
  });

  describe("coloredRegex", () => {
    const regex =
      /^(?<chatType>§[0-9a-fA-F](Guild|Officer)) > (?<rank>§[0-9a-fA-F](?:\[.*?\])?)?\s*(?<username>[^§\s]+)\s*(?:(?<guildRank>§[0-9a-fA-F](?:\[.*?\])?))?\s*§f: (?<message>.*)/;

    it("should match a regular message", () => {
      const message = "§2Guild > §b[MVP§0+§b] DuckySoSkilled §2[Staff]§f: yeeeee";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("§2Guild");
      expect(match.groups.rank).toBe("§b[MVP§0+§b]");
      expect(match.groups.username).toBe("DuckySoSkilled");
      expect(match.groups.guildRank).toBe("§2[Staff]");
      expect(match.groups.message).toBe("yeeeee");
    });

    it("should match a message with rank but without guild rank", () => {
      const message = "§2Guild > §b[MVP§0+§b] DuckySoSkilled§f: yeeeee";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("§2Guild");
      expect(match.groups.rank).toBe("§b[MVP§0+§b]");
      expect(match.groups.username).toBe("DuckySoSkilled");
      expect(match.groups.guildRank).toBeUndefined();
      expect(match.groups.message).toBe("yeeeee");
    });

    it("should match a message without rank but with guild rank", () => {
      const message = "§2Guild > §7DuckySoSkilled §2[Staff]§f: yeeeee";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("§2Guild");
      expect(match.groups.rank).toBe("§7");
      expect(match.groups.username).toBe("DuckySoSkilled");
      expect(match.groups.guildRank).toBe("§2[Staff]");
      expect(match.groups.message).toBe("yeeeee");
    });

    it("should match a message without rank or guild rank", () => {
      const message = "§2Guild > §7DuckySoSkilled§f: yeeeee";
      const match = message.match(regex);
      expect(match).toBeTruthy();
      expect(match.groups.chatType).toBe("§2Guild");
      expect(match.groups.rank).toBe("§7");
      expect(match.groups.username).toBe("DuckySoSkilled");
      expect(match.groups.guildRank).toBeUndefined();
      expect(match.groups.message).toBe("yeeeee");
    });
  });
  let chatHandler;
  beforeEach(() => {
    chatHandler = new ChatHandler();
  });

  describe("isDiscordMessage", () => {
    it("should return true for a valid Discord message", () => {
      const messages = ["DuckySoSkilled » test", "DuckySoSkilled: test", "DuckySoSkilled > test"];
      for (const message of messages) {
        expect(chatHandler.isDiscordMessage(message)).toBe(true);
      }
    });

    it("should return false for an invalid Discord message", () => {
      const messages = ["DuckySoLucky message", "yeah i agree", "bro you're so bad", "test false: message"];
      for (const message of messages) {
        expect(chatHandler.isDiscordMessage(message)).toBe(false);
      }
    });

    it("should return false for a message that only ends in a separator", () => {
      // A relayed Discord message always has text after "name »", so these are ordinary chat.
      const messages = ["TestMessage>", "AnotherTest >", "gg:", "ok »", "TestMessage> ", "x >   "];
      for (const message of messages) {
        expect(chatHandler.isDiscordMessage(message)).toBe(false);
      }
    });
  });

  describe("guild chat relay", () => {
    const relayed = async (line) => {
      const events = [];
      const handler = new ChatHandler({ broadcastMessage: (event) => events.push(event), broadcastCleanEmbed() {}, broadcastHeadedEmbed() {} }, { handle() {} });
      handler.bot = { username: "HG_Bridge", chat() {} };
      await handler.onMessage({ toString: () => line, toMotd: () => line });
      return events.map((event) => event.message);
    };

    it("relays messages that end in a separator, as well as ordinary ones", async () => {
      expect(await relayed("Guild > [MVP+] ThyRandomOne [CMDR]: TestMessage>")).toEqual(["TestMessage>"]);
      expect(await relayed("Guild > [MVP+] ThyRandomOne [CMDR]: AnotherTest >")).toEqual(["AnotherTest >"]);
      expect(await relayed("Guild > [MVP+] ThyRandomOne [CMDR]: random test message>")).toEqual(["random test message>"]);
      expect(await relayed("Guild > [MVP+] ThyRandomOne [CMDR]: i see")).toEqual(["i see"]);
    });

    it("relays guild and officer chat but not party chat", async () => {
      expect(await relayed("Officer > [MVP+] ThyRandomOne [CMDR]: staff only")).toEqual(["staff only"]);
      expect(await relayed("Party > [MVP+] VenomSinister: [Skyblocker] Crypts: 1/5")).toEqual([]);
    });

    it("relays a player's message that looks like a relayed Discord message", async () => {
      for (const message of ["reminder: event at 5", "tbh: no", "yes > no"]) {
        expect(await relayed(`Guild > [MVP+] ThyRandomOne [CMDR]: ${message}`)).toEqual([message]);
      }
    });

    it("never runs a command as the name typed in front of it", async () => {
      const uses = [];
      const handler = new ChatHandler({ broadcastMessage() {} }, { handle: (...args) => uses.push(args) });
      handler.bot = { username: "HG_Bridge", chat() {} };
      const say = (line) => handler.onMessage({ toString: () => line, toMotd: () => line });

      await say("Guild > [MVP+] ThyRandomOne [CMDR]: !skills");
      await say("Guild > [MVP+] ThyRandomOne [CMDR]: SomeStaff: !skills");
      expect(uses.map(([player]) => player)).toEqual(["ThyRandomOne", "ThyRandomOne"]);
      // CommandHandler only acts on messages that start with the prefix, so the second one does nothing.
      expect(uses[1][1]).toBe("SomeStaff: !skills");
    });

    it("still doesn't send the bot's own relayed Discord messages back", async () => {
      expect(await relayed("Guild > [VIP] HG_Bridge [ELITE]: chazz » test")).toEqual([]);
    });
  });

  describe("isCommand", () => {
    it("!help", () => {
      const message = "!help";
      expect(chatHandler.isCommand(message)).toBe(true);
    });

    it("!skyblock DuckySoSkilled", () => {
      const message = "!skyblock DuckySoSkilled";
      expect(chatHandler.isCommand(message)).toBe(true);
    });

    it("-rtca DeathStreeks", () => {
      const message = "-rtca DeathStreeks";
      expect(chatHandler.isCommand(message)).toBe(true);
    });

    it("-chevent", () => {
      const message = "-chevent";
      expect(chatHandler.isCommand(message)).toBe(true);
    });
  });

  describe("getUsernameFromEventMessage", () => {
    it("should return the username from the message with a MVP+ rank", () => {
      const message = "[MVP+] DuckySoSkilled left the guild!";
      const username = chatHandler.getUsernameFromEventMessage(message);
      expect(username).toBe("DuckySoSkilled");
    });

    it("should return the username from the message with a VIP rank", () => {
      const message = "[VIP] DuckySoSkilled left the guild!";
      const username = chatHandler.getUsernameFromEventMessage(message);
      expect(username).toBe("DuckySoSkilled");
    });

    it("should return the username from the message without a rank", () => {
      const message = "DuckySoSkilled left the guild!";
      const username = chatHandler.getUsernameFromEventMessage(message);
      expect(username).toBe("DuckySoSkilled");
    });
  });
});
