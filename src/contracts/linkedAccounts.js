// Reads and writes data/linked.json: { [uuid]: discordId }

const HypixelDiscordChatBridgeError = require("./errorHandler.js");
const { existsSync, readFileSync, writeFileSync } = require("fs");

const FILE = "data/linked.json";

function loadLinked() {
  if (!existsSync(FILE)) {
    throw new HypixelDiscordChatBridgeError("The linked data file does not exist. Please contact an administrator.");
  }

  let linked;
  try {
    linked = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    linked = null;
  }

  if (!linked || typeof linked !== "object" || Array.isArray(linked)) {
    throw new HypixelDiscordChatBridgeError("The linked data file is malformed. Please contact an administrator.");
  }

  return linked;
}

function saveLinked(linked) {
  writeFileSync(FILE, JSON.stringify(linked, null, 2));
}

/** The Minecraft uuid linked to a Discord user, if any. */
function findLinkedUuid(discordId, linked = loadLinked()) {
  return Object.keys(linked).find((uuid) => linked[uuid] === discordId);
}

module.exports = { loadLinked, saveLinked, findLinkedUuid };
