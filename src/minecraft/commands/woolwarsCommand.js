const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatNumber, formatError } = require("../../contracts/helperFunctions.js");
const hypixel = require("../../contracts/API/HypixelRebornAPI.js");

class WoolwarsCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "woolwars";
    this.aliases = ["ww"];
    this.description = "WoolWars stats of specified user.";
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
      player = this.getArgs(message)[0] || player;

      const hypixelPlayer = await hypixel.getPlayer(player);
      if (!hypixelPlayer.stats?.woolgames) {
        return this.send(`${player} has never played WoolWars.`);
      }

      // WoolWars is part of Wool Games now, and shares its level with the other Wool Games.
      const { level, woolWars } = hypixelPlayer.stats.woolgames;
      const { wins, gamesPlayed, woolsPlaced, blocksBroken, KDRatio, placeBreakRatio } = woolWars;
      const WLRatio = (wins / Math.max(gamesPlayed - wins, 1)).toFixed(2);
      const woolsPerGame = (woolsPlaced / Math.max(gamesPlayed, 1)).toFixed(2);

      this.send(
        `[${level}✫] ${hypixelPlayer.nickname}: W: ${formatNumber(wins)} | WLR: ${WLRatio} | KDR: ${KDRatio} | Blocks Broken: ${formatNumber(
          blocksBroken
        )} | Wool Placed: ${formatNumber(woolsPlaced)} (${woolsPerGame} per game) | Place/Break: ${placeBreakRatio}`
      );
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = WoolwarsCommand;
