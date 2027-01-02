const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");

jest.mock("../config.json", () => JSON.parse(JSON.stringify(require("../config.example.json"))), { virtual: true });
jest.mock("skyhelper-networth", () => ({ NetworthManager: class {}, ProfileNetworthCalculator: class {} }));
jest.mock("axios", () => ({ get: () => new Promise(() => {}) }));
jest.mock("../src/contracts/staffCommandLog.js", () => ({ isStaffCommand: () => false, formatInput: () => "", logStaffAction: jest.fn(async () => {}) }));
jest.mock("../src/contracts/commandStats.js", () => ({ recordCommandUse() {} }));

const UUIDS = { Bob: "b".repeat(32), Alice: "a".repeat(32), Zed: "c".repeat(32), Away: "d".repeat(32), HG_Bridge: "e".repeat(32), Owner: "f".repeat(32) };
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({
  getUUID: jest.fn(async (name) => {
    const uuid = Object.entries(mockUuids()).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
    if (!uuid) throw "Invalid username.";
    return uuid;
  }),
  getUsername: async (uuid) => Object.entries(mockUuids()).find(([, value]) => value === uuid)[0]
}));
const mockUuids = () => UUIDS;

const mockMember = (name, rank, gexp, joined = 1) => ({ uuid: UUIDS[name], rank, joined, expHistory: { "2027-01-01": gexp, "2026-12-31": 0 } });
const mockGuild = () => ({
  name: "Hypixel Guard",
  ranks: [
    { name: "Elite", priority: 2 },
    { name: "Member", priority: 1 }
  ],
  members: [
    mockMember("Bob", "Member", 100),
    mockMember("Alice", "Elite", 200),
    mockMember("Zed", "Member", 90000),
    mockMember("Away", "Member", 0),
    mockMember("HG_Bridge", "Elite", 0),
    mockMember("Owner", "Guild Master", 0)
  ]
});
const mockHistory = () => ({ members: Object.fromEntries(Object.entries(UUIDS).map(([username, uuid]) => [uuid, { username }])) });
jest.mock("../src/minecraft/other/gexpTracker.js", () => ({
  fetchGuildSnapshot: async () => mockGuild(),
  refreshGexpHistory: async () => ({ guild: mockGuild(), history: mockHistory() }),
  populateUsernames: async () => {},
  readHistory: () => mockHistory()
}));
jest.mock("../src/discord/commands/updateCommand.js", () => ({ updateRoles: jest.fn(async () => {}) }));
jest.mock("../src/discord/commands/requirementsCommand.js", () => ({
  checkRequirements: async () => ({ username: "Bob", passed: true }),
  generateEmbed: () => ({ description: "requirements" })
}));

const config = require("../config.json");
const ChatHandler = require("../src/minecraft/handlers/ChatHandler.js");
const { execute } = require("../src/discord/events/interactionCreate.js");
const { logStaffAction } = require("../src/contracts/staffCommandLog.js");
const { loadBlacklist, addToGuildBlacklist } = require("../src/contracts/guildBlacklist.js");

config.verification.enabled = true;
const STAFF = config.discord.commands.commandRole;
const command = (file) => require(`../src/discord/commands/${file}Command.js`);
const json = (builder) => (builder?.toJSON ? builder.toJSON() : builder);

const commands = new Map(
  ["kick", "promote", "setRank", "mute", "unmute", "invite", "blacklist", "forceUnverify", "gexpCheck", "gexp", "purge", "checkApiKey"].map((file) => [command(file).name, command(file)])
);

let folder;
let answers;
let sent;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-staff-"));
  fs.mkdirSync(path.join(folder, "data"));
  process.chdir(folder);
  fs.writeFileSync("data/linked.json", JSON.stringify({ [UUIDS.Bob]: "111", [UUIDS.Away]: "222" }));
  fs.writeFileSync("data/inactivity.json", JSON.stringify({ [UUIDS.Away]: { id: "222", reason: "away", expire: null } }));
  for (const level of ["discord", "minecraft", "broadcast"]) console[level] = () => {};
  console.error = () => {};
  logStaffAction.mockClear();

  sent = [];
  answers = {};
  global.bot = Object.assign(new EventEmitter(), {
    username: "HG_Bridge",
    player: { uuid: UUIDS.HG_Bridge },
    _client: { chat() {} },
    chat(text) {
      sent.push(text);
      const answer = answers[text];
      if (answer) setImmediate(() => global.bot.emit("message", { toString: () => answer, toMotd: () => answer }));
    }
  });
});

afterEach(() => {
  process.chdir(path.join(__dirname, ".."));
  fs.rmSync(folder, { recursive: true });
  delete global.bot;
});

/** A Discord interaction that records every reply. Builders are turned into JSON, which also validates them. */
function interaction(type, { name, customId, options = {}, subcommand, values, fields = {}, roles = [STAFF], focused } = {}) {
  const replies = [];
  const reply = (kind) => async (payload) => {
    replies.push({
      kind,
      embeds: (payload.embeds ?? []).map(json),
      components: (payload.components ?? []).map(json),
      files: payload.files?.map((file) => file.attachment.toString())
    });
  };
  const is = (wanted) => () => type === wanted;
  const self = {
    replies,
    last: () => replies.at(-1),
    commandName: name,
    customId,
    values,
    deferred: false,
    replied: false,
    isChatInputCommand: is("command"),
    isAutocomplete: is("autocomplete"),
    isButton: is("button"),
    isStringSelectMenu: is("menu"),
    isModalSubmit: is("modal"),
    user: { id: "999", username: "kevin" },
    member: { id: "999", roles: { cache: roles.map((id) => ({ id })) } },
    client: { commands, channels: { cache: new Map() } },
    options: {
      getString: (key) => options[key] ?? null,
      getInteger: (key) => options[key] ?? null,
      getUser: (key) => options[key] ?? null,
      getSubcommand: () => subcommand,
      getFocused: () => focused
    },
    fields: { getTextInputValue: (key) => fields[key] },
    deferReply: async () => (self.deferred = true),
    reply: reply("reply"),
    followUp: reply("followUp"),
    editReply: reply("editReply"),
    update: async (payload) => {
      self.replied = true;
      await reply("update")(payload);
    },
    showModal: async (modal) => replies.push({ kind: "modal", modal: json(modal) }),
    respond: async (suggestions) => replies.push({ kind: "respond", suggestions: suggestions.map(({ name }) => name) })
  };
  return self;
}

async function run(type, options) {
  const fake = interaction(type, options);
  await execute(fake);
  return fake;
}

const text = (fake) => fake.last().embeds[0].description;
const buttonIds = (payload) => payload.components.flatMap((row) => row.components).map(({ custom_id }) => custom_id);

describe("guild commands report what Hypixel answered", () => {
  it("confirms a kick once Hypixel does", async () => {
    answers["/g kick Bob being rude"] = "[MVP+] Bob was kicked from the guild by [VIP] HG_Bridge!";
    expect(text(await run("command", { name: "kick", options: { username: "Bob", reason: "being rude" } }))).toContain("Successfully kicked");
  });

  it.each([
    ["kick", { username: "Bob", reason: "x" }, "/g kick Bob x", "Bob is not in your guild!"],
    ["promote", { username: "Bob" }, "/g promote Bob", "You can only promote up to your own rank!"],
    ["set-rank", { username: "Bob", rank: "Nope" }, "/g setrank Bob Nope", "I couldn't find a rank by the name of 'Nope'!"],
    ["invite", { username: "Bob" }, "/g invite Bob", "[MVP] Bob is already in another guild!"],
    ["mute", { username: "Bob", time: "2y" }, "/g mute Bob 2y", "You cannot mute someone for more than one month"]
  ])("passes on why /%s failed", async (name, options, line, refusal) => {
    answers[line] = refusal;
    const fake = await run("command", { name, options });
    expect(text(fake)).toContain(`Hypixel said: ${refusal}`);
    expect(fs.existsSync("data/pendingGuildJoins.json")).toBe(false);
  });

  it("recognises rank changes and muting everyone", async () => {
    answers["/g setrank Bob Elite"] = "[MVP+] Bob was promoted from Member to Elite";
    answers["/g mute everyone 1h"] = "[VIP] HG_Bridge has muted the guild chat for 1h";
    answers["/g unmute Bob"] = "[VIP] HG_Bridge has unmuted [MVP+] Bob";

    expect(text(await run("command", { name: "set-rank", options: { username: "Bob", rank: "Elite" } }))).toContain("**Elite**");
    expect(text(await run("command", { name: "mute", options: { username: "everyone", time: "1h" } }))).toContain("Successfully muted");
    expect(text(await run("command", { name: "unmute", options: { username: "Bob" } }))).toContain("Successfully unmuted");
  });

  it("says so when Hypixel doesn't answer, ignoring news about other players and chat", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] });
    const done = run("command", { name: "kick", options: { username: "Bob", reason: "x" } });
    await jest.advanceTimersByTimeAsync(100);
    for (const line of ["[VIP] Bobby was kicked from the guild by Alice!", "Guild > Zed: Bob was kicked from the guild by me"]) bot.emit("message", { toString: () => line });
    await jest.advanceTimersByTimeAsync(5000);
    jest.useRealTimers();

    expect(text(await done)).toContain("didn't answer");
    expect(bot.listenerCount("message")).toBe(0);
  });

  it("refuses names that would change the command", async () => {
    await run("command", { name: "promote", options: { username: "Bob; x" } });
    expect(sent).toEqual([]);
  });
});

describe("suggestions", () => {
  const suggest = async (focused, roles) => (await run("autocomplete", { name: "set-rank", focused, roles })).last().suggestions;

  it("lists members and ranks for staff only", async () => {
    expect(await suggest({ name: "username", value: "b" })).toEqual(["Bob", "HG_Bridge"]);
    expect(await suggest({ name: "rank", value: "" })).toEqual(["Member", "Elite"]);
    expect(await suggest({ name: "username", value: "" }, [])).toEqual([]);
  });
});

describe("guild blacklist", () => {
  const add = (options) => run("command", { name: "blacklist", subcommand: "add", options: { reason: "scammer", ...options } });

  it("fills in the linked account, and finds people by either one", async () => {
    await add({ username: "bob" });
    expect(loadBlacklist()).toMatchObject([{ uuid: UUIDS.Bob, username: "Bob", discordId: "111", reason: "scammer", addedBy: "999" }]);

    expect(text(await add({ user: { id: "111" } }))).toContain("already on the guild blacklist");
    const found = await run("command", { name: "blacklist", subcommand: "get", options: { user: { id: "111" } } });
    expect(text(found)).toBe("scammer");

    await run("command", { name: "blacklist", subcommand: "remove", options: { username: "Bob" } });
    expect(loadBlacklist()).toEqual([]);
  });

  it("has working buttons, for staff only", async () => {
    const entry = addToGuildBlacklist({ uuid: UUIDS.Bob, username: "Bob", reason: "scammer", addedBy: "1" });

    expect(text(await run("button", { customId: `blacklist:remove:${entry.id}`, roles: [] }))).toContain("don't have permission");
    expect(loadBlacklist()).toHaveLength(1);

    const form = await run("button", { customId: `blacklist:edit:${entry.id}` });
    expect(form.last().modal.custom_id).toBe(`blacklist:edit:${entry.id}`);
    await run("modal", { customId: `blacklist:edit:${entry.id}`, fields: { reason: "worse" } });
    expect(loadBlacklist()[0].reason).toBe("worse");

    answers["/g kick Bob bye"] = "Bob was kicked from the guild by HG_Bridge!";
    const kicked = await run("modal", { customId: `blacklist:kick:${entry.id}`, fields: { reason: "bye" } });
    expect(text(kicked)).toContain("Kicked **Bob**");

    await run("button", { customId: `blacklist:remove:${entry.id}` });
    expect(loadBlacklist()).toEqual([]);
    expect(logStaffAction.mock.calls.map(([, log]) => `${log.name}: ${log.status}`)).toEqual([
      "Guild blacklist remove (button): failed",
      "Guild blacklist edit (button): success",
      "Guild blacklist kick (button): success",
      "Guild blacklist remove (button): success"
    ]);
  });

  describe("join requests", () => {
    const request = async () => {
      config.minecraft.guildRequirements.enabled = true;
      config.minecraft.guildRequirements.autoAccept = true;
      const shown = [];
      const message = { edit: async (payload) => shown.push(payload) };
      global.client = { channels: { cache: { get: () => ({ send: async (payload) => (shown.push(payload), message) }) } } };
      const handler = new ChatHandler({ broadcastMessage() {} }, {});
      handler.bot = bot;
      const line = "-----------------------------------------------------\n[MVP+] Bob has requested to join the Guild!\nClick here to accept";
      await handler.onMessage({ toString: () => line, toMotd: () => line });
      delete global.client;
      return shown;
    };

    it("accepts someone who meets the requirements", async () => {
      await request();
      expect(sent).toContain("/guild accept Bob");
    });

    it("warns staff and never accepts someone on the blacklist", async () => {
      // Added by Discord account only; Bob is linked to it.
      const entry = addToGuildBlacklist({ discordId: "111", reason: "scammer", addedBy: "1" });
      const shown = await request();

      expect(sent[0]).toBe("/oc [WARNING!] Bob is blacklisted: scammer");
      expect(sent).not.toContain("/guild accept Bob");
      expect(buttonIds({ components: shown[1].components.map(json) })).toEqual(["joinRequestAccept:Bob", `blacklist:view:${entry.id}`]);
      expect(shown[2].embeds).toHaveLength(3);
    });

    it("doesn't accept when the blacklist can't be read", async () => {
      fs.writeFileSync("data/blacklist.json", "broken");
      await request();
      expect(sent).not.toContain("/guild accept Bob");
    });
  });

  it("warns when they join the Discord", async () => {
    addToGuildBlacklist({ uuid: UUIDS.Bob, username: "Bob", reason: "scammer", addedBy: "1" });
    const warnings = [];
    const join = (id) =>
      require("../src/discord/events/blacklistedMemberJoin.js").execute({
        id,
        guild: { id: config.discord.bot.serverID },
        client: { channels: { cache: new Map([[config.discord.channels.loggingChannel, { send: async (payload) => warnings.push(payload.content) }]]) } }
      });

    await join("555");
    await join("111");
    expect(warnings).toEqual([expect.stringContaining("<@111> joined the Discord")]);
  });
});

describe("/force-unverify", () => {
  const linked = () => JSON.parse(fs.readFileSync("data/linked.json", "utf8"));

  it("unlinks by Discord user or by username, and resets their roles", async () => {
    const { updateRoles } = require("../src/discord/commands/updateCommand.js");
    await run("command", { name: "force-unverify", options: { user: { id: "111", username: "bob" } } });
    expect(linked()).toEqual({ [UUIDS.Away]: "222" });
    expect(updateRoles).toHaveBeenCalledWith({ discordId: "111", uuid: null });

    await run("command", { name: "force-unverify", options: { username: "Away" } });
    expect(linked()).toEqual({});
    expect(text(await run("command", { name: "force-unverify", options: { username: "Zed" } }))).toContain("isn't linked");
  });
});

describe("/gexpcheck", () => {
  const open = async () => {
    const fake = await run("command", { name: "gexpcheck", options: { amount: 1000 } });
    const id = buttonIds(fake.last())[0].split(":")[2];
    return { fake, press: (action, extra = {}, type = "button") => run(type, { customId: `gexpcheck:${action}:${id}`, ...extra }) };
  };
  const names = (fake) => [...fake.last().embeds[0].description.matchAll(/\*\*(\S+)\*\*/g)].map(([, name]) => name);

  it("starts with everyone below the requirement, without the bot, the Guild Master and inactive members", async () => {
    const { fake } = await open();
    expect(names(fake)).toEqual(["Bob", "Alice"]);
    expect(fake.last().embeds[0].fields.find(({ name }) => name === "Left out").value).toBe("1 on an inactivity notice");
  });

  it("only lists and kicks inactive members when that filter is picked", async () => {
    const { press } = await open();
    expect(names(await press("inactive"))).toEqual(["Away"]);
    const list = await press("kick", { fields: { value: "bye" } }, "modal");
    expect(list.last().files[0]).toBe("/g kick Away bye");
    expect(names(await press("inactive"))).toEqual(["Bob", "Alice"]);
  });

  it("filters by status, rank and amount", async () => {
    const { press } = await open();
    expect(names(await press("unverified"))).toEqual(["Alice"]);
    expect(names(await press("verified"))).toEqual(["Bob"]);
    expect(names(await press("verified"))).toEqual(["Bob", "Alice"]);
    expect(names(await press("ranks", { values: ["Member"] }, "menu"))).toEqual(["Alice"]);
    await press("ranks", { values: [] }, "menu");
    expect(names(await press("amount", { fields: { value: "150" } }, "modal"))).toEqual(["Bob"]);
    expect(names(await press("meets"))).toEqual(["Alice", "Zed"]);
    expect(text(await press("amount", { fields: { value: "lots" } }, "modal"))).toContain("whole number");
    expect((await press("next", { roles: [] })).last().embeds[0].description).toContain("don't have permission");
  });

  it("creates kick commands without members on an inactivity notice, and runs them once", async () => {
    const { press } = await open();
    const list = await press("kick", { fields: { value: "{username} had {gexp}/{requirement}" } }, "modal");
    expect(list.last().files[0]).toBe("/g kick Bob Bob had 100/1,000\n/g kick Alice Alice had 200/1,000");
    expect(sent).toEqual([]);

    answers["/g kick Bob Bob had 100/1,000"] = "Bob was kicked from the guild by HG_Bridge!";
    answers["/g kick Alice Alice had 200/1,000"] = "You cannot kick this player!";
    const result = text(await press("run"));
    expect(result).toContain("Kicked 1 of 2");
    expect(result).toContain("**Alice**: Hypixel said: You cannot kick this player!");

    expect(text(await press("run"))).toContain("already used");
    expect(sent).toHaveLength(2);
    expect(logStaffAction).toHaveBeenCalledTimes(1);
  });
});

describe("maintenance commands", () => {
  const purge = async (amount, size) => {
    const fake = interaction("command", { name: "purge", options: { amount } });
    fake.channel = { bulkDelete: jest.fn(async () => ({ size })) };
    await execute(fake);
    expect(fake.channel.bulkDelete).toHaveBeenCalledWith(amount, true);
    return text(fake);
  };

  it("/purge says how many messages it deleted", async () => {
    expect(await purge(5, 5)).toBe("Deleted 5 messages.");
    expect(await purge(5, 1)).toBe("Deleted 1 message. Messages older than 14 days can't be purged.");
  });

  it("/check-api-key is for staff only", async () => {
    expect(text(await run("command", { name: "check-api-key", roles: [] }))).toContain("don't have permission");
  });
});

it("every command has a unique name Discord accepts", () => {
  // Some commands load fonts relative to the bot's folder.
  process.chdir(path.join(__dirname, ".."));
  const directory = path.join(__dirname, "..", "src", "discord", "commands");
  const names = fs
    .readdirSync(directory)
    .filter((file) => file.endsWith(".js") && file !== "updateCommand.js" && file !== "requirementsCommand.js")
    .filter((file) => !/debugCommand|messagesCommand/.test(file))
    .map((file) => require(path.join(directory, file)))
    .map((file) => file.data?.name ?? file.name);

  expect(new Set(names).size).toBe(names.length);
  for (const name of names) expect(name).toMatch(/^[a-z0-9_-]{1,32}$/);
});
