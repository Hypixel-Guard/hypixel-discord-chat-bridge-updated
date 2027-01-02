const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatNumber, formatError } = require("../../contracts/helperFunctions.js");
const { getCrimsonIsle } = require("../../../API/stats/crimson.js");

class CrimsonIsleCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "crimsonisle";
    this.aliases = ["crimson", "nether", "isle"];
    this.description = "Crimson Isle Stats of specified user.";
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
      // CREDITS: by @Kathund (https://github.com/Kathund)
      const { args, profileName } = this.getProfileArgs(message);
      player = args[0] || player;

      const { username, profile, profileData } = await getLatestProfile(player, { profileName });

      const crimsonData = getCrimsonIsle(profile);
      if (crimsonData == null) {
        throw `${username} has never gone to Crimson Isle on ${profileData.cute_name}.`;
      }

      this.send(
        `${username}'s Faction: ${crimsonData.faction} | Barbarian Reputation: ${formatNumber(
          crimsonData.reputation.barbarian
        )} | Mage Reputation: ${formatNumber(crimsonData.reputation.mage)}`
      );
    } catch (error) {
      console.error(error);
      this.send(formatError(error));
    }
  }
}

module.exports = CrimsonIsleCommand;
