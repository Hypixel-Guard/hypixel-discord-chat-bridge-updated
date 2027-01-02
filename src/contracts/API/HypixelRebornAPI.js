const HypixelAPIReborn = require("hypixel-api-reborn");
const { passPlayer } = require("../fetchedStats.js");
const config = require("../../../config.json");

const hypixel = new HypixelAPIReborn.Client(config.minecraft.API.hypixelAPIkey, {
  cache: true
});

// Every lookup goes through here, so the daily stats can use what commands and auto rank fetched.
const getPlayer = hypixel.getPlayer.bind(hypixel);
// @ts-ignore
hypixel.getPlayer = async (...args) => {
  const player = await getPlayer(...args);
  passPlayer(player);
  return player;
};

module.exports = hypixel;
