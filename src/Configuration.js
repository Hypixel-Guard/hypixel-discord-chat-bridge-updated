const Logger = require("./Logger.js");
const fs = require("fs");

const exampleConfig = JSON.parse(fs.readFileSync("config.example.json"));
const config = JSON.parse(fs.readFileSync("config.json"));

// Migrate Config Values
function migrateConfig(config) {
  config.verification ??= {};
  const nickname = config.verification.nickname;
  if (typeof nickname === "string") config.verification.nickname = { nickname };

  const REQUIREMENT_MAP = {
    bedwarsStar: "bedwarsStars",
    bedwarsFinalKDRatio: "bedwarsFKDR",
    skywarsStar: "skywarsStars",
    skywarsKDRatio: "skywarsKDR",
    duelsWins: "duelsWins",
    duelsWLRatio: "duelsWLR",
    skyblockLevel: "skyblockLevel"
  };

  config.minecraft ??= {};
  config.minecraft.guildRequirements ??= {};
  config.minecraft.guildRequirements.requirements ??= {};
  const oldReq = config.minecraft.guildRequirements.requirements;

  config.minecraft.guildRequirements.requirements = Object.fromEntries(
    Object.entries(
      Object.entries(REQUIREMENT_MAP).reduce(
        (requirements, [newKey, oldKey]) => {
          if (requirements[oldKey] !== undefined) {
            requirements[newKey] = requirements[oldKey];
            if (newKey !== oldKey) delete requirements[oldKey];
          }

          return requirements;
        },
        { ...oldReq }
      )
    ).filter(([, value]) => value !== -1 && value !== undefined)
  );
}

migrateConfig(config);

// Lists and these maps belong to whoever runs the bot, so the example only fills them in when they're missing entirely.
// Merging them would put removed entries back (e.g. staff users) and add requirements to auto rank rules.
const USER_OWNED_MAPS = ["customTime", "requirements"];

function isMergeable(key, value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !USER_OWNED_MAPS.includes(key);
}

function checkConfig(object, exampleObject) {
  for (const [key, value] of Object.entries(exampleObject)) {
    if (key === "messageFormat" && object[key] && object[key].length <= 2) {
      object[key] = value;
    }

    if (object[key] === undefined) {
      object[key] = value;
      Logger.configUpdateMessage(`${key}: ${JSON.stringify(value)}`);
    }

    if (isMergeable(key, value)) {
      checkConfig(object[key], exampleObject[key]);
    }
  }
}

for (const [key, value] of Object.entries(exampleConfig)) {
  if (config[key] === undefined) {
    config[key] = value;
    Logger.configUpdateMessage(`${key}: ${JSON.stringify(value)}`);
  }

  if (isMergeable(key, value)) {
    checkConfig(config[key], exampleConfig[key]);
  }
}

fs.writeFileSync("config.json", JSON.stringify(config, null, 2));
