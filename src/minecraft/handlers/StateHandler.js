const eventHandler = require("../../contracts/EventHandler.js");

// Reconnects after 5s, then 10s, 20s and so on, up to a minute between attempts.
const FIRST_DELAY_MS = 5000;
const MAX_DELAY_MS = 60000;
const STABLE_AFTER_MS = 60000;

class StateHandler extends eventHandler {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super();

    this.minecraft = minecraft;
    this.failedAttempts = 0;
  }

  registerEvents(bot) {
    this.bot = bot;

    this.bot.on("login", (...args) => this.onLogin(...args));
    this.bot.on("end", (...args) => this.onEnd(...args));
    this.bot.on("kicked", (...args) => this.onKicked(...args));
  }

  onLogin() {
    console.minecraft("Client ready, logged in as " + this.bot.username);

    // Being kicked straight after logging in still counts as a failed attempt, so only a login that lasts resets the delay.
    clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.failedAttempts = 0;
    }, STABLE_AFTER_MS);
  }

  onEnd(reason) {
    clearTimeout(this.stableTimer);
    if (this.stopped || reason === "restart") {
      return;
    }

    const loginDelay = Math.min(FIRST_DELAY_MS * 2 ** this.failedAttempts, MAX_DELAY_MS);
    this.failedAttempts++;
    console.warn(`Minecraft bot has disconnected! Attempting reconnect in ${loginDelay / 1000} seconds`);

    this.reconnectTimer = setTimeout(() => this.minecraft.connect(), loginDelay);
  }

  /** Cancels a reconnect that is still waiting, as /restart connects by itself. */
  stop() {
    this.stopped = true;
    clearTimeout(this.stableTimer);
    clearTimeout(this.reconnectTimer);
  }

  onKicked(reason) {
    console.warn(`Minecraft bot has been kicked from the server for "${reason}"`);
  }
}

module.exports = StateHandler;
