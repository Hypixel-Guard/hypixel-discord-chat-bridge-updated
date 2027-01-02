const { describe, it, expect, beforeEach, afterEach } = require("@jest/globals");
const { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("fs");
const { tmpdir } = require("os");
const path = require("path");

jest.mock("../src/Logger.js", () => ({ configUpdateMessage() {} }));

const ROOT = path.join(__dirname, "..");

describe("config update on startup", () => {
  let folder;

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "bridge-config-"));
    cpSync(path.join(ROOT, "config.example.json"), path.join(folder, "config.example.json"));
    process.chdir(folder);
  });

  afterEach(() => {
    process.chdir(ROOT);
    rmSync(folder, { recursive: true });
  });

  function start(change) {
    const config = JSON.parse(readFileSync("config.example.json", "utf8"));
    change(config);
    writeFileSync("config.json", JSON.stringify(config));
    jest.isolateModules(() => require("../src/Configuration.js"));
    return JSON.parse(readFileSync("config.json", "utf8"));
  }

  it("leaves lists and auto rank rules as they were set", () => {
    const rule = { name: "Member to Elite", action: "promote", fromRank: "Member", requirements: { skyblockLevel: 300 } };
    const config = start((config) => {
      config.discord.commands.users = [];
      config.discord.commands.blacklistRoles = [];
      config.discord.other.filterWords = ["one"];
      config.minecraft.guildAutoRank.rules = [rule];
      config.minecraft.skyblockEventsNotifications.customTime = { 5: ["DARK_AUCTION"] };
    });

    expect(config.discord.commands.users).toEqual([]);
    expect(config.discord.commands.blacklistRoles).toEqual([]);
    expect(config.discord.other.filterWords).toEqual(["one"]);
    expect(config.minecraft.guildAutoRank.rules).toEqual([rule]);
    expect(config.minecraft.skyblockEventsNotifications.customTime).toEqual({ 5: ["DARK_AUCTION"] });
  });

  it("still adds settings that are missing", () => {
    const config = start((config) => {
      delete config.discord.commands.users;
      delete config.imagePreview;
      delete config.minecraft.gexpTracking.weeklyReport.hourUtc;
    });
    const example = JSON.parse(readFileSync("config.example.json", "utf8"));

    expect(config.discord.commands.users).toEqual(example.discord.commands.users);
    expect(config.imagePreview).toEqual(example.imagePreview);
    expect(config.minecraft.gexpTracking.weeklyReport.hourUtc).toBe(0);
  });
});
