const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getChocolateFactory } = require("../../../API/stats/chocolateFactory.js");
const { formatNumber, titleCase, formatError } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");

class ChocolateCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);
    this.name = "chocolatefactory";
    this.aliases = ["cf", "factory", "chocolate"];
    this.description = "Skyblock Chocolate Factory Stats of specified user.";
    this.options = [
      {
        name: "username",
        description: "Minecraft username",
        required: false
      },
      {
        name: "profile",
        description: "SkyBlock profile, such as Mango",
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
      const { args, profileName } = this.getProfileArgs(message);
      player = args[0] || player;

      const { username, profile, profileData } = await getLatestProfile(player, { profileName });

      const chocolateFactory = getChocolateFactory(profile);
      if (chocolateFactory == null) {
        throw `${username} has never interacted with the Chocolate Factory on ${profileData.cute_name}.`;
      }

      const employes = Object.entries(chocolateFactory.employees)
        .map(([employee, amount]) => `${titleCase(employee)}: ${amount}`)
        .join(", ");

      this.send(
        `${username}'s Chocolate Prestige: ${chocolateFactory.level} | Chocolate: ${formatNumber(
          chocolateFactory.chocolate.current
        )} | Total Chocolate: ${formatNumber(chocolateFactory.chocolate.total)} | Employees: ${employes}`
      );
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = ChocolateCommand;
