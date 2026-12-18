const { describe, it, expect } = require("@jest/globals");
const { Embed } = require("discord.js");
const { getEventUsername } = require("../src/discord/commands/importFormerMembersCommand.js");

describe("reading guild events from the logging channel", () => {
  it("reads the player from the bot's join, leave and kick embeds", () => {
    for (const title of ["Member Joined", "Member Left", "Member Kicked"]) {
      const embed = new Embed({ author: { name: title, icon_url: "https://www.mc-heads.net/avatar/Slic_e" }, description: "Slic_e left the guild" });
      expect(getEventUsername(embed)).toBe("Slic_e");
    }
  });

  it("skips Discord server joins and leaves from other bots", () => {
    const embed = new Embed({
      author: { name: "Member Left", icon_url: "https://cdn.discordapp.com/avatars/570969427126779915/abc.png" },
      description: "<@!570969427126779915> slic\\_e"
    });
    expect(getEventUsername(embed)).toBeNull();
  });

  it("skips unrelated embeds", () => {
    expect(getEventUsername(new Embed({ author: { name: "Member Promoted", icon_url: "https://www.mc-heads.net/avatar/Steve" } }))).toBeNull();
  });
});
