const { describe, it, expect, beforeEach } = require("@jest/globals");

jest.mock(
  "../config.json",
  () => {
    const config = JSON.parse(JSON.stringify(jest.requireActual("../config.example.json")));
    config.minecraft.guildRequirements = {
      requiredToHave: 2,
      requirements: { skyblockLevel: 220, skyblockSkillsAverageLevel: 30, skyblockNetworth: 5_000_000_000 }
    };
    return config;
  },
  { virtual: true }
);

let mockStats;
jest.mock("../src/contracts/API/mowojangAPI.js", () => ({ getUUID: async (name) => `uuid-${name}` }));
jest.mock("../src/contracts/getVariableStats.js", () => ({ getPlayerVariableStats: async () => mockStats }));

const { checkRequirements, generateEmbed, execute } = require("../src/discord/commands/requirementsCommand.js");

async function run() {
  const data = await checkRequirements("uuid-Alex");
  const embed = generateEmbed(data).toJSON();
  return { data, embed, fields: Object.fromEntries(embed.fields.map(({ name, value }) => [name, value])) };
}

beforeEach(() => {
  // The skill average is a string, as it comes from toFixed.
  mockStats = { username: "Alex", guildName: "Guild", skyblockLevel: 250, skyblockSkillsAverageLevel: "55.50", skyblockNetworth: 54745182085.432976 };
});

describe("/requirements", () => {
  it("shortens networth and drops the requirement's empty decimals", async () => {
    const { fields } = await run();
    expect(fields["Skyblock Networth"]).toBe(":white_check_mark: 54.74B/5B");
    expect(fields["Skyblock Level"]).toBe(":white_check_mark: 250/220");
  });

  it("handles a skill average that is a string", async () => {
    expect((await run()).fields["Skyblock Skills Average Level"]).toBe(":white_check_mark: 55.5/30");

    // Would pass if it was compared as text.
    mockStats.skyblockSkillsAverageLevel = "9.50";
    expect((await run()).fields["Skyblock Skills Average Level"]).toBe(":x: 9.5/30");
  });

  it.each([0, undefined])("shows a stat of %s as 0", async (level) => {
    mockStats.skyblockLevel = level;
    expect((await run()).fields["Skyblock Level"]).toBe(":x: 0/220");
  });

  it("counts failed requirements using the exact values", async () => {
    mockStats.skyblockNetworth = 250_000_000;
    let { data, embed, fields } = await run();
    expect(fields["Skyblock Networth"]).toBe(":x: 250.00M/5B");
    expect(data).toMatchObject({ passed: true, requirementsPassed: 2 });
    expect(embed.title).toBe("Alex **has** got the requirements to join Guild!");

    mockStats.skyblockLevel = 219;
    ({ data, embed, fields } = await run());
    expect(fields["Skyblock Level"]).toBe(":x: 219/220");
    expect(data).toMatchObject({ passed: false, requirementsPassed: 1 });
    expect(data.requirements).toContainEqual({ key: "skyblockNetworth", required: 5_000_000_000, has: 250_000_000, passed: false });
    expect(embed.title).toBe("Alex **hasn't** got the requirements to join Guild!");
  });

  it("doesn't round a near miss up to the requirement", async () => {
    mockStats.skyblockNetworth = 4_999_999_999;
    expect((await run()).fields["Skyblock Networth"]).toBe(":x: 4.99B/5B");
  });

  it("replies with the embed", async () => {
    const replies = [];
    await execute({ options: { getString: () => "Alex" }, followUp: async (reply) => void replies.push(reply) });
    expect(replies).toHaveLength(1);
    expect(replies[0].embeds[0].toJSON().fields).toHaveLength(3);
  });
});
