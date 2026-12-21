// Staff-controlled mode for !warpout, set with /warpoutwarrior.
// "warrior"  = !warpout only ever warps the sender (while replying as if it warped the named player)
// "disabled" = !warpout is turned off
// "normal"   = !warpout warps the named player as usual

const { existsSync, readFileSync, writeFileSync } = require("fs");

const FILE = "data/warpoutWarrior.json";
const MODES = ["warrior", "disabled", "normal"];

function getWarpoutMode() {
  if (existsSync(FILE) === false) {
    return "disabled";
  }

  try {
    const data = JSON.parse(readFileSync(FILE).toString());
    if (MODES.includes(data.mode)) {
      return data.mode;
    }
    // Older versions stored { enabled: boolean }.
    return data.enabled === true ? "warrior" : "disabled";
  } catch {
    return "disabled";
  }
}

function setWarpoutMode(mode) {
  if (MODES.includes(mode) === false) {
    throw new Error(`Invalid warpout mode: ${mode}`);
  }

  writeFileSync(FILE, JSON.stringify({ mode }, null, 2));
}

module.exports = { getWarpoutMode, setWarpoutMode, MODES };
