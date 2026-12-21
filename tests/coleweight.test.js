const { describe, it, expect } = require("@jest/globals");
const { getColeweight } = require("../API/stats/coleweight.js");

describe("coleweight", () => {
  it("adds up experience, powder, collections and miscellaneous", () => {
    const crystals = Object.fromEntries(["jade", "amber", "amethyst", "sapphire", "topaz"].map((gem) => [`${gem}_crystal`, { total_placed: 8 }]));
    crystals.topaz_crystal.total_placed = 4; // the least placed crystal is the run count

    const result = getColeweight({
      player_data: { experience: { SKILL_MINING: 24_000_000 } },
      mining_core: { powder_mithril_total: 500_000, powder_spent_mithril: 200_000, powder_gemstone: 1_400_000, crystals },
      collection: { MITHRIL_ORE: 700_000, "INK_SACK:4": 1_000_000 },
      bestiary: { kills: { scatha_10: 16, worm_5: 24, flaming_worm_50: 999 } }
    });

    expect(result.experience).toBe(10);
    expect(result.powder).toBe(3); // 1 mithril (unspent + spent) + 2 gemstone (old field fallback)
    expect(result.collection).toBe(3);
    expect(result.miscellaneous).toBe(5); // 2 scatha + 2 worm + 1 nucleus
    expect(result.total).toBe(21);
  });

  it("is 0 for an empty profile", () => {
    expect(getColeweight({}).total).toBe(0);
  });
});
