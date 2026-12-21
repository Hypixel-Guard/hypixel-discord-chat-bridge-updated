const { describe, it, expect, beforeEach } = require("@jest/globals");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(jest.requireActual("../config.example.json")));
    const requirements = { skyblockLevel: 100, skyblockDungeonsLevel: 20, skyblockNetworth: 30_000_000_000 };
    config.minecraft.guildAutoRank.rules = [
      { name: "Member to Trusted", fromRank: "Member", requiredToHave: 2, requirements },
      { name: "Trusted to Elite", fromRank: "Trusted", requirements }
    ];
    return config;
  },
  { virtual: true }
);

let mockRank;
let mockStats;
let mockProfileError;
let mockGuildError;
let mockLinked; // contents of data/linked.json, or null when it doesn't exist
jest.mock("fs", () => {
  const actual = jest.requireActual("fs");
  return {
    ...actual,
    readFileSync: (path, ...args) => {
      if (path !== "data/linked.json") return actual.readFileSync(path, ...args);
      if (mockLinked === null) throw new Error("ENOENT");
      return mockLinked;
    }
  };
});
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({
  getUUID: async (name) => {
    if (name === "Nobody") throw "Invalid username.";
    return `uuid-${name}`;
  },
  getUsername: async (uuid) => uuid.slice(5)
}));
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({
  getGuild: async () => {
    if (mockGuildError) throw mockGuildError;
    return {
      members: ["Alex", "Linked_One", "_Nick_"].map((name) => ({ uuid: `uuid-${name}`, rank: mockRank })),
      ranks: ["Member", "Trusted", "Elite"].map((name, index) => ({ name, priority: index + 1 }))
    };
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

const HypixelDiscordChatBridgeError = require("../src/contracts/errorHandler.js");
const command = require("../src/discord/commands/rankCheckCommand.js");

const GREEN = 2067276;
const RED = 15548997;

async function run(username = null, nickname = null) {
  const followUp = jest.fn();
  await command.execute({ options: { getString: () => username }, user: { id: "discord" }, member: { nickname }, followUp });
  expect(followUp).toHaveBeenCalledTimes(1);
  return followUp.mock.calls[0][0].embeds[0].toJSON();
}

const fields = (embed) => Object.fromEntries(embed.fields.map(({ name, value }) => [name, value]));

beforeEach(() => {
  global.bot = { username: "Bot" };
  mockRank = "Member";
  mockStats = { skyblockLevel: 100, skyblockDungeonsLevel: 10.5, skyblockNetworth: 25_680_000_000 };
  mockProfileError = null;
  mockGuildError = null;
  mockLinked = "{}";
});

describe("/rankcheck", () => {
  it("shows met and unmet requirements together", async () => {
    const embed = await run("Alex");
    expect(embed.color).toBe(RED);
    expect(embed.title).toBe("Alex **hasn't** got the requirements for Trusted!");
    expect(embed.description).toBe("**Current rank:** Member\n**Next rank:** Trusted\n\n**1/2 requirements met** (any 2 of the 3 below are enough)");
    expect(embed.thumbnail.url).toBe("https://www.mc-heads.net/avatar/Alex");
    expect(fields(embed)).toEqual({
      "Skyblock Level": ":white_check_mark: 100/100",
      "Skyblock Dungeons Level": ":x: 10.5/20",
      "Skyblock Networth": ":x: 25.68B/30B"
    });
  });

  it("shows a missing stat as 0", async () => {
    mockStats = { skyblockLevel: null };
    const embed = await run("Alex");
    expect(embed.description).toContain("**0/2 requirements met**");
    expect(fields(embed)).toEqual({ "Skyblock Level": ":x: 0/100", "Skyblock Dungeons Level": ":x: 0/20", "Skyblock Networth": ":x: 0/30B" });
  });

  it("turns green once enough are met, still listing the ones that aren't", async () => {
    mockStats.skyblockDungeonsLevel = 20;
    const embed = await run("Alex");
    expect(embed.color).toBe(GREEN);
    expect(embed.title).toBe("Alex **has** got the requirements for Trusted!");
    expect(embed.description).toContain("**2/2 requirements met**");
    expect(fields(embed)["Skyblock Networth"]).toBe(":x: 25.68B/30B");
  });

  it("says to ask staff when enough are met but auto rank is off", async () => {
    const config = require("../config.json");
    mockStats.skyblockDungeonsLevel = 20;
    expect((await run("Alex")).description).not.toContain("ask staff");
    config.minecraft.guildAutoRank.enabled = false;
    const embed = await run("Alex");
    config.minecraft.guildAutoRank.enabled = true;
    expect(embed.description).toContain("Auto rank is off, so ask staff for a promotion.");
  });

  it("doesn't round a near miss up to the requirement", async () => {
    mockStats.skyblockNetworth = 29_996_000_000;
    expect(fields(await run("Alex"))["Skyblock Networth"]).toBe(":x: 29.99B/30B");
  });

  it("handles all requirements being met", async () => {
    mockStats = { skyblockLevel: 200, skyblockDungeonsLevel: 40, skyblockNetworth: 30_000_000_000 };
    const embed = await run("Alex");
    expect(embed.color).toBe(GREEN);
    expect(embed.description).toContain("**2/2 requirements met**"); // not 3/2
    expect(embed.fields.every(({ value }) => value.startsWith(":white_check_mark:"))).toBe(true);

    mockRank = "Trusted";
    expect((await run("Alex")).description).toContain("**3/3 requirements met** (all 3 below are needed)");
  });

  it("says when there is no higher rank", async () => {
    mockRank = "Elite";
    const embed = await run("Alex");
    expect(embed.description).toBe("**Current rank:** Elite\n\nThere is no higher rank to earn through requirements.");
    expect(embed.fields ?? []).toEqual([]);
  });

  it("refuses players outside the guild and invalid usernames without reporting a fault", async () => {
    await expect(run("Steve")).rejects.toEqual(new HypixelDiscordChatBridgeError("Steve is not in the guild."));
    for (const username of ["Nobody", "not a name", "../x", "a".repeat(17)]) {
      const error = await run(username).catch((error) => error);
      expect(error).toBeInstanceOf(HypixelDiscordChatBridgeError);
      expect(error.message).toBe("Invalid username.");
    }
  });

  it("fails when Hypixel's API does, instead of showing no progress", async () => {
    mockProfileError = "Request to Hypixel API failed. Please try again!";
    await expect(run("Alex")).rejects.toBe(mockProfileError);
    mockGuildError = new Error("down");
    await expect(run("Alex")).rejects.toBe(mockGuildError);
  });

  it("still works for a player without SkyBlock profiles", async () => {
    mockProfileError = "Player has no SkyBlock profiles.";
    expect((await run("Alex")).fields).toHaveLength(3);
  });

  describe("without a username", () => {
    it("uses the linked account over the nickname", async () => {
      mockLinked = JSON.stringify({ "uuid-Other": "someone", "uuid-Linked_One": "discord" });
      expect((await run(null, "_Nick_")).title).toMatch(/^Linked\\_One /);
      expect((await run("Alex", "_Nick_")).title).toMatch(/^Alex /);
    });

    it.each(["{}", "not json", "null", null])("falls back to the nickname when linked.json is %s", async (linked) => {
      mockLinked = linked;
      const embed = await run(null, "_Nick_");
      expect(embed.title).toMatch(/^\\_Nick\\_ /);
      expect(embed.thumbnail.url).toBe("https://www.mc-heads.net/avatar/_Nick_");
    });

    it.each([null, "Alex | EU"])("asks for a username when the nickname is %s", async (nickname) => {
      await expect(run(null, nickname)).rejects.toEqual(new HypixelDiscordChatBridgeError("Please input a username"));
    });
  });
});
