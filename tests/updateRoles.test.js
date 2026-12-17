const { describe, it, expect, beforeEach } = require("@jest/globals");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(jest.requireActual("../config.example.json")));
    const rankRole = (roleId, value) => ({ roleId, enabled: true, requirements: [{ type: "guildRank", value }] });
    config.verification.nickname.enabled = false;
    config.verification.roles = {
      verified: { enabled: true, roleId: "verified" },
      unverified: { enabled: true, roleId: "unverified" },
      guildMember: { enabled: true, roleId: "member" },
      guest: { enabled: true, roleId: "guest" },
      custom: [rankRole("sergeant", "Sergeant"), rankRole("lieutenant", "Lieutenant")]
    };
    return config;
  },
  { virtual: true }
);
jest.mock("../src/contracts/API/HypixelRebornAPI.js", () => ({ getPlayer: async () => ({}) }));
jest.mock("../API/functions/getLatestProfile.js", () => ({ getLatestProfile: async () => ({ profile: null, profileData: null }) }));
jest.mock("../src/contracts/getVariableStats.js", () => ({ getPlayerVariableStats: async () => ({}) }));

const { updateRoles } = require("../src/discord/commands/updateCommand.js");

describe("updateRoles", () => {
  let held;

  beforeEach(() => {
    held = new Set();
    const member = {
      user: { id: "discord" },
      roles: { cache: held, add: async (id) => held.add(id), remove: async (id) => held.delete(id) }
    };
    global.guild = { ownerId: "owner", members: { fetch: async () => member } };
  });

  const sync = async (start, rank) => {
    start.forEach((role) => held.add(role));
    await updateRoles({ discordId: "discord", uuid: "uuid", hypixelGuild: { members: rank ? [{ uuid: "uuid", rank }] : [] } });
    return [...held].sort();
  };

  it("gives a guild member their rank role and removes guest", async () => {
    expect(await sync(["guest", "unverified"], "Sergeant")).toEqual(["member", "sergeant", "verified"]);
  });

  it("swaps the rank role after a promotion", async () => {
    expect(await sync(["member", "sergeant", "verified"], "Lieutenant")).toEqual(["lieutenant", "member", "verified"]);
  });

  it("turns someone who left the guild into a guest", async () => {
    expect(await sync(["member", "lieutenant", "verified"], null)).toEqual(["guest", "verified"]);
  });

  it("removes guest when the account is unlinked", async () => {
    held.add("guest").add("verified");
    await updateRoles({ discordId: "discord", uuid: null });
    expect([...held]).toEqual(["unverified"]);
  });
});
