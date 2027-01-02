const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const path = require("path");
const fs = require("fs");
const os = require("os");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(require("../config.example.json")));
    config.website.staffFile = "staff.json";
    return config;
  },
  { virtual: true }
);
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({
  getUUID: async (name) => {
    if (name === "Nobody") throw "Invalid username.";
    return name.toLowerCase();
  }
}));

const config = require("../config.json");
const { checkGuildHistory, loadGuildHistory, parseRankChange, recordGuildEvent } = require("../src/contracts/guildHistory.js");

const HOUR = 3600000;
const ranks = [
  { name: "Member", priority: 1 },
  { name: "Elite", priority: 2 }
];

describe("guild history", () => {
  const root = process.cwd();
  let folder;
  let now;

  const check = (members, hours = 1) => {
    now += hours * HOUR;
    const list = Object.entries(members).map(([uuid, rank]) => ({ uuid, rank, joined: uuid === "cara" ? 777 : 5 }));
    checkGuildHistory({ members: list, ranks }, (uuid) => uuid[0].toUpperCase() + uuid.slice(1), now);
    return loadGuildHistory().events;
  };

  beforeEach(() => {
    now = Date.now();
    config.website.staffFile = "staff.json";
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "guild-history-"));
    process.chdir(folder);
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(root);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it("starts empty, and then finds what the bot missed", () => {
    expect(check({ alex: "Member", bea: "Elite", boss: "Elite" })).toEqual([]);
    const since = now;
    expect(check({ alex: "Member", bea: "Elite", boss: "Elite" })).toEqual([]);

    const events = check({ alex: "Elite", cara: "Member", boss: "Guild Master" });
    expect(events).toEqual([
      { type: "promote", uuid: "alex", username: "Alex", at: now, by: null, from: "Member", to: "Elite", approximate: true },
      { type: "join", uuid: "cara", username: "Cara", at: 777, by: null, approximate: false },
      { type: "promote", uuid: "boss", username: "Boss", at: now, by: null, from: "Elite", to: "Guild Master", approximate: true },
      { type: "leave", uuid: "bea", username: "Bea", at: now, by: null, approximate: true }
    ]);
    expect(loadGuildHistory().since).toBe(since);
    expect(check({ alex: "Member", cara: "Member", boss: "Guild Master" }).at(-1)).toMatchObject({ type: "demote", from: "Elite", to: "Member" });
  });

  it("doesn't record what it saw in chat a second time, even while Hypixel's API is behind", async () => {
    check({ alex: "Member", bea: "Member", gone: "Member" }, 0);
    await recordGuildEvent({ type: "join", username: "Cara", by: "@staff" });
    await recordGuildEvent({ type: "promote", username: "Alex", ...parseRankChange("[VIP] Alex was promoted from Member to Elite") });
    await recordGuildEvent({ type: "kick", username: "Gone", by: "Boss" });

    // The API still has the old list, then catches up.
    expect(check({ alex: "Member", bea: "Member", gone: "Member" }, 0)).toHaveLength(3);
    expect(check({ alex: "Elite", bea: "Member", cara: "Member" }, 0)).toHaveLength(3);
    const events = check({ alex: "Elite", bea: "Member", cara: "Member" }, 2);
    expect(events).toMatchObject([
      { type: "join", uuid: "cara", by: "@staff" },
      { type: "promote", uuid: "alex", from: "Member", to: "Elite" },
      { type: "kick", uuid: "gone", by: "Boss" }
    ]);
    // And later changes still count.
    expect(check({ alex: "Elite", bea: "Member" })).toHaveLength(4);
  });

  it("leaves someone it can't look up to the next check, and records nothing when the staff pages are off", async () => {
    await recordGuildEvent({ type: "leave", username: "Nobody" });
    config.website.staffFile = "";
    await recordGuildEvent({ type: "leave", username: "Alex" });
    expect(loadGuildHistory().events).toEqual([]);
  });

  it("reads ranks with spaces", () => {
    expect(parseRankChange("[MVP+] Bob was demoted from Guild Helper to New Member")).toEqual({ from: "Guild Helper", to: "New Member" });
  });
});
