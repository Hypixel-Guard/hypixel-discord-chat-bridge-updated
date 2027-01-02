const { describe, it, expect, beforeEach } = require("@jest/globals");
const path = require("path");
const fs = require("fs");

jest.mock("../config.json", () => require("../config.example.json"), { virtual: true });
jest.mock("skyhelper-networth", () => ({}));
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async (name) => name, getUsername: async () => "Alex" }));
jest.mock("axios", () => ({ get: jest.fn() }));

const { getLatestProfile } = require("../API/functions/getLatestProfile.js");
const minecraftCommand = require("../src/contracts/minecraftCommand.js");
const { get } = require("axios");

const ALEX = "a".repeat(32);
const COMMANDS = path.join(__dirname, "..", "src", "minecraft", "commands");

describe("reading the profile from a message", () => {
  const read = (message) => new minecraftCommand({}).getProfileArgs(message);

  it.each([
    ["!skills", [], null],
    ["!skills Alex", ["Alex"], null],
    ["!skills mango", [], "Mango"],
    ["!skills Alex  MANGO", ["Alex"], "Mango"],
    ["!skills Mango Apple", ["Mango"], "Apple"],
    ["!slayer Alex pear blaze", ["Alex", "blaze"], "Pear"],
    ["!pb Alex m7 s+ Pear", ["Alex", "m7", "s+"], "Pear"],
    ["!skills MangoKing", ["MangoKing"], null]
  ])("%s", (message, args, profileName) => {
    expect(read(message)).toEqual({ args, profileName });
  });
});

describe("looking up a profile by name", () => {
  const profile = (name, selected, members = { [ALEX]: {} }) => ({ profile_id: name, cute_name: name, selected, members });

  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: { success: true, profiles: [profile("Apple", true), profile("Mango", false), profile("Kiwi", false, {})] } });
  });

  it("uses the named profile and says so, without asking Hypixel twice", async () => {
    const selected = await getLatestProfile(ALEX);
    const named = await getLatestProfile(ALEX, { profileName: "mango" });

    expect(selected).toMatchObject({ username: "Alex", profileData: { cute_name: "Apple" } });
    expect(named).toMatchObject({ username: "Alex (Mango)", rawUsername: "Alex", profileData: { cute_name: "Mango" } });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("says which profiles there are when that one doesn't exist, or the player isn't on it", async () => {
    await expect(getLatestProfile(ALEX, { profileName: "Pear" })).rejects.toBe("Alex has no Pear profile. Theirs: Apple, Mango.");
    await expect(getLatestProfile(ALEX, { profileName: "Kiwi" })).rejects.toBe("Alex has no Kiwi profile. Theirs: Apple, Mango.");
  });
});

describe("commands that show SkyBlock stats", () => {
  const files = fs.readdirSync(COMMANDS).filter((file) => fs.readFileSync(path.join(COMMANDS, file), "utf8").includes("getLatestProfile("));

  it.each(files)("%s passes the player and the profile on", async (file) => {
    const lookup = jest.fn().mockRejectedValue("stop here");
    let Command;
    jest.isolateModules(() => {
      jest.doMock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: lookup }));
      Command = require(path.join(COMMANDS, file));
    });
    const command = new Command({});
    command.send = jest.fn();
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "log").mockImplementation(() => {});

    // !render needs a slot, and the floors are the command name itself.
    const name = file.startsWith("floor") ? "!m7" : `!${command.name}`;
    const slot = file.startsWith("renderItem") ? " 1" : "";
    await command.onCommand("Kevin", `${name} Alex${slot} mango`);

    expect(command.options.map((option) => option.name)).toContain("profile");
    expect(lookup).toHaveBeenCalledWith("Alex", expect.objectContaining({ profileName: "Mango" }));
  });
});

describe("!farmingweight", () => {
  it.each([
    ["!farmingweight Alex", /^Alex's Farming Weight: 10 .*\(Apple\)$/],
    ["!farmingweight Alex mango", /^Alex's Farming Weight: 20 .*\(Mango\)$/],
    ["!farmingweight Alex pear", /Alex has no Farming Weight data on Pear/]
  ])("%s", async (message, reply) => {
    get.mockReset();
    get.mockImplementation(async (url) => {
      if (url.includes("/account/")) return { data: { id: ALEX, name: "Alex" } };
      if (url.includes("/leaderboard/")) return { data: { rank: 5, maxEntries: 100 } };
      const profiles = [
        { profileId: "1", profileName: "Apple", totalWeight: 10 },
        { profileId: "2", profileName: "Mango", totalWeight: 20 }
      ];
      return { data: { selectedProfileId: "1", profiles } };
    });
    const command = new (require(path.join(COMMANDS, "farmingweightCommand.js")))({});
    command.send = jest.fn();
    await command.onCommand("Kevin", message);
    expect(command.send).toHaveBeenCalledWith(expect.stringMatching(reply));
  });
});
