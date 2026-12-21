const { titleCaseCamel } = require("../../contracts/helperFunctions.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { getUUID } = require("../../contracts/API/mowojangAPI.js");
const { formatAmount, formatPlayerAmount } = require("../../contracts/rankRules.js");
const { Embed } = require("../../contracts/embedHandler.js");
const { checkRank } = require("../../contracts/rankCheck.js");
const { escapeMarkdown } = require("discord.js");
const { readFileSync } = require("fs");

const USERNAME_REGEX = /^\w{1,16}$/;

/**
 * Minecraft account linked to this Discord user, if any.
 * @param {string} discordId
 * @returns {string | undefined}
 */
function getLinkedUUID(discordId) {
  try {
    const linked = JSON.parse(readFileSync("data/linked.json", "utf8"));
    return Object.entries(linked).find(([, value]) => value === discordId)?.[0];
  } catch {
    // Nobody has linked yet, or the file is malformed: the nickname may still work.
    return undefined;
  }
}

/**
 * The player to check: the given username, else the linked account, else the server nickname.
 * @param {import("discord.js").ChatInputCommandInteraction} interaction
 * @returns {Promise<string>}
 */
async function resolveUUID(interaction) {
  let username = interaction.options.getString("username")?.trim();
  if (!username) {
    const linkedUUID = getLinkedUUID(interaction.user.id);
    if (linkedUUID) return linkedUUID;

    // @ts-ignore
    username = interaction.member?.nickname;
    // Nicknames can be anything, e.g. "Alex | EU".
    if (!USERNAME_REGEX.test(username ?? "")) throw new HypixelDiscordChatBridgeError("Please input a username");
  }

  if (!USERNAME_REGEX.test(username)) throw new HypixelDiscordChatBridgeError("Invalid username.");

  return await getUUID(username).catch((error) => {
    // Strings are messages meant for the user, such as "Invalid username.", not faults the staff should be pinged for.
    throw typeof error === "string" ? new HypixelDiscordChatBridgeError(error) : error;
  });
}

/**
 * @param {Awaited<ReturnType<typeof checkRank>>} data
 * @returns {Embed}
 */
function generateEmbed({ username, rank, next }) {
  const name = escapeMarkdown(username);
  const embed = new Embed().setThumbnail(`https://www.mc-heads.net/avatar/${username}`);
  const currentRank = `**Current rank:** ${rank}`;

  if (next === null) {
    return embed.setTitle(`${name}'s guild rank`).setDescription(`${currentRank}\n\nThere is no higher rank to earn through requirements.`);
  }

  const { passed, autoRank, met, requiredToHave, results } = next;
  const needed = requiredToHave < results.length ? `any ${requiredToHave} of the ${results.length} below are enough` : `all ${results.length} below are needed`;

  const askStaff = passed && !autoRank ? "\n\nAuto rank is off, so ask staff for a promotion." : "";

  return embed
    .setColor(passed ? 2067276 : 15548997)
    .setTitle(`${name} **${passed ? "has" : "hasn't"}** got the requirements for ${next.rank}!`)
    .setDescription(
      // Capped, as someone can meet more than they need.
      `${currentRank}\n**Next rank:** ${next.rank}\n\n**${Math.min(met, requiredToHave)}/${requiredToHave} requirements met** (${needed})${askStaff}`
    )
    .addFields(
      results.map(({ key, has, required, missing, passed }) => ({
        name: titleCaseCamel(key),
        value: `${passed ? ":white_check_mark:" : ":x:"} ${formatPlayerAmount(missing ? 0 : has)}/${formatAmount(required)}`,
        inline: true
      }))
    );
}

module.exports = {
  // Not a SlashCommandBuilder: /help and /info only read the name and options from here.
  name: "rankcheck",
  description: "Check a user's guild rank and their progress towards the next one",
  requiresBot: true,
  options: [
    {
      name: "username",
      description: "Minecraft Username",
      type: 3,
      required: false
    }
  ],

  execute: async (interaction) => {
    const data = await checkRank(await resolveUUID(interaction));
    if (data.rank === null) {
      throw new HypixelDiscordChatBridgeError(`${data.username} is not in the guild.`);
    }

    await interaction.followUp({ embeds: [generateEmbed(data)] });
  }
};
