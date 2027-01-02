/* eslint-disable no-throw-literal */
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const { getPersonalBest } = require("../../../API/stats/dungeonsPersonalBest.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const prettyms = require("pretty-ms");

class PersonalBestCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "personalbest";
    this.aliases = ["personalbest", "pb"];
    this.description = "Returns the fastest time (s+) of any dungeon";
    this.options = [
      {
        name: "username",
        description: "Minecraft Username",
        required: false
      },
      {
        name: "Floor",
        description: "Floor of dungeons (M7, F7, ect)",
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
      // CREDITS: by @dallincotton06 (https://github.com/dallincotton06)
      const { args, profileName } = this.getProfileArgs(message);
      player = args[0] || player;

      const { username, profile } = await getLatestProfile(player, { profileName });

      const floor = (args[1] ?? "M7").toLowerCase();
      const rank = (args[2] ?? "S+").toLowerCase();
      const floors = ["e", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "m1", "m2", "m3", "m4", "m5", "m6", "m7"];
      const ranks = ["", "any", "s", "s+"];
      if (floors.includes(floor) === false) {
        throw "Invalid Usage: !pb [user] [floor (m7/f4/etc)] [rank (S+, S, any)]";
      }

      if (ranks.includes(rank) === false) {
        throw "Invalid Usage: !pb [user] [floor (m7/f4/etc)] [rank (S+, S, any)]";
      }

      const personalBest = getPersonalBest(profile);
      if (personalBest === null) {
        throw `${username} has never done dungeons before.`;
      }

      const dungeon = floor.at(0) === "m" ? personalBest.master : personalBest.normal;
      // The entrance is stored as floor 0.
      const floorNumber = floor === "e" ? 0 : floor.at(1);
      // @ts-ignore
      const floorData = dungeon[`floor_${floorNumber}`];
      const rankType = rank === "s+" ? "fastest_s_plus" : rank === "s" ? "fastest_s" : "fastest";

      const time = floorData?.[rankType] ?? null;
      if (time === null) {
        throw `${username} has no PB on ${floor} ${rank}`;
      }

      // @ts-ignore
      this.send(`${username}'s PB on ${floor.toUpperCase()} with ${rank.toUpperCase()} rank is ${prettyms(time, { secondsDecimalDigits: 0 })}`);
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = PersonalBestCommand;
