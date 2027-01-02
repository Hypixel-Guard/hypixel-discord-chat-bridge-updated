const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.verification.inactivity = { enabled: true, channel: "1", maxInactivityTime: 30 };
    return config;
  },
  { virtual: true }
);
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUsername: async () => "Alex" }));

const config = require("../config.json");
const { startWebsiteRequests } = require("../src/minecraft/other/websiteRequests.js");

describe("requests from the website", () => {
  const root = process.cwd();
  let folder, socket, server, send, onChange;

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
    send = jest.fn();
    onChange = jest.fn();
    global.client = { channels: { cache: new Map([["1", { send }]]) } };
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
});
