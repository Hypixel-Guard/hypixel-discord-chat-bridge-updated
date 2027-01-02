const { formatNumber, formatError } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");

class CalculateCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "calculate";
    this.group = "joke";
    this.aliases = ["calc", "math"];
    this.description = "Calculate.";
    this.options = [
      {
        name: "calculation",
        description: "Any kind of math equation",
        required: true
      }
    ];
  }

  /**
   * @param {string} player
   * @param {string} message
   * */
  onCommand(player, message) {
    try {
      // "10x5" means multiply; an x inside a word is dropped with the other letters.
      const calculation = message.replace(/([\d)]\s*)[x×](?=\s*[-(\d.])/gi, "$1*").replace(/[^-()\d/*+.^]/g, "");
      if (calculation.trim() === "9+10") {
        return this.send("9 + 10 = 21");
      }

      const answer = eval(calculation.replaceAll("^", "**"));
      if (answer === Infinity) {
        return this.send("Something went wrong.. Somehow you broke it (the answer was infinity)");
      }

      if (answer > 1000000) {
        return this.send(`${calculation} = ${formatNumber(answer)} (${answer.toLocaleString()})`);
      }

      return this.send(`${calculation} = ${formatNumber(answer)}`);
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = CalculateCommand;
