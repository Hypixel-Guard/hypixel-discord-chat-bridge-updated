const { getRankLadder, getRequiredToHave, formatRequirementName, formatAmount } = require("../../contracts/rankRules.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const hypixelRebornAPI = require("../../contracts/API/HypixelRebornAPI.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const config = require("../../../config.json");

class ReqsCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "reqs";
    this.aliases = ["req", "requirements"];
    this.description = "Name and requirements of a guild rank.";
    this.options = [
      {
        name: "rank",
        description: "Number of the rank, 1 being the lowest (e.g. 1-4)",
        required: true
      }
    ];
  }

  /**
   * @param {string} player
   * @param {string} message
   * */
  async onCommand(player, message) {
    try {
      // Only needed for the rank names and their order, so the command still works if Hypixel's API is down.
      const guild = await hypixelRebornAPI.getGuild("player", bot.username).catch(() => null);
      // Remembered, so the names and numbers don't change when the API goes down.
      if (guild?.ranks?.length > 0) this.guildRanks = guild.ranks;
      const ladder = getRankLadder(this.guildRanks);
      if (ladder.length === 0) {
        return await this.send("No rank requirements have been set up yet.");
      }

      // Anything after the rank number is ignored, so players can add filler text to dodge Hypixel's duplicate message check.
      const [input] = this.getArgs(message).filter(Boolean);
      const entry = /^\d+$/.test(input ?? "") ? ladder[Number(input) - 1] : undefined;
      if (entry === undefined) {
        return await this.sendLong(this.getUsage(ladder, input !== undefined));
      }

      const { rank, rules, entrance } = entry;
      const header = `Rank ${Number(input)}: ${rank}${entrance ? " (entrance)" : ""}`;
      await this.sendLong(`${header} | ${rules.map((rule) => this.formatRequirements(rule)).join(" | OR ")}`);
    } catch (error) {
      console.error(error);
      this.send(formatError(error));
    }
  }

  /**
   * @param {object} rule
   */
  formatRequirements(rule) {
    const requirements = Object.entries(rule.requirements ?? {});
    if (requirements.length === 0) return "No requirements";

    const requiredToHave = getRequiredToHave(rule);
    const amount = requiredToHave < requirements.length ? `${requiredToHave} of ${requirements.length}` : "all";
    const list = requirements.map(([key, required]) => `${formatRequirementName(key)} ${formatAmount(Number(required))}`);

    return `Needs ${amount}: ${list.join(" | ")}`;
  }

  /**
   * @param {{ rank: string }[]} ladder
   * @param {boolean} invalid Whether something was typed, but it wasn't a rank number
   */
  getUsage(ladder, invalid) {
    const command = `${config.minecraft.bot.prefix}${this.name}`;
    const range = ladder.length > 1 ? `1-${ladder.length}` : "1";
    const ranks = ladder.map(({ rank }, index) => `${index + 1} = ${rank}`).join(", ");

    return `${invalid ? "That isn't a valid rank number. " : ""}Use ${command} <${range}> to see what a guild rank requires, e.g. ${command} 1 | Ranks: ${ranks}`;
  }
}

module.exports = ReqsCommand;
