const { isSkyblockApiError, getRequiredToHave, getFromRanks, passesRequirements, getRequirementResults, getPromotionRules, getTargetRank } = require("./rankRules.js");
const { getLatestProfile } = require("../../API/functions/getLatestProfile.js");
const hypixelRebornAPI = require("./API/HypixelRebornAPI.js");
const { getPlayerVariableStats } = require("./getVariableStats.js");
const { getUsername } = require("./API/mowojangAPI.js");
const config = require("../../config.json");

/**
 * A guild member's rank and their progress towards the next one, for !rankcheck and /rankcheck.
 * `rank` is null when the player isn't in the guild, `next` when no higher rank has requirements.
 * @param {string} uuid
 * @returns {Promise<{
 *   username: string,
 *   rank: string | null,
 *   next: { rank: string, passed: boolean, autoRank: boolean, met: number, requiredToHave: number, results: ReturnType<typeof getRequirementResults> } | null
 * }>}
 */
async function checkRank(uuid) {
  const [username, guild] = await Promise.all([getUsername(uuid), hypixelRebornAPI.getGuild("player", bot.username)]);

  const member = guild?.members?.find((member) => member.uuid === uuid);
  if (member === undefined) {
    return { username, rank: null, next: null };
  }

  const rules = getPromotionRules().filter((rule) => getFromRanks(rule).includes(member.rank));
  if (rules.length === 0) {
    return { username, rank: member.rank, next: null };
  }

  const [hypixelPlayer, skyblock] = await Promise.all([
    hypixelRebornAPI.getPlayer(uuid),
    // Without this, a failed request would show up as 0 progress on everything.
    getLatestProfile(uuid, { museum: true, bestProfile: true }).catch((error) => {
      if (isSkyblockApiError(error)) {
        throw error;
      }
      return { profile: null, profileData: null };
    })
  ]);
  const stats = await getPlayerVariableStats(uuid, guild, hypixelPlayer, skyblock);

  // Like auto rank, the first rule that passes counts when a rank has several.
  const rule = rules.find((rule) => passesRequirements(stats, rule)) ?? rules[0];
  const results = getRequirementResults(stats, rule);

  return {
    username,
    rank: member.rank,
    next: {
      rank: getTargetRank(rule, guild.ranks, member.rank),
      passed: passesRequirements(stats, rule),
      // Whether the promotion will happen by itself.
      autoRank: config.minecraft.guildAutoRank?.enabled === true,
      met: results.filter(({ passed }) => passed).length,
      requiredToHave: getRequiredToHave(rule),
      results
    }
  };
}

module.exports = { checkRank };
