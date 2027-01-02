const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getObsidianCollection } = require("../../../API/stats/collections.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatNumber, formatError } = require("../../contracts/helperFunctions.js");

class ObsidianCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "obby";
    this.aliases = ["obsidian"];
    this.description = "Skyblock Obsidian collection of specified user.";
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

      const obsidian = getObsidianCollection(profile);
      if (obsidian == null) {
        throw `${username} has never collected obsidian on ${profileData.cute_name}.`;
      }

      this.send(`${username}'s Obsidian Collection: ${formatNumber(obsidian)}`);
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = ObsidianCommand;
