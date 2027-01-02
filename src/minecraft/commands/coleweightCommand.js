const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const { getColeweight } = require("../../../API/stats/coleweight.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");

const format = (value) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

class ColeweightCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "coleweight";
    this.aliases = ["cw", "cole"];
    this.description = "Coleweight of specified user, calculated by the bot from their SkyBlock profile.";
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

      // Same calculation and profile choice as auto rank, so the number matches the promotion requirement.
      const { username, profile, profileData } = await getLatestProfile(player, { bestProfile: true, profileName });
      const coleweight = getColeweight(profile);

      this.send(
        `${username}'s Coleweight: ${format(coleweight.total)} | Experience: ${format(coleweight.experience)} | Powder: ${format(coleweight.powder)} | Collection: ${format(
          coleweight.collection
        )} | Misc: ${format(coleweight.miscellaneous)} (${profileData?.cute_name ?? "Unknown"})`
      );
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = ColeweightCommand;
