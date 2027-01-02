// Runs a guild command in Minecraft and waits for Hypixel's answer, so staff see what really happened.

const HypixelDiscordChatBridgeError = require("./errorHandler.js");

const TIMEOUT_MS = 5000;
const MAX_COMMAND_LENGTH = 256;

// `done` is the ChatHandler check that recognises the message Hypixel sends when it worked.
const ACTIONS = {
  kick: { command: (username, reason) => `/g kick ${username} ${reason}`, done: ["isKickMessage"] },
  promote: { command: (username) => `/g promote ${username}`, done: ["isPromotionMessage"] },
  demote: { command: (username) => `/g demote ${username}`, done: ["isDemotionMessage"] },
  setRank: { command: (username, rank) => `/g setrank ${username} ${rank}`, done: ["isPromotionMessage", "isDemotionMessage"] },
  mute: { command: (username, time) => `/g mute ${username} ${time}`, done: ["isUserMuteMessage"] },
  unmute: { command: (username) => `/g unmute ${username}`, done: ["isUserUnmuteMessage"] },
  invite: { command: (username) => `/g invite ${username}`, done: ["isOnlineInvite", "isOfflineInvite"] },
  // "/g mute everyone" mutes guild chat, which Hypixel words differently and without a name.
  muteGuild: { command: (username, time) => `/g mute everyone ${time}`, done: ["isGuildMuteMessage"], unnamed: true },
  unmuteGuild: { command: () => "/g unmute everyone", done: ["isGuildUnmuteMessage"], unnamed: true }
};

const REFUSALS = [
  "isNoPermission",
  "isNotInGuild",
  "isPlayerNotFound",
  "isLowestRank",
  "isAlreadyHasRank",
  "isSetrankFail",
  "isFailedInvite",
  "isAlreadyMuted",
  "isCannotMuteMoreThanOneMonth",
  "isIncorrectUsage",
  "isTooFast"
];

function check(names, message) {
  // Loaded here because ChatHandler itself loads some of the Discord commands.
  const handler = require("../minecraft/handlers/ChatHandler.js").prototype;
  return names.some((name) => handler[name](message));
}

/** Hypixel's message without the dashed lines around it. */
function clean(message) {
  return message.replace(/-{5,}/g, "").replace(/\s+/g, " ").trim();
}

function waitForAnswer({ command, done, unnamed }, username) {
  return new Promise((resolve, reject) => {
    const name = new RegExp(`\\b${username}\\b`, "i");

    const finish = (settle, value) => {
      clearTimeout(timer);
      bot.removeListener("message", listener);
      settle(value);
    };
    const listener = (event) => {
      const message = event.toString();
      if (check(done, message) && (unnamed || name.test(message))) {
        finish(resolve, clean(message));
      } else if (check(REFUSALS, message) || message.startsWith("This player is not muted")) {
        finish(reject, new HypixelDiscordChatBridgeError(`Hypixel said: ${clean(message)}`));
      }
    };
    const timer = setTimeout(
      () => finish(reject, new HypixelDiscordChatBridgeError("Hypixel didn't answer, so this may not have worked. Check in-game before trying again.")),
      TIMEOUT_MS
    );

    bot.on("message", listener);
    bot.chat(command);
  });
}

// Most refusals don't name the player, so only one command waits for an answer at a time.
let queue = Promise.resolve();

/**
 * @param {keyof typeof ACTIONS} action
 * @param {string} username
 * @param {string} [detail] - The kick reason, rank or mute time.
 * @returns {Promise<string>} Hypixel's confirmation. Rejects with the reason if Hypixel refused or didn't answer.
 */
async function runGuildAction(action, username, detail = "") {
  if (/^\w{1,16}$/.test(username) === false) {
    throw new HypixelDiscordChatBridgeError(`"${username}" isn't a valid Minecraft username.`);
  }

  const { command: build, ...rest } = ACTIONS[action];
  const command = build(username, detail.replace(/\s+/g, " ").trim());
  if (command.length > MAX_COMMAND_LENGTH) {
    throw new HypixelDiscordChatBridgeError(`That's ${command.length - MAX_COMMAND_LENGTH} characters too long for Minecraft chat.`);
  }

  const answer = queue.then(() => {
    if (typeof bot === "undefined" || !bot?._client?.chat) {
      throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
    }
    return waitForAnswer({ command, ...rest }, username);
  });
  queue = answer.catch(() => {});

  return answer;
}

module.exports = { runGuildAction };
