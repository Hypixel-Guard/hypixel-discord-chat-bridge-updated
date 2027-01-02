const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatError } = require("../../contracts/helperFunctions.js");

/*
Derpy = 368 mod 24 = 8
Jerry = 376 mod 24 = 16
Scorpius = 384 mod 24 = 0
https://hypixel-skyblock.fandom.com/wiki/Mayor_Election#Special_Candidates_Election_Cycle
*/

const hourMs = 50000;
const dayMs = 24 * hourMs;
const monthLength = 31;
const yearLength = 12;

const monthMs = monthLength * dayMs;
const yearMs = yearLength * monthMs;

const yearZero = 1560275700000;

const SPECIAL_MAYORS = { 0: "Scorpius", 8: "Derpy", 16: "Jerry" };

function timeToSkyblockYear(time) {
  return Math.floor((time - yearZero) / yearMs) + 1;
}

class SpecialMayorCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "specialmayor";
    this.aliases = ["specmayor"];
    this.description = "How many years until next special mayor, along with speculated special mayor.";
    this.options = [];
  }

  async onCommand() {
    try {
      // Worked out on every use, as a SkyBlock year is only about 5 days long.
      const year = timeToSkyblockYear(Date.now());
      const yearsUntilSpecial = (8 - (year % 8)) % 8;
      const specialMayor = SPECIAL_MAYORS[(year + yearsUntilSpecial) % 24];

      if (yearsUntilSpecial === 0) {
        this.send(`Special Mayor this year! It is speculated to be ${specialMayor}.`);
      } else {
        this.send(`Not Special Mayor, ${yearsUntilSpecial} years until the next one! It is speculated to be ${specialMayor}.`);
      }
    } catch (error) {
      console.log(error);
      this.send(formatError(error));
    }
  }
}

module.exports = SpecialMayorCommand;
