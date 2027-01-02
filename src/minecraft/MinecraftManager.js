const CommunicationBridge = require("../contracts/CommunicationBridge.js");
const { replaceVariables } = require("../contracts/helperFunctions.js");
const StateHandler = require("./handlers/StateHandler.js");
const ErrorHandler = require("./handlers/ErrorHandler.js");
const ChatHandler = require("./handlers/ChatHandler.js");
const CommandHandler = require("./CommandHandler.js");
const { refreshGuildMemberCount } = require("./other/guildCapacityMonitor.js");
const { startGexpTracking } = require("./other/gexpTracker.js");
const { startGexpWeeklyReport } = require("./other/gexpWeeklyReport.js");
const { startCompetitions } = require("./other/competitionRunner.js");
const { startStatTracking } = require("./other/statTracker.js");
const { refreshStaffData, startWebsiteExport } = require("./other/websiteExport.js");
const config = require("../../config.json");
const { cleanText } = require("../contracts/filter.js");
const { suppressRepeatNotice } = require("../contracts/repeatNotice.js");
const { isStaffDiscordMessage } = require("../contracts/staff.js");
const mineflayer = require("mineflayer");

class MinecraftManager extends CommunicationBridge {
  constructor(app) {
    super();

    this.app = app;

    this.stateHandler = new StateHandler(this);
    this.errorHandler = new ErrorHandler(this);
    this.chatHandler = new ChatHandler(this, new CommandHandler(this));
  }

  stop() {
    this.stateHandler.stop();
    this.bot?.end("restart");
  }

  connect() {
    global.bot = this.createBotConnection();
    this.bot = bot;

    this.errorHandler.registerEvents(this.bot);
    this.stateHandler.registerEvents(this.bot);
    this.chatHandler.registerEvents(this.bot);

    // The bot is a new one after every reconnect, so the websocket is fed from here.
    this.bot.on("message", (message) => this.app.web.broadcast(message));

    this.bot.on("login", () => {
      console.log("Minecraft bot is ready!");
      require("./other/eventNotifier.js");
      require("./other/skyblockNotifier.js");
      require("./other/alphaPlayerCountTracker.js");
    });

    this.bot.once("spawn", () => {
      refreshGuildMemberCount().catch((error) => console.error(`Unable to cache the guild member count: ${error.message}`));
      startGexpTracking();
      startGexpWeeklyReport();
      startWebsiteExport();
      startStatTracking();
      startCompetitions(refreshStaffData);
    });
  }

  createBotConnection() {
    return mineflayer.createBot({
      host: "mc.hypixel.net",
      port: 25565,
      auth: "microsoft",
      version: "1.8.9",
      viewDistance: "tiny",
      chatLengthLimit: 256,
      profilesFolder: "./auth-cache"
    });
  }

  async onBroadcast({ channel, username, message, replyingTo, discord }) {
    console.broadcast(`${username}: ${message}`, "Minecraft");
    if (this.bot.player === undefined) {
      return;
    }

    if (channel === config.discord.channels.debugChannel && config.discord.channels.debugMode === true) {
      return this.bot.chat(message);
    }

    if (config.discord.other.stripEmojisFromUsernames) {
      try {
        username = username.replace(/:[\w\-_]+:/g, "");
      } catch (error) {
        // Do nothing
      }
    }

    const officer = channel === config.discord.channels.officerChannel;
    const commandUsername = username;
    const commandMessage = message;
    const isCommand = this.chatHandler.isCommand(message);
    if (isCommand) {
      suppressRepeatNotice(600);
    }

    message = cleanText(message);
    username = cleanText(username);

    message = replaceVariables(config.minecraft.bot.messageFormat, { username, message });

    const chat = officer ? "/oc" : "/gc";

    if (replyingTo) {
      message = message.replace(username, `${username} replying to ${replyingTo}`);
    }

    let successfullySent = false;
    const messageListener = (receivedMessage) => {
      receivedMessage = receivedMessage.toString();

      if (receivedMessage.trim().includes(message.trim()) && (this.chatHandler.isGuildMessage(receivedMessage) || this.chatHandler.isOfficerMessage(receivedMessage))) {
        bot.removeListener("message", messageListener);
        successfullySent = true;
      }
    };

    bot.on("message", messageListener);
    this.bot.chat(`${chat} ${message}`);

    setTimeout(() => {
      bot.removeListener("message", messageListener);

      if (isCommand) {
        try {
          this.chatHandler.command.handle(commandUsername, commandMessage, officer, isStaffDiscordMessage(discord), discord?.author?.id ?? null);
        } catch (error) {
          console.error(error);
        }
      }

      if (successfullySent === true) {
        return;
      }

      discord.react("❌");
    }, 500);
  }
}

module.exports = MinecraftManager;
