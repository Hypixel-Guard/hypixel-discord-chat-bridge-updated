const { formatNumber, titleCaseCamel } = require("./helperFunctions.js");
const config = require("../../config.json");

// Shared by the auto rank job, !reqs and !rankcheck, so what players are told always matches what auto rank does.

function isSkyblockApiError(error) {
  if (error instanceof Error) {
    return true;
  }

  const message = String(error ?? "");
  return /failed|throttle|rate limit|api key|try again/i.test(message);
}

function getRequiredToHave(rule) {
  return rule.requiredToHave ?? Object.keys(rule.requirements ?? {}).length;
}

function getFromRanks(rule) {
  if (Array.isArray(rule.fromRanks)) return rule.fromRanks;
  if (typeof rule.fromRank === "string") return [rule.fromRank];
  return [];
}

function passesRequirements(stats, rule) {
  const requirements = getRequirementResults(stats, rule);
  const passed = requirements.filter(({ passed }) => passed).length;

  return passed >= getRequiredToHave(rule);
}

function shouldApplyRule(stats, rule) {
  const action = String(rule.action ?? "promote").toLowerCase();
  if (action === "demote") {
    const requirements = getRequirementResults(stats, rule);
    const passed = requirements.filter(({ passed }) => passed).length;
    const missing = requirements.filter(({ missing }) => missing).length;

    return passed + missing < getRequiredToHave(rule);
  }

  return passesRequirements(stats, rule);
}

function getRequirementResults(stats, rule) {
  return Object.entries(rule.requirements ?? {}).map(([key, required]) => {
    const raw = stats?.[key];
    const missing = raw === null || raw === undefined || raw === "" || typeof raw === "boolean" || Number.isNaN(Number(raw));
    const has = missing ? NaN : Number(raw);
    const requiredNum = Number(required);

    return {
      key,
      required: requiredNum,
      has,
      missing,
      passed: !missing && Number.isFinite(requiredNum) && has >= requiredNum
    };
  });
}

function getPromotionRules() {
  const rules = config.minecraft.guildAutoRank?.rules ?? [];
  return rules.filter((rule) => String(rule.action ?? "promote").toLowerCase() === "promote");
}

/**
 * The rank a promote rule leads to. Promoting always moves a player up by one, so with the guild's ranks it's the
 * one above `fromRank`. Without them it's read from the rule's name, e.g. "Member to Trusted".
 * @param {object} rule
 * @param {{ name: string, priority: number }[]} [guildRanks]
 * @param {string} [fromRank]
 * @returns {string}
 */
function getTargetRank(rule, guildRanks = [], fromRank = getFromRanks(rule)[0]) {
  const names = [...guildRanks].sort((a, b) => a.priority - b.priority).map((rank) => rank.name);
  const next = names.includes(fromRank) ? names[names.indexOf(fromRank) + 1] : undefined;

  return next ?? rule.name?.match(/\bto\s+(.+)$/i)?.[1] ?? rule.name ?? "Unnamed rank";
}

/**
 * Every rank with requirements, lowest first. The lowest one is the rank people join with, which uses the
 * guild's entrance requirements; the others come from the auto rank rules.
 * @param {{ name: string, priority: number, default?: boolean }[]} [guildRanks]
 * @returns {{ rank: string, rule: object, entrance: boolean }[]}
 */
function getRankLadder(guildRanks = []) {
  const position = (rule) => guildRanks.find((rank) => rank.name === getFromRanks(rule)[0])?.priority ?? 0;
  const rules = getPromotionRules().sort((a, b) => position(a) - position(b));
  const ladder = rules.map((rule) => ({ rank: getTargetRank(rule, guildRanks), rule, entrance: false }));

  const entrance = config.minecraft.guildRequirements;
  if (Object.keys(entrance?.requirements ?? {}).length > 0) {
    const joinRank = (rules[0] && getFromRanks(rules[0])[0]) ?? guildRanks.find((rank) => rank.default)?.name ?? "Entrance";
    ladder.unshift({ rank: joinRank, rule: entrance, entrance: true });
  }

  return ladder;
}

// Kept short, as these are sent in guild chat.
const REQUIREMENT_NAMES = {
  level: "Network Level",
  skyblockLevel: "Level",
  skyblockSkillsAverageLevel: "Skill Avg",
  skyblockSkillsOverflowAverageLevel: "Overflow Skill Avg",
  skyblockDungeonsLevel: "Cata",
  skyblockNetworth: "NW",
  skyblockColeweight: "CW"
};

/**
 * Readable name of a stat, without the "Skyblock" prefix where the rest is clear on its own.
 * @param {string} key
 */
function formatRequirementName(key) {
  return REQUIREMENT_NAMES[key] ?? titleCaseCamel(key.replace(/^skyblock(?=[A-Z])/, ""));
}

/**
 * Like formatNumber, but without trailing zeros in the decimals: 5B instead of 5.00B, 2.5B instead of 2.50B.
 * Only numbers with a suffix have those, so 1,500 stays as it is. Meant for required amounts.
 * @param {number} value
 */
function formatAmount(value) {
  return String(formatNumber(value)).replace(/\.?0+(?=[A-Z])/, "");
}

/**
 * The player's own value keeps its decimals, e.g. "Cata 10/15" or "NW 25.00B/30B"
 * @param {{ key: string, has: number, required: number, missing: boolean }} result
 */
function formatProgress({ key, has, required, missing }) {
  return `${formatRequirementName(key)} ${formatNumber(missing ? 0 : has)}/${formatAmount(required)}`;
}

module.exports = {
  isSkyblockApiError,
  getRequiredToHave,
  getFromRanks,
  passesRequirements,
  shouldApplyRule,
  getRequirementResults,
  getPromotionRules,
  getTargetRank,
  getRankLadder,
  formatRequirementName,
  formatAmount,
  formatProgress
};
