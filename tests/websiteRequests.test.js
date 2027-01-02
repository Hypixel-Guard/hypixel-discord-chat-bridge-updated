const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.discord.channels.loggingChannel = "log";
    config.verification.inactivity = { enabled: true, channel: "1", maxInactivityTime: 30 };
    return config;
  },
  { virtual: true }
);
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({
  getUsername: async (uuid) => ({ alt: "Alex", griefer: "Griefer" })[uuid] ?? "Alex",
  getUUID: async (name) => ({ alex: "alt", griefer: "griefer" })[name.toLowerCase()] ?? Promise.reject("Invalid username.")
}));

const config = require("../config.json");
const { startWebsiteRequests } = require("../src/minecraft/other/websiteRequests.js");

describe("requests from the website", () => {
  const root = process.cwd();
  let folder, socket, server, send, log, onChange, roles;

  const post = (data, url = "/inactivity") =>
    new Promise((resolve, reject) => {
      const request = http.request({ socketPath: socket, path: url, method: "POST" }, (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode, ...JSON.parse(body) }));
      });
      request.on("error", reject);
      request.end(typeof data === "string" ? data : JSON.stringify(data));
    });
  const saved = () => (fs.existsSync("data/inactivity.json") ? JSON.parse(fs.readFileSync("data/inactivity.json", "utf8")) : {});

  beforeEach(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "website-requests-"));
    process.chdir(folder);
    fs.mkdirSync("data");
    fs.writeFileSync("data/linked.json", JSON.stringify({ main: "200", alt: "200", other: "300" }));
    config.verification.inactivity.enabled = true;
    send = jest.fn().mockResolvedValue({});
    log = jest.fn();
    onChange = jest.fn();
    roles = { 100: [config.discord.commands.commandRole], 200: [] };
    const fetch = async ({ user }) => (roles[user] ? { roles: { cache: new Map(roles[user].map((id) => [id, {}])) } } : Promise.reject(new Error("Unknown Member")));
    global.client = {
      channels: {
        cache: new Map([
          ["1", { send }],
          ["log", { send: log }]
        ])
      },
      guilds: { cache: new Map([[config.discord.bot.serverID, { members: { fetch } }]]) }
    };
    socket = path.join(folder, "bot.sock");
    // Left behind by a bot that was stopped.
    fs.writeFileSync(socket, "");
    server = startWebsiteRequests(socket, onChange);
    await new Promise((resolve) => server.once("listening", resolve));
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    process.chdir(root);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("adds a notice to the chosen account and tells staff", async () => {
    expect(fs.statSync(socket).mode & 0o777).toBe(0o660);
    const reply = await post({ discordId: "200", uuid: "alt", days: 3, reason: " exams " });

    expect(reply).toEqual({ status: 200, reason: "exams", expire: expect.any(Number) });
    expect(Math.abs(reply.expire - Date.now() / 1000 - 3 * 86400)).toBeLessThan(5);
    expect(saved()).toEqual({ alt: { id: "200", reason: "exams", expire: reply.expire } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);

    expect(await post({ discordId: "200", uuid: "alt", days: 3, reason: "" })).toEqual({ status: 400, error: "You already have an active inactivity notice." });
  });

  it.each([
    ["someone else's account", { discordId: "200", uuid: "other", days: 1, reason: "" }, /not linked/],
    ["an unlinked user", { discordId: "999", days: 1, reason: "" }, /not linked/],
    ["too many days", { discordId: "200", days: 31, reason: "" }, /30 day/],
    ["no days", { discordId: "200", days: 0, reason: "" }, /whole number/],
    ["half a day", { discordId: "200", days: 1.5, reason: "" }, /whole number/],
    ["a long reason", { discordId: "200", days: 1, reason: "x".repeat(201) }, /under 200/],
    ["no reason field", { discordId: "200", days: 1 }, /under 200/],
    ["something huge", "x".repeat(5000), /too long/],
    ["something that isn't JSON", "hello", /couldn't be read/]
  ])("refuses %s", async (_, data, error) => {
    const reply = await post(data);
    expect(reply).toEqual({ status: 400, error: expect.stringMatching(error) });
    expect(saved()).toEqual({});
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses when notices are turned off, and anything it doesn't know", async () => {
    expect((await post({}, "/other")).status).toBe(404);
    config.verification.inactivity.enabled = false;
    expect((await post({ discordId: "200", days: 1, reason: "" })).error).toMatch(/turned off/);
  });

  it("lets someone end their own notice early, and tells staff", async () => {
    const end = (data) => post({ discordId: "200", uuid: "alt", ...data }, "/inactivity/end");
    expect((await end()).error).toMatch(/don't have an active/);

    await post({ discordId: "200", uuid: "alt", days: 3, reason: "exams" }, "/inactivity");
    expect((await end({ discordId: "100" })).error).toMatch(/not linked/);
    expect((await end({ uuid: undefined })).error).toMatch(/not linked/);
    expect(saved().alt).toBeDefined();

    send.mockClear();
    send.mockRejectedValueOnce(new Error("no permission"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await end()).toEqual({ status: 200, done: true });
    expect(saved()).toEqual({});
    expect(send.mock.calls[0][0].embeds[0].data.description).toBe("<@200> (Alex) ended their inactivity notice early.");
  });

  it("stops someone who keeps adding and ending notices", async () => {
    // The limit is kept per person, and the other tests use 200.
    fs.writeFileSync("data/linked.json", JSON.stringify({ alt: "555" }));
    const who = { discordId: "555", uuid: "alt" };
    const statuses = [];
    for (let time = 0; time < 4; time++) {
      statuses.push((await post({ ...who, days: 1, reason: "" }, "/inactivity")).status);
      statuses.push((await post(who, "/inactivity/end")).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 400, 400]);
  });

  it("handles the competition for whoever is linked, and the pool for staff", async () => {
    const act = (action, data) => post({ discordId: "200", uuid: "alt", ...data }, `/competition/${action}`);
    const state = () => JSON.parse(fs.readFileSync("data/competition.json", "utf8"));
    for (const who of [{ discordId: "100" }, { uuid: undefined }, { uuid: "toString" }]) expect((await act("join", who)).error).toMatch(/not linked/);

    // The name comes from the account, not from the request.
    expect((await act("join", { username: "Fake" })).status).toBe(200);
    expect(state().entrants).toEqual({ alt: { username: "Alex", discordId: "200" } });
    await act("pledge", { amount: "50m" });
    expect(log.mock.calls[0][0].embeds[0].data.description).toBe("<@200> ran `competition pledge (website) 50,000,000 coins`");

    const { id } = state().pledges[0];
    const staff = (action, discordId) => post({ discordId, id, holder: "AirVeil" }, `/staff/competition/${action}`);
    expect((await staff("received", "200")).error).toMatch(/permission/);
    expect(state().pledges[0].received).toBeNull();
    expect((await staff("received", "100")).status).toBe(200);
    expect(state().pledges[0].received).toMatchObject({ holder: "AirVeil", by: "100" });
    expect((await act("pick", { stat: "slayer" })).error).toMatch(/your turn/);
    fs.writeFileSync(
      "data/competition.json",
      JSON.stringify({ ...state(), offer: { discordId: "200", uuid: "alt", username: "Alex", options: ["slayer"], choice: null } })
    );
    expect((await act("pick", { stat: "slayer" })).status).toBe(200);
    expect(state().offer.choice).toBe("slayer");
    expect((await act("unpledge", { id })).error).toMatch(/ask staff/);
    expect((await staff("remove", "100")).status).toBe(200);
    expect((await act("leave")).status).toBe(200);
    expect(state()).toMatchObject({ entrants: {}, pledges: [] });
  });

  describe("from staff", () => {
    const staff = (action, data) => post({ discordId: "100", ...data }, `/staff/${action}`);
    const logged = () => log.mock.calls.map(([{ embeds }]) => embeds[0].data.description);
    const blacklist = () => JSON.parse(fs.readFileSync("data/blacklist.json", "utf8"));

    it("adds and ends inactivity notices, and writes who did it in the staff log", async () => {
      expect(await staff("inactivity/add", { username: "alex", days: null, reason: "moving" })).toEqual({ status: 200, done: true });
      expect(saved()).toEqual({ alt: { id: "200", reason: "moving", expire: null, addedBy: "100" } });
      expect(await staff("inactivity/remove", { username: "Alex" })).toEqual({ status: 200, done: true });
      expect(saved()).toEqual({});
      expect((await staff("inactivity/remove", { username: "Alex" })).error).toMatch(/isn't on an inactivity notice/);

      expect(logged()).toEqual([
        "<@100> ran `inactivity add (website) Alex, no end date, reason: moving`",
        "<@100> ran `inactivity remove (website) Alex`",
        expect.stringContaining("Refused")
      ]);
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it("adds to, changes and takes off the blacklist", async () => {
      await staff("blacklist/add", { username: "Griefer", reason: "griefing" });
      expect(blacklist()).toEqual([expect.objectContaining({ uuid: "griefer", username: "Griefer", discordId: null, reason: "griefing", addedBy: "100" })]);
      expect((await staff("blacklist/add", { username: "Griefer", reason: "again" })).error).toMatch(/already/);

      const { id } = blacklist()[0];
      await staff("blacklist/reason", { id, reason: "worse" });
      expect(blacklist()[0].reason).toBe("worse");
      await staff("blacklist/remove", { id });
      expect(blacklist()).toEqual([]);
      expect((await staff("blacklist/remove", { id })).error).toMatch(/anymore/);
    });

    it.each([
      ["a member without the role", { discordId: "200" }],
      ["someone who left the server", { discordId: "300" }],
      ["a made-up id", { discordId: { $ne: 1 } }]
    ])("does nothing for %s", async (_, who) => {
      const reply = await staff("blacklist/add", { username: "Griefer", reason: "x", ...who });
      expect(reply).toEqual({ status: 400, error: "You don't have permission to do that." });
      expect(fs.existsSync("data/blacklist.json")).toBe(false);
      expect(log).not.toHaveBeenCalled();
    });

    it("notices at once when the role is gone", async () => {
      await staff("blacklist/add", { username: "Griefer", reason: "x" });
      roles[100] = [];
      expect((await staff("blacklist/remove", { id: blacklist()[0].id })).error).toMatch(/permission/);
      expect(blacklist()).toHaveLength(1);
    });

    it.each([
      ["inactivity/add", { username: "Nobody", days: 1, reason: "" }, /Couldn't find/],
      ["inactivity/add", { username: "a b", days: 1, reason: "" }, /valid Minecraft username/],
      ["inactivity/add", { username: "Alex", reason: "" }, /whole number/],
      ["blacklist/add", { username: "Griefer", reason: " " }, /give a reason/],
      ["blacklist/reason", { id: "unknown", reason: "x" }, /anymore/]
    ])("refuses a bad %s", async (action, data, error) => {
      expect(await staff(action, data)).toEqual({ status: 400, error: expect.stringMatching(error) });
    });

    it("doesn't know other staff requests", async () => {
      expect((await staff("kick", {})).status).toBe(404);
      expect((await post({}, "/toString")).status).toBe(404);
    });
  });
});
