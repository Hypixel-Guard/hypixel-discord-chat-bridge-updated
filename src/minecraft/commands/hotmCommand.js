const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatNumber, formatError } = require("../../contracts/helperFunctions.js");
const { getHotm } = require("../../../API/stats/hotm.js");

class HotmCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "hotm";
    this.aliases = ["mining", "hotmom"];
    this.description = "Skyblock Hotm Stats of specified user.";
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

      const hotm = getHotm(profile);
      if (hotm == null) {
        throw `${username} has never gone to Dwarven Mines on ${profileData.cute_name}.`;
      }

      const miningXp = profile.player_data?.experience?.SKILL_MINING ?? 0;

      this.send(
        `${username}'s Total Mining XP: ${formatNumber(miningXp)} | Hotm: ${formatNumber(
          hotm.level.levelWithProgress,
          2
        )} | Gemstone Powder: ${formatNumber(hotm.powder.gemstone.total)} | Mithril Powder: ${formatNumber(
          hotm.powder.mithril.total
        )} | Glacite Powder: ${formatNumber(hotm.powder.glacite.total)} | Nucleus Runs: ${hotm.nucleusRuns}`
      );
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = HotmCommand;
