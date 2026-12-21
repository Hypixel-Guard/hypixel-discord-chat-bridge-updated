const { formatProgress } = require("../../contracts/rankRules.js");
const { getUUID } = require("../../contracts/API/mowojangAPI.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { checkRank } = require("../../contracts/rankCheck.js");

class RankCheckCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "rankcheck";
    this.aliases = ["rc"];
    this.description = "Guild rank of specified user, and what they still need for the next one.";
    this.options = [
      {
        name: "username",
        description: "Minecraft username",
        required: false
      }
    ];
  }

  /**
   * @param {string} player
   * @param {string} message
   * */
  async onCommand(player, message) {
    try {
      player = this.getArgs(message).filter(Boolean)[0] || player;

      const { username, rank, next } = await checkRank(await getUUID(player));
      if (rank === null) {
        return await this.send(`${username} is not in the guild.`);
      }

      if (next === null) {
        return await this.send(`${username}'s rank: ${rank} | There is no higher rank to earn through requirements.`);
      }

      const header = `${username}'s rank: ${rank} | Next: ${next.rank}`;
      if (next.passed) {
        return await this.sendLong(`${header} | All requirements met!${next.autoRank ? "" : " Auto rank is off, so ask staff for a promotion."}`);
      }

      const missing = next.results.filter(({ passed }) => !passed);
      await this.sendLong(`${header} | ${next.met}/${next.requiredToHave} reqs met | Missing: ${missing.map(formatProgress).join(" | ")}`);
    } catch (error) {
      console.error(error);
      this.send(formatError(error));
    }
  }
}

module.exports = RankCheckCommand;
