const { Collection } = require("discord.js");
const { cleanText } = require("../contracts/filter.js");
const config = require("../../config.json");
const axios = require("axios");
const { isBlacklisted, isPlayerBlacklisted } = require("../contracts/commandBlacklist.js");
const { recordCommandUse } = require("../contracts/commandStats.js");
const fs = require("fs");

// Cooldown shared by every command in a group, in seconds. A command can also set `this.cooldownSeconds`
// for a cooldown of its own on top of the group's.
const GROUP_COOLDOWNS = {
  chance: 10,
  joke: 30
};

/**
 * A view of `command` for a single use. Commands are shared by everyone, so who used it and in which chat has to be kept
 * per use, or a second use would redirect the first one's reply. Anything else it sets, like a cooldown, stays shared.
 */
function forUse(command, context) {
  return new Proxy(command, {
    get: (target, key, receiver) => (Object.hasOwn(context, key) ? context[key] : Reflect.get(target, key, receiver)),
    set: (target, key, value) => Reflect.set(Object.hasOwn(context, key) ? context : target, key, value)
  });
}

class CommandHandler {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    this.minecraft = minecraft;
    this.prefix = config.minecraft.bot.prefix;
    this.commands = new Collection();
    this.cooldowns = new Map();
    const commandFiles = fs.readdirSync("./src/minecraft/commands").filter((file) => file.endsWith(".js"));
    for (const file of commandFiles) {
      const CommandClass = require(`./commands/${file}`);
      // Skip fully commented-out command files (they export an empty object)
      if (typeof CommandClass !== "function") continue;
      const command = new CommandClass(minecraft);
      this.commands.set(command.name, command);
    }
  }

  /**
   * Returns true if the command is still cooling down, otherwise starts its cooldowns. They are shared by
   * all players. Only the first blocked attempt during each cooldown gets a reply.
   */
  isOnCooldown(command) {
    const timers = [
      [`group:${command.group}`, GROUP_COOLDOWNS[command.group]],
      [`command:${command.name}`, command.cooldownSeconds]
    ].filter(([, seconds]) => seconds);

    const now = Date.now();
    // If both are running, report the one that ends last.
    const [blocking] = timers
      .map(([key]) => this.cooldowns.get(key))
      .filter((cooldown) => cooldown && now < cooldown.until)
      .sort((a, b) => b.until - a.until);

    if (blocking) {
      if (!blocking.warned) {
        blocking.warned = true;
        command.send(`${this.prefix}${command.name} is on cooldown, wait ${Math.ceil((blocking.until - now) / 1000)}s.`);
      }
      return true;
    }

    for (const [key, seconds] of timers) {
      this.cooldowns.set(key, { until: now + seconds * 1000, warned: false });
    }
    return false;
  }

  handle(player, message, officer, staff = false, discordUserId = null) {
    if (message.startsWith(this.prefix)) {
      if (config.minecraft.commands.normal === false) {
        return;
      }
      const args = message.slice(this.prefix.length).trim().split(/ +/);
      const commandName = args.shift().toLowerCase();
      const sharedCommand = this.commands.get(commandName) ?? this.commands.find((cmd) => cmd.aliases && cmd.aliases.includes(commandName));
      if (sharedCommand === undefined) {
        return;
      }
      const command = forUse(sharedCommand, {
        officer,
        // Staff (and anyone in officer chat) skip cooldowns, and their uses don't start one for others.
        staff: staff || officer,
        // Set when the command was typed in Discord rather than in-game.
        discordUserId
      });
      // From Discord, `player` is a display name, which could be anyone's Minecraft name. The Discord id is exact.
      const blacklistCheck = discordUserId ? Promise.resolve(isBlacklisted(discordUserId)) : isPlayerBlacklisted(player);
      const use = blacklistCheck.then((blocked) => {
        if (blocked) {
          console.minecraft(`${player} - [${command.name}] blocked (command blacklist)`);
          return;
        }
        console.minecraft(`${player} - [${command.name}] ${message}`);
        // Some commands only reply with a usage error without arguments, which shouldn't cost a cooldown.
        const usageErrorOnly = command.skipCooldownWithoutArgs === true && args.length === 0;
        if (!command.staff && !usageErrorOnly && this.isOnCooldown(command)) {
          return;
        }
        recordCommandUse("minecraft", command.name);
        return command.onCommand(player, message);
      });
      use.catch((error) => console.error(error));
    } else if (message.startsWith("-") && message.startsWith("- ") === false) {
      if (config.minecraft.commands.soopy === false || message.at(1) === "-") {
        return;
      }
      
      const command = message.slice(1).split(" ")[0];
      
      // Check if the command is disabled
      if (config.minecraft.commands.soopyDisabled && config.minecraft.commands.soopyDisabled.includes(command)) {
        const chat = officer ? "oc" : "gc";
	if (command == "define") {
	  bot.chat(`/${chat} [SOOPY V2] ${player} is too lazy to use a dictionary!`);
	} else {
          bot.chat(`/${chat} [SOOPY V2] Command '${command}' is disabled`);
        }
	return;
      }
      
      if (isNaN(parseInt(command.replace(/[^-()\d/*+.]/g, ""))) === false) {
        return;
      }
      
      const chat = officer ? "oc" : "gc";
      bot.chat(`/${chat} [SOOPY V2] ${cleanText(message)}`);
      console.minecraft(`${player} - [${command}] ${message}`);
      // Soopy commands are counted as "-name" so they're easy to tell apart from the bot's own.
      recordCommandUse("minecraft", `-${command}`);
      
      (async () => {
        try {
          const query = `user=${encodeURIComponent(player)}&cmd=${encodeURIComponent(message.slice(1))}`;
          const response = await axios.get(`https://soopy.dev/api/guildBot/runCommand?${query}`);
          if (response?.data?.msg === undefined) {
            return bot.chat(`/${chat} [SOOPY V2] An error occured while running the command`);
          }
          bot.chat(`/${chat} [SOOPY V2] ${cleanText(response.data.msg)}`);
        } catch (e) {
          bot.chat(`/${chat} [SOOPY V2] ${e.cause ?? e.message ?? "Unknown error"}`);
        }
      })();
    }
  }
}

module.exports = CommandHandler;
