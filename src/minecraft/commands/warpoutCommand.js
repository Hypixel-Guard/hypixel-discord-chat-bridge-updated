const { delay, formatError } = require("../../contracts/helperFunctions.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { getWarpoutMode } = require("../../contracts/warpoutSettings.js");
const { getUsername } = require("../../contracts/API/mowojangAPI.js");
const { readFileSync } = require("fs");

// Who gets warped when the command is used from Discord and the sender isn't linked / online.
const DISCORD_FALLBACK = "VenomSinister";

// Minecraft usernames are 1-16 letters, numbers or underscores.
const USERNAME_REGEX = /^\w{1,16}$/;

/** IGN of the Minecraft account linked to a Discord user, if any (data/linked.json is uuid -> id, but both directions are handled). */
async function linkedUsername(discordId) {
  try {
    const linked = JSON.parse(readFileSync("data/linked.json").toString());
    const uuid = linked[discordId] ?? Object.keys(linked).find((key) => String(linked[key]) === String(discordId));
    return uuid === undefined ? undefined : await getUsername(uuid);
  } catch {
    return undefined;
  }
}
class warpoutCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);
    this.name = "warpout";
    this.aliases = ["warp"];
    this.description = "Warp player out of the game";
    this.options = [];
    this.isOnCooldown = false;
  }
  /**
   * @param {string} player
   * @param {string} message
   * */
  async onCommand(player, message) {
    // Read now: the shared command object is reused by later messages while this one is still running.
    const sentFromDiscord = this.discordUserId;
    try {
      const mode = getWarpoutMode();
      // The Discord fallback chain only applies in warrior mode.
      const discordUserId = mode === "warrior" ? sentFromDiscord : null;
      if (mode === "disabled") {
        return this.send("warpouts are disabled right now, did you try asking them to leave politely?");
      }

      if (this.isOnCooldown) {
        return this.send(`${player} Command is on cooldown`);
      }

      // Filter out the empty entries that extra spaces in the message create.
      const [user] = this.getArgs(message).filter(Boolean);
      if (user === undefined) {
        throw "Please provide a username!";
      }

      // The named player must be a real Minecraft username in every mode, even warrior where it's only used in replies.
      if (!USERNAME_REGEX.test(user)) {
        throw "Invalid username.";
      }

      this.isOnCooldown = true;

      // Warpout warrior: talk as if `user` is being warped, but actually warp whoever sent the command.
      // From Discord the sender's own name isn't an IGN: try their linked account, then fall back to VenomSinister.
      const targets = [mode === "warrior" ? player : user];
      if (discordUserId) {
        const linkedName = await linkedUsername(discordUserId);
        targets.length = 0;
        if (typeof linkedName === "string" && linkedName.length > 0) targets.push(linkedName);
        if (targets.some((name) => name.toLowerCase() === DISCORD_FALLBACK.toLowerCase()) === false) targets.push(DISCORD_FALLBACK);
      }

      // Every name that goes into "/p invite" is checked too: in warrior mode that's the sender, which from Discord
      // can be a Discord display name rather than an IGN.
      const validTargets = targets.filter((name) => USERNAME_REGEX.test(name));
      if (validTargets.length === 0) {
        throw "Invalid username.";
      }
      targets.splice(0, targets.length, ...validTargets);
      let target = targets.shift();
      let giveUp;
      // Go to a normal lobby first: a party can't be warped from Limbo. (SkyBlock isn't an option,
      // Hypixel turns the bot away for using an older Minecraft version.)
      bot.chat("/lobby megawalls");
      await delay(250);
      bot.chat("/p leave");
      await delay(500);

      let warpSent = false;

      // @ts-ignore
      const warpoutListener = async (message) => {
        message = message.toString();

        if (message.includes("You cannot invite that player since they're not online.")) {
          bot.removeListener("message", warpoutListener);
          if (discordUserId) {
            clearTimeout(giveUp);
            if (targets.length > 0) {
              target = targets.shift();
              return invite();
            }
            this.isOnCooldown = false;
            return this.send("nah I don't feel like it");
          }
          this.isOnCooldown = false;
          this.send(`${user} is offline!`);
        } else if (message.includes("You cannot invite that player")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`${user} has party requests disabled!`);
        } else if (message.includes("invited") && message.includes("to the party! They have 60 seconds to accept.")) {
          this.send(`Partying ${user}...`);
        } else if (message.includes(" joined the party.")) {
          warpSent = true;
          this.send(`${user} joined the party, warping...`);
          bot.chat("/p warp");
        } else if (/^You summoned .+ to your server\.?$/m.test(message)) {
          // Hypixel: "You summoned [MVP+] Floor7Sweat to your server."
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`Successfully warped ${user}!`);
          bot.chat("/p disband");
          await delay(1500);
          bot.chat("/limbo");
        } else if (message.includes(" cannot warp from Limbo")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`${user} cannot be warped from Limbo! Disbanding party..`);
          bot.chat("/p disband");
        } else if (message.includes(" is not allowed on your server!")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`${user} is not allowed on my server! Disbanding party..`);
          bot.chat("/p leave");
          await delay(1500);
          this.send("\u00a7");
        } else if (message.includes("You are not allowed to invite players.")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`Somehow I'm not allowed to invite players? Disbanding party..`);
          bot.chat("/p disband");
          await delay(1500);
          bot.chat("/limbo");
        } else if (message.includes("You are not allowed to disband this party.")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`Somehow I'm not allowed to disband this party? Leaving party..`);
          bot.chat("/p leave");
          await delay(1500);
          bot.chat("/limbo");
        } else if (message.includes("You can't party warp into limbo!")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`Somehow I'm inside in limbo? Disbanding party..`);
          bot.chat("/p disband");
        } else if (message.includes("Couldn't find a player with that name!")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`Couldn't find a player with that name!`);
          bot.chat("/p disband");
        } else if (message.includes("You cannot party yourself!")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`I cannot party myself!`);
        } else if (message.includes("didn't warp correctly!")) {
          bot.removeListener("message", warpoutListener);
          this.isOnCooldown = false;
          this.send(`${user} didn't warp correctly! Please try again..`);
          bot.chat("/p disband");
        }
      };

      const invite = () => {
        bot.on("message", warpoutListener);
        bot.chat(`/p invite ${target} `);
        // Hypixel party invites last 60 seconds, so wait that long before giving up.
        giveUp = setTimeout(() => {
          bot.removeListener("message", warpoutListener);

          if (this.isOnCooldown === true) {
            this.send(
              warpSent
                ? `Warp sent to ${user}, but Hypixel didn't confirm it. Disbanding party..`
                : `${user} didn't accept the party invite in time.`
            );
            bot.chat("/p disband");
            bot.chat("/limbo");

            this.isOnCooldown = false;
          }
        }, 60000);
      };
      invite();
    } catch (error) {
      this.send(`${player} ${formatError(error)}`);
      this.isOnCooldown = false;
    }
  }
}

module.exports = warpoutCommand;
