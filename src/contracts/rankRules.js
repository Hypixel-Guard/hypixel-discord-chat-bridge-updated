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
 * The promote rules from the lowest rank to the highest. Without the guild's ranks, the order comes from how the rules
 * follow on from each other ("A to B", then "B to C"), or stays as in the config if they don't form a single chain.
 * @param {{ name: string, priority: number }[]} guildRanks
 * @returns {object[]}
 */
function getSortedPromotionRules(guildRanks) {
  const rules = getPromotionRules();
  if (guildRanks.length > 0) {
    const position = (rule) => guildRanks.find((rank) => rank.name === getFromRanks(rule)[0])?.priority ?? 0;
    return rules.sort((a, b) => position(a) - position(b));
  }

  const previous = (rule) => rules.find((other) => getTargetRank(other) === getFromRanks(rule)[0]);
  const lowestRanks = new Set(rules.filter((rule) => !previous(rule)).map((rule) => getFromRanks(rule)[0]));
  if (lowestRanks.size !== 1) return rules;

  const position = (rule) => {
    const seen = new Set();
    for (let current = rule; current && !seen.has(current); current = previous(current)) seen.add(current);
    return seen.size;
  };
  return rules.sort((a, b) => position(a) - position(b));
}

/**
 * Every rank with requirements, lowest first. The lowest one is the rank people join with, which uses the
 * guild's entrance requirements; the others come from the auto rank rules. A rank has several rules when
 * there is more than one way to be promoted to it.
 * @param {{ name: string, priority: number, default?: boolean }[]} [guildRanks]
 * @returns {{ rank: string, rules: object[], entrance: boolean }[]}
 */
function getRankLadder(guildRanks = []) {
  const rules = getSortedPromotionRules(guildRanks);
  const ladder = [];
  for (const rule of rules) {
    const fromRank = getFromRanks(rule)[0];
    const rank = getTargetRank(rule, guildRanks);
    const existing = ladder.find((entry) => entry.rank === rank && getFromRanks(entry.rules[0])[0] === fromRank);

    if (existing) existing.rules.push(rule);
    else ladder.push({ rank, rules: [rule], entrance: false });
  }

  const entrance = config.minecraft.guildRequirements;
  if (Object.keys(entrance?.requirements ?? {}).length > 0) {
    const joinRank = guildRanks.find((rank) => rank.default)?.name ?? (rules[0] && getFromRanks(rules[0])[0]) ?? "Entrance";
    ladder.unshift({ rank: joinRank, rules: [entrance], entrance: true });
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
 * Like formatNumber, but rounded down, so 29.996B never looks like the 30B a player is still short of.
 * Meant for the player's own value.
 * @param {number | string} value
 */
function formatPlayerAmount(value) {
  const number = Number(value);
  const unit = number < 100000 ? 1 : 1000 ** Math.floor(Math.log10(number) / 3);
  // toPrecision first, as 1.15 * 100 is 114.99999999999999.
  const hundredths = Math.floor(Number(((number / unit) * 100).toPrecision(15)));
  return String(formatNumber((hundredths / 100) * unit));
}

/**
 * The player's own value keeps its decimals, e.g. "Cata 10/15" or "NW 25.00B/30B"
 * @param {{ key: string, has: number, required: number, missing: boolean }} result
 */
function formatProgress({ key, has, required, missing }) {
  return `${formatRequirementName(key)} ${formatPlayerAmount(missing ? 0 : has)}/${formatAmount(required)}`;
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
  formatPlayerAmount,
  formatProgress
};
