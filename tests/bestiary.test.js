jest.mock("../API/constants/bestiary.js", () => ({
  getBestiaryConstants: jest
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({
      brackets: { 1: [20, 40, 60, 100, 200] },
      bracketSets: { CRITTERS: { 1: [1, 5, 10, 20, 35, 50, 65, 85, 105, 125] } },
      islands: {
        hub: { name: "Hub", mobs: [{ name: "Zombie", cap: 100, mobs: ["zombie"], bracket: 1 }] },
        foraging: { name: "Galatea", mobs: [{ name: "Azure", cap: 125, mobs: ["azure"], bracket: 1, bracketType: "CRITTERS" }] }
      }
    })
}));
jest.useFakeTimers();
jest.spyOn(console, "error").mockImplementation(() => {});

const { getBestiary } = require("../API/stats/bestiary.js");

describe("bestiary", () => {
  it("gives nothing until the mobs could be loaded, and tries again", async () => {
    await jest.advanceTimersByTimeAsync(0);
    expect(getBestiary({ bestiary: { kills: {} } })).toBeNull();
    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(getBestiary({ bestiary: { kills: {} } }).familyTiers).toBe(0);
  });

  it("uses the critters' own tiers, so more kills never mean fewer tiers", async () => {
    const count = (azure) => getBestiary({ bestiary: { kills: { zombie: 45, azure } } }).familyTiers;
    expect([0, 1, 100, 105, 124, 125, 5000].map(count)).toEqual([2, 3, 10, 11, 11, 12, 12]);
    expect(getBestiary({ bestiary: { kills: {} } }).maxFamilyTiers).toBe(14);
  });
});
