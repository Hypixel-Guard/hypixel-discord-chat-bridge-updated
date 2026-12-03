const minecraftCommand = require("../../contracts/minecraftCommand.js");
const { formatError } = require("../../contracts/helperFunctions.js");
const { uploadImage } = require("../../contracts/API/imgurAPI.js");
const { resolveUsernameOrUUID } = require("../../contracts/API/mowojangAPI.js");
const { renderDunk } = require("../../contracts/dunkGif.js");
const { attachmentToken, toMinecraft } = require("../../contracts/imgprev/bridgeMedia.js");
const { AttachmentBuilder } = require("discord.js");

// Lines in src/minecraft/constants/dunkMessages.json, where {name} is replaced with the player being dunked on.
const MESSAGES = require("../constants/dunkMessages.json");

// Minecraft usernames are 1-16 letters, numbers or underscores.
const USERNAME_REGEX = /^\w{1,16}$/;

class DunkCommand extends minecraftCommand {
  /** @param {import("minecraft-protocol").Client} minecraft */
  constructor(minecraft) {
    super(minecraft);

    this.name = "dunk";
    this.aliases = [];
    this.description = "LeBron dunks on someone, wearing their skin.";
    this.options = [
      {
        name: "username",
        description: "Minecraft username",
        required: true
      }
    ];
    this.cooldownSeconds = 20;
    this.skipCooldownWithoutArgs = true;
    this.isRendering = false;
  }

  /**
   * @param {string} player
   * @param {string} message
   * */
  async onCommand(player, message) {
    if (this.isRendering) {
      return this.send("Still working on the last dunk, try again in a moment.");
    }

    try {
      // Filter out the empty entries that extra spaces in the message create.
      const [target] = this.getArgs(message).filter(Boolean);
      if (target === undefined) {
        throw "You must provide someone to dunk on!";
      }

      if (!USERNAME_REGEX.test(target)) {
        throw "Invalid username.";
      }

      this.isRendering = true;
      // Use the name as Mojang has it, so the capitalisation is right.
      const { username, uuid } = await resolveUsernameOrUUID(target);
      const gif = await renderDunk(uuid, username);

      const sent = await uploadImage(/** @type {any} */ (new AttachmentBuilder(gif, { name: `dunk_${username}.gif` })));
      if (!sent) {
        throw "Couldn't send the dunk to Discord. Please try again later.";
      }

      const text = MESSAGES[Math.floor(Math.random() * MESSAGES.length)].replace("{name}", username);

      // Put the uploaded GIF's ImgPrev token in the Minecraft line, so players with the mod can see the dunk too.
      // Discord already has the GIF, so it is relayed the plain text only (otherwise the token comes back as a second copy).
      const attachment = sent[0]?.attachments.first();
      const token = toMinecraft() && attachment ? attachmentToken(attachment) : null;
      if (token) {
        this.send(`${text} ${token}`, 5, false, text);
      } else {
        this.send(text);
      }
    } catch (error) {
      // Our own messages are strings. Anything else (network errors etc.) gets a plain message and is logged.
      if (typeof error === "string") {
        this.send(formatError(error));
      } else {
        console.error(error);
        this.send(formatError("Something went wrong while making the dunk. Please try again later."));
      }
    } finally {
      this.isRendering = false;
    }
  }
}

module.exports = DunkCommand;
