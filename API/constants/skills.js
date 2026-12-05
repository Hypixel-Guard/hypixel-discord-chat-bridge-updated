const { cropTables, skillTables } = require("./leveling.js");

/**
 * Gets the xp table for the given type.
 * @param {string} [type='default'] The skill table type. Defaults to the "default" table for skills.
 * @returns {number[]} xp table
 */
function getXpTable(type = "default") {
  // @ts-ignore
  return cropTables[type] ?? skillTables[type] ?? skillTables.default;
}

/**
 * Gets the level and some other information from an xp amount.
 * @param {number} xp The experience points to calculate level information from.
 * @param {Object} [extra={}] Additional options for level calculation.
 * @param {string} [extra.type] The ID of the skill (used to determine xp table and default cap).
 * @param {number} [extra.cap] Override for the highest level the player can reach.
 * @returns {import("../stats/skills.types.js").Level} The level information.
 */
function getLevelByXp(xp, extra = {}) {
  const xpTable = getXpTable(extra.type);

  if (typeof xp !== "number" || isNaN(xp)) {
    xp = 0;
  }

  /** the level that this player is caped at */
  // @ts-ignore
  const levelCap = extra.cap ?? skillTables.defaultSkillCaps[extra.type] ?? Math.max(...Object.keys(xpTable).map(Number));

  /** the level ignoring the cap and using only the table */
  let uncappedLevel = 0;

  /** the amount of xp over the amount required for the level (used for calculation progress to next level) */
  let xpCurrent = xp;

  /** like xpCurrent but ignores cap */
  let xpRemaining = xp;

  while (xpTable[uncappedLevel + 1] <= xpRemaining) {
    uncappedLevel++;
    xpRemaining -= xpTable[uncappedLevel];
    if (uncappedLevel <= levelCap) {
      xpCurrent = xpRemaining;
    }
  }

  /** Whether the skill has infinite leveling (dungeoneering and skyblock level) */
  // @ts-ignore
  const isInfiniteLevelable = skillTables.infiniteLeveling.includes(extra.type);

  /** adds support for infinite leveling (dungeoneering and skyblock level) */
  if (isInfiniteLevelable) {
    const maxExperience = Object.values(xpTable).at(-1);

    // @ts-ignore
    uncappedLevel += Math.floor(xpRemaining / maxExperience);
    // @ts-ignore
    xpRemaining %= maxExperience;
    xpCurrent = xpRemaining;
  }

  /** the maximum level that any player can achieve (used for gold progress bars) */
  // @ts-ignore
  const maxLevel = isInfiniteLevelable ? Math.max(uncappedLevel, levelCap) : skillTables.maxedSkillCaps[extra.type] ?? levelCap;

  /** the level as displayed by in game UI */
  const level = isInfiniteLevelable ? uncappedLevel : Math.min(levelCap, uncappedLevel);

  /** the amount amount of xp needed to reach the next level (used for calculation progress to next level) */
  const xpForNext = level < maxLevel ? Math.ceil(xpTable[level + 1] ?? Object.values(xpTable).at(-1)) : isInfiniteLevelable ? Object.values(xpTable).at(-1) : Infinity;

  /** the fraction of the way toward the next level */
  // @ts-ignore
  const progress = level >= maxLevel && !isInfiniteLevelable ? 0 : Math.max(0, Math.min(xpCurrent / xpForNext, 1));

  /** a floating point value representing the current level for example if you are half way to level 5 it would be 4.5 */
  const levelWithProgress = isInfiniteLevelable ? uncappedLevel + progress : Math.min(uncappedLevel + progress, levelCap);

  /** a floating point value representing the current level ignoring the in-game unlockable caps for example if you are half way to level 5 it would be 4.5 */
  const unlockableLevelWithProgress = extra.cap ? Math.min(uncappedLevel + progress, maxLevel) : levelWithProgress;

  /** the amount of xp needed to max out the skill */
  // @ts-ignore
  const maxExperience = getSkillExperience(extra.type, levelCap);

  return {
    xp,
    level,
    maxLevel,
    xpCurrent,
    // @ts-ignore
    xpForNext,
    progress,
    levelCap,
    uncappedLevel,
    levelWithProgress,
    unlockableLevelWithProgress,
    maxExperience
  };
}

/**
 * Calculates the average skill level for a player's profile data.
 * @param {import("../../types/profiles.js").Member} profileData
 * @param {import("../../types/player.js").Player | null} hypixelPlayer
 * @param {{
 *  decimals?: number;
 *  progress?: boolean;
 *  cosmetic?: boolean;
 * }} [options={}]
 * @returns {string} The average skill level.
 */
function getSkillAverage(profileData, hypixelPlayer, options = { decimals: 2, progress: false, cosmetic: false }) {
  const skillLevelCaps = getSkillLevelCaps(profileData, hypixelPlayer);

  let totalLevel = 0;
  for (const skillId of skillTables.skills) {
    if (!options.cosmetic && skillTables.cosmeticSkills.includes(skillId)) {
      continue;
    }

    // @ts-ignore
    const skill = getLevelByXp(profileData.player_data?.experience?.[`SKILL_${skillId.toUpperCase()}`], {
      type: skillId,
      // @ts-ignore
      cap: skillLevelCaps[skillId]
    });

    const skillLevel = options.progress ? skill.levelWithProgress : skill.level;
    // @ts-ignore
    totalLevel += Math.min(skillLevel, skillTables.maxLevels[skillId] ?? skillLevel);
  }

  const average = totalLevel / skillTables.skills.filter((skill) => !(!options.cosmetic && skillTables.cosmeticSkills.includes(skill))).length;

  return average.toFixed(options.decimals);
}

/**
 * Calculates the skill level caps for different skills based on the profile data and Hypixel player data.
 * @param {import("../../types/profiles.js").Member} profileData
 * @param {import("../../types/player.js").Player | null} hypixelPlayer
 * @returns {{
 *  farming: number;
 *  taming: number;
 *  runecrafting: number;
 * }} An object containing the skill level caps for farming, taming, and runecrafting.
 */
function getSkillLevelCaps(profileData, hypixelPlayer) {
  return {
    farming: 50 + (profileData.jacobs_contest?.perks?.farming_level_cap || 0),
    taming: 50 + (profileData.pets_data?.pet_care?.pet_types_sacrificed?.length || 0),
    runecrafting: 25 // hypixelPlayer?.newPackageRank ? 25 : 3
  };
}

/**
 * Calculates the total experience required to reach a certain level in a skill.
 * @param {string} skill The ID of the skill used to determine the xp table.
 * @param {number} level The target level.
 * @returns {number} The total experience required.
 */
function getSkillExperience(skill, level) {
  const skillTable = getXpTable(skill);

  // @ts-ignore
  return Object.entries(skillTable).reduce((acc, [key, value]) => (key <= level ? acc + value : acc), 0);
}

/**
 * Calculates the "overflow" level for a skill, ignoring every in-game level cap (the fixed 50/55 caps,
 * farming's Jacob's perks and taming's sacrificed pets). Below 60 this simply walks the base xp table
 * uncapped. Past 60 the xp cost per level isn't fixed: every 10 levels the per-level delta doubles, but the
 * single level that crosses into a new decade (61, 71, 81, ...) still costs prevLevel + the delta of the
 * decade that just ended, with the doubled delta only applying from the following level onward.
 * @param {number} xp Total skill xp.
 * @returns {{ overflowLevel: number, level: number, levelWithProgress: number, xpCurrent: number, xpForNext: number, progress: number }}
 */
function getOverflowLevel(xp) {
  const xpTable = getXpTable("default");
  const baseXp = getSkillExperience("default", 60);

  if (typeof xp !== "number" || isNaN(xp)) {
    xp = 0;
  }

  if (xp < baseXp) {
    let level = 0;
    let xpCurrent = xp;

    while (xpTable[level + 1] <= xpCurrent) {
      level++;
      xpCurrent -= xpTable[level];
    }

    const xpForNext = xpTable[level + 1];

    return { overflowLevel: 0, level, levelWithProgress: level + xpCurrent / xpForNext, xpCurrent, xpForNext, progress: xpCurrent / xpForNext };
  }

  let level = 60;
  let cumulative = baseXp;
  let cost = xpTable[60];

  while (true) {
    const n = level + 1 - 60;
    const segment = Math.ceil(n / 10);
    const isDecadeCrossing = (n - 1) % 10 === 0 && segment > 1;
    const usedDelta = 600000 * 2 ** (isDecadeCrossing ? segment - 2 : segment - 1);

    const nextCost = cost + usedDelta;
    const nextCumulative = cumulative + nextCost;

    if (nextCumulative > xp) {
      const xpCurrent = xp - cumulative;

      return {
        overflowLevel: level - 60,
        level,
        levelWithProgress: level + xpCurrent / nextCost,
        xpCurrent,
        xpForNext: nextCost,
        progress: xpCurrent / nextCost
      };
    }

    cumulative = nextCumulative;
    cost = nextCost;
    level++;
  }
}

/**
 * Average overflow level (with progress) of the non-cosmetic skills, the same number `!overflow` shows.
 * @param {import("../../types/profiles.js").Member} profileData
 * @returns {number}
 */
function getOverflowSkillAverage(profileData) {
  const skills = skillTables.skills.filter((skillId) => !skillTables.cosmeticSkills.includes(skillId));
  const total = skills.reduce(
    // @ts-ignore
    (sum, skillId) => sum + getOverflowLevel(profileData?.player_data?.experience?.[`SKILL_${skillId.toUpperCase()}`] ?? 0).levelWithProgress,
    0
  );

  return total / skills.length;
}

/**
 * Calculates the "overflow" crop milestone for a garden crop, ignoring the in-game 46 tier cap. Below the cap
 * this walks the crop's milestone table as normal. Past the cap every further tier costs the same as the
 * final tier of the table (e.g. wheat keeps requiring 800k crops per tier forever).
 * @param {number} xp Total crops collected (garden.resources_collected value).
 * @param {string} cropId The crop's resource id (used to pick the milestone table).
 * @returns {{ overflowLevel: number, level: number, levelWithProgress: number, xpCurrent: number, xpForNext: number, progress: number }}
 */
function getCropOverflowLevel(xp, cropId) {
  const xpTable = getXpTable(cropId);
  const maxLevel = Math.max(...Object.keys(xpTable).map(Number));
  const lastCost = xpTable[maxLevel];

  if (typeof xp !== "number" || isNaN(xp)) {
    xp = 0;
  }

  let level = 0;
  let xpCurrent = xp;

  while (level < maxLevel && xpTable[level + 1] <= xpCurrent) {
    level++;
    xpCurrent -= xpTable[level];
  }

  if (level >= maxLevel) {
    const extraLevels = Math.floor(xpCurrent / lastCost);
    level += extraLevels;
    xpCurrent -= extraLevels * lastCost;
  }

  const xpForNext = xpTable[level + 1] ?? lastCost;
  const progress = xpCurrent / xpForNext;

  return {
    overflowLevel: Math.max(0, level - maxLevel),
    level,
    levelWithProgress: level + progress,
    xpCurrent,
    xpForNext,
    progress
  };
}

/**
 * Calculates the total social skill experience for a given profile.
 * @param {import("../../types/profiles.js").Profile} profile The profile object containing skill data.
 * @returns {number} The total social skill experience.
 */
function getSocialSkillExperience(profile) {
  return Object.keys(profile.members).reduce((acc, member) => {
    return acc + (profile.members[member]?.player_data?.experience?.SKILL_SOCIAL || 0);
  }, 0);
}

module.exports = {
  getSkillAverage,
  getLevelByXp,
  getXpTable,
  getSkillLevelCaps,
  getSkillExperience,
  getSocialSkillExperience,
  getOverflowLevel,
  getOverflowSkillAverage,
  getCropOverflowLevel
};
