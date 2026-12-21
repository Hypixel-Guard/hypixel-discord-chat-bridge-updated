/**
 * Calculates Coleweight from profile data, so the bot doesn't need to call ninjune.dev for it.
 * Each value is how much of that stat equals one unit of Coleweight
 * (formula by Implodent and Rvval, made by Ninjune).
 */
const EXPERIENCE = { SKILL_MINING: 2_400_000 };

const POWDER = { mithril: 700_000, gemstone: 700_000, glacite: 700_000 };

// Keys are Hypixel's collection ids.
const COLLECTIONS = {
  MITHRIL_ORE: 350_000,
  GEMSTONE_COLLECTION: 1_450_000,
  GOLD_INGOT: 1_450_000,
  NETHERRACK: 1_500_000,
  DIAMOND: 500_000,
  ICE: 1_000_000,
  REDSTONE: 1_000_000,
  "INK_SACK:4": 1_000_000, // Lapis
  SULPHUR_ORE: 9_999_999_999,
  COAL: 850_000,
  EMERALD: 600_000,
  ENDER_STONE: 2_000_000,
  GLOWSTONE_DUST: 400_000,
  GRAVEL: 425_000,
  IRON_INGOT: 500_000,
  MYCEL: 600_000,
  QUARTZ: 600_000,
  OBSIDIAN: 400_000,
  "SAND:1": 600_000, // Red Sand
  SAND: 800_000,
  COBBLESTONE: 2_000_000,
  HARD_STONE: 2_000_000,
  METAL_HEART: 40, // Living Metal Heart
  GLACITE: 80_000,
  TUNGSTEN: 67_000,
  UMBER: 65_000,
  TIMITE: 350
};

// Bestiary kill keys look like "scatha_10" and "worm_5".
const KILLS = { scatha_: 8, worm_: 12 };
const NUCLEUS_RUNS = 4;

/**
 * Counts completed Crystal Nucleus runs: a run places all five crystals, so the least placed one is the count.
 * @param {any} profile
 */
function getNucleusRuns(profile) {
  const crystals = profile?.mining_core?.crystals;
  return Math.min(...["jade", "amber", "amethyst", "sapphire", "topaz"].map((gem) => crystals?.[`${gem}_crystal`]?.total_placed ?? 0));
}

/**
 * @param {any} profile A profile member (profile.members[uuid])
 * @returns {{ total: number, experience: number, powder: number, collection: number, miscellaneous: number }}
 */
function getColeweight(profile) {
  const experience = Object.entries(EXPERIENCE).reduce((sum, [key, per]) => sum + (profile?.player_data?.experience?.[key] ?? 0) / per, 0);

  // Matches ninjune.dev: unspent powder (`powder_<type>_total`) plus powder spent on the current tree.
  const miningCore = profile?.mining_core ?? {};
  const powder = Object.entries(POWDER).reduce(
    (sum, [type, per]) => sum + ((miningCore[`powder_${type}_total`] ?? miningCore[`powder_${type}`] ?? 0) + (miningCore[`powder_spent_${type}`] ?? 0)) / per,
    0
  );

  const collection = Object.entries(COLLECTIONS).reduce((sum, [id, per]) => sum + (profile?.collection?.[id] ?? 0) / per, 0);

  const kills = profile?.bestiary?.kills ?? {};
  const killWeight = Object.entries(KILLS).reduce(
    (sum, [prefix, per]) =>
      sum +
      Object.entries(kills)
        .filter(([key]) => key.startsWith(prefix))
        .reduce((total, [, count]) => total + (Number(count) || 0), 0) /
        per,
    0
  );
  const miscellaneous = killWeight + getNucleusRuns(profile) / NUCLEUS_RUNS;

  return { total: experience + powder + collection + miscellaneous, experience, powder, collection, miscellaneous };
}

module.exports = { getColeweight };
