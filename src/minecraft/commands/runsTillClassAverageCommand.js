const { formatError, titleCase } = require("../../contracts/helperFunctions.js");
const { getLatestProfile } = require("../../../API/functions/getLatestProfile.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { skillTables } = require("../../../API/constants/leveling.js");
const { get } = require("axios");

// The calculation and its numbers are from DuckySoLucky's bot (runsTillClassAvgCommand, by MattyHD0).
const FLOOR_XP = { m1: 15000, m2: 20000, m3: 35000, m4: 55000, m5: 70000, m6: 110000, m7: 300000 };
// Assumes every boost that can't be read from the API: Scarf Shard 20%, Scarf's Grimoire 6%, 5+ completions 50%,
// Catacombs Expert Ring 10% and Hecatomb X 2%.
const ASSUMED_BOOST = 0.88;
const DERPY_BOOST = 0.5;
// The essence shop perk that gives each class 2% more XP per level.
const CLASS_PERKS = { healer: "heart_of_gold", mage: "cold_efficiency", berserk: "unbridled_rage", archer: "toxophilite", tank: "diamond_in_the_rough" };
// Every run gives all classes a quarter of the XP, and the class being played the rest.
const SHARED_XP = 0.25;
const MAX_RUNS = 15000;

const xpForLevel = (level) => {
  let total = 0;
  for (let i = 1; i <= level; i++) total += skillTables.dungeoneering[i];
  return total;
};

/**
 * Runs needed until every class is at `target`, always playing the class with the least XP.
 * @param {Record<string, number>} classXp
 * @param {Record<string, number>} xpPerRun - XP each class gets from a run it's played in.
 * @param {number} target
 * @returns {{ total: number, byClass: Record<string, number> } | null} null if it takes more than MAX_RUNS.
 */
function calculateRuns(classXp, xpPerRun, target) {
  const needed = xpForLevel(target);
  const classes = Object.keys(classXp);
  const xp = { ...classXp };
  const byClass = Object.fromEntries(classes.map((name) => [name, 0]));

  let total = 0;
  while (classes.some((name) => xp[name] < needed)) {
    if (++total > MAX_RUNS) return null;

    for (const name of classes) xp[name] += xpPerRun[name] * SHARED_XP;
    const played = classes.reduce((lowest, name) => (xp[name] < xp[lowest] ? name : lowest));
    xp[played] += xpPerRun[played] * (1 - SHARED_XP);
    byClass[played]++;
  }

  return { total, byClass };
}

async function isDerpyMayor() {
  return get("https://api.hypixel.net/v2/resources/skyblock/election").then(
    ({ data }) => data?.mayor?.name === "Derpy",
    () => false
  );
}

class RunsTillClassAverageCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "rtca";
    this.aliases = ["runstillca", "runtillca", "runstillclassavg", "runtillclassavg"];
    this.description = "Estimates the dungeon runs left until a class average.";
    this.options = [
      {
        name: "username",
        description: "Minecraft username",
        required: false
      },
      {
        name: "floor",
        description: "Master Mode floor, m1 to m7 (m7 by default)",
        required: false
      },
      {
        name: "average",
        description: "Class average to reach, 1 to 50 (50 by default)",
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
      // "!rtca m6" is about the player themselves.
      const username = args[0] && !(args[0].toLowerCase() in FLOOR_XP) ? args.shift() : player;
      const floor = (args[0] ?? "m7").toLowerCase();
      const target = Number(args[1] ?? 50);
      if (!(floor in FLOOR_XP) || !Number.isInteger(target) || target < 1 || target > 50) {
        return this.send("Usage: !rtca [username] [m1-m7] [class average, 1-50] [profile]");
      }

      const { username: name, profile } = await getLatestProfile(username, { profileName });
      const playerClasses = profile?.dungeons?.player_classes;
      if (!playerClasses) {
        return this.send(`${name} has never played dungeons.`);
      }

      const boost = 1 + ASSUMED_BOOST + ((await isDerpyMayor()) ? DERPY_BOOST : 0);
      const perks = profile.player_data?.perks ?? {};
      const classXp = {};
      const xpPerRun = {};
      for (const [dungeonClass, perk] of Object.entries(CLASS_PERKS)) {
        classXp[dungeonClass] = playerClasses[dungeonClass]?.experience ?? 0;
        xpPerRun[dungeonClass] = FLOOR_XP[floor] * (boost + (perks[perk] ?? 0) * 0.02);
      }

      const runs = calculateRuns(classXp, xpPerRun, target);
      if (runs === null) {
        return this.send(`${name} needs more than ${MAX_RUNS.toLocaleString()} ${floor.toUpperCase()} runs for class average ${target}.`);
      }
      if (runs.total === 0) {
        return this.send(`${name} already has class average ${target}.`);
      }

      const perClass = Object.entries(runs.byClass)
        .filter(([, count]) => count > 0)
        .map(([dungeonClass, count]) => `${titleCase(dungeonClass)} ${count.toLocaleString()}`)
        .join(" | ");
      this.send(`${name} needs about ${runs.total.toLocaleString()} ${floor.toUpperCase()} runs for class average ${target}, with all XP boosts (${perClass})`);
    } catch (error) {
      this.send(formatError(error));
    }
  }
}

module.exports = RunsTillClassAverageCommand;
module.exports.calculateRuns = calculateRuns;
