const { formatError, formatNumber } = require("../../contracts/helperFunctions.js");
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const prettyms = require("pretty-ms");

const FLOORS = ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "m1", "m2", "m3", "m4", "m5", "m6", "m7"];

class FloorCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "floor";
    this.aliases = FLOORS;
    this.description = "Completions and best times on a dungeon floor, for example !m7.";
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
      // The floor is the command itself, as in "!m7 username".
      const floor = message.trim().split(/\s+/)[0].slice(1).toLowerCase();
      if (!FLOORS.includes(floor)) {
        return this.send("Use the floor as the command, from !f1 to !f7 or !m1 to !m7, like !m7 [username].");
      }

      const { args, profileName } = this.getProfileArgs(message);
      const { username, profile } = await getLatestProfile(args[0] || player, { profileName });
      const [mode, number] = floor;
      const stats = profile?.dungeons?.dungeon_types?.[mode === "m" ? "master_catacombs" : "catacombs"];
      const completions = stats?.tier_completions?.[number] ?? 0;
      if (completions === 0) {
        return this.send(`${username} has never completed ${floor.toUpperCase()}.`);
      }

      const time = (ms) => (ms ? prettyms(ms, { secondsDecimalDigits: 0 }) : "none");
      this.send(
        `${username}'s ${floor.toUpperCase()}: ${formatNumber(completions)} completions | Best S+: ${time(stats.fastest_time_s_plus?.[number])} | Best S: ${time(
          stats.fastest_time_s?.[number]
        )}`
      );
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = FloorCommand;
