const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { delay, formatError } = require("../../contracts/helperFunctions.js");
const { readChatLine } = require("../../contracts/chatLine.js");

class QuickMathsCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "quickmaths";
    this.aliases = ["qm"];
    this.description = "Solve the equation in less than 10 seconds! Test your math skills!";
    this.options = [];
  }

  /**
   * @param {string} player
   * @param {string} message
   * */
  async onCommand(player, message) {
    try {
      const userUsername = player;
      const operands = [Math.floor(Math.random() * 10), Math.floor(Math.random() * 10)];
      const operators = ["+", "-", "*"];
      const operator = operators[Math.floor(Math.random() * operators.length)];

      const equation = `${operands[0]} ${operator} ${operands[1]}`;
      const answer = eval(operands.join(operator));
      const headStart = 250;

      this.send(`${player} What is ${equation}?`);
      await delay(headStart);

      const startTime = Date.now();
      let answered = false;

      /**
       * Listener for the chat event.
       * @param {string} username
       * @param {player} message
       * @returns {void}
       */
      const listener = (username, message) => {
        const reply = readChatLine(message);
        if (reply.text !== answer.toString()) {
          return;
        }

        answered = true;
        this.send(`${reply.username} Correct! It took you ${(Date.now() - startTime).toLocaleString()}ms`);
        bot.removeListener("chat", listener);
      };

      bot.on("chat", listener);

      setTimeout(() => {
        bot.removeListener("chat", listener);

        if (!answered) {
          this.send(`${userUsername} Time's up! The answer was ${answer}`);
        }
      }, 10000);
    } catch (error) {
      this.send(`${player} ${formatError(error)}`);
    }
  }
}

module.exports = QuickMathsCommand;
