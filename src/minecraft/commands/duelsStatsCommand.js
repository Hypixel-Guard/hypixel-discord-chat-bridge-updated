const { formatNumber, formatError, titleCase } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const hypixel = require("../../contracts/API/HypixelRebornAPI.js");

// What players type, and what hypixel-api-reborn calls it. It has no boxing or spleef stats.
const DUELS = {
  blitz: "blitz",
  uhc: "uhc",
  skywars: "skywars",
  parkour: "parkour",
  boxing: null,
  bowspleef: "bowSpleef",
  spleef: null,
  arena: "arena",
  megawalls: "megawalls",
  op: "op",
  sumo: "sumo",
  classic: "classic",
  combo: "combo",
  bridge: "bridge",
  nodebuff: "noDebuff",
  bow: "bow"
};
const duelTypes = Object.keys(DUELS);

class DuelsStatsCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "duels";
    this.aliases = ["duel"];
    this.description = "Duel stats of specified user.";
    this.options = [
      {
        name: "username",
        description: "Minecraft username",
        required: false
      },
      {
        name: "duel",
        description: "Type of a duel",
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
      const arg = this.getArgs(message);
      let duel;

      if (!arg[0] || arg[0].includes("/")) {
        arg[0] = player;
      }

      if (duelTypes.includes(arg[0].toLowerCase())) {
        duel = arg[0].toLowerCase();
        if (arg[1] && !arg[1].includes("/")) {
          player = arg[1];
        }
      } else {
        player = arg[0];

        if (arg[1] && duelTypes.includes(arg[1].toLowerCase())) {
          duel = arg[1].toLowerCase();
        }
      }

      const hypixelPlayer = await hypixel.getPlayer(player);
      if (!hypixelPlayer) {
        throw "Player not found.";
      }

      if (hypixelPlayer.stats == null || hypixelPlayer.stats.duels == null) {
        throw `${hypixelPlayer.nickname} has never played duels.`;
      }

      if (!duel) {
        this.send(
          // @ts-ignore
          `[Duels] [${hypixelPlayer.stats.duels.title ?? "Unknown"}] ${hypixelPlayer.nickname} Wins: ${formatNumber(
            hypixelPlayer.stats.duels.wins
          )} | CWS: ${hypixelPlayer.stats.duels.winstreak} | BWS: ${hypixelPlayer.stats.duels.bestWinstreak} | WLR: ${hypixelPlayer.stats.duels.WLRatio}`
        );
      } else {
        if (DUELS[duel] === null) {
          throw `${titleCase(duel)} duel stats aren't available.`;
        }

        // @ts-ignore
        const duelData = hypixelPlayer.stats.duels[DUELS[duel]];
        const division = duelData?.title ?? "Unknown";
        const wins = formatNumber(duelData?.wins ?? 0);
        const winstreak = duelData?.winstreak ?? 0;
        const bestWinstreak = duelData?.bestWinstreak ?? 0;
        const WLRatio = duelData?.WLRatio ?? 0;

        this.send(
          `[${duel.toUpperCase() ?? "Unknown"}] [${division}] ${hypixelPlayer.nickname} Wins: ${wins} | CWS: ${winstreak} | BWS: ${bestWinstreak} | WLR: ${WLRatio}`
        );
      }
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = DuelsStatsCommand;
