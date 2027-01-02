const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { ErrorEmbed, SuccessEmbed } = require("../../contracts/embedHandler.js");
// eslint-disable-next-line no-unused-vars
const { CommandInteraction } = require("discord.js");
const config = require("../../../config.json");
const { isLinkedMember, isGuildMember, isVerifiedMember } = require("../../contracts/verificaiton.js");
const { isStaffCommand, formatInput, logStaffAction } = require("../../contracts/staffCommandLog.js");
const { recordGuildJoinSource } = require("../../contracts/guildJoinAttribution.js");
const { getSuggestions } = require("../../contracts/guildSuggestions.js");
const { recordCommandUse } = require("../../contracts/commandStats.js");

function extractJoinRequestUsername(interaction) {
  if (interaction.customId.startsWith("joinRequestAccept:")) {
    const fromId = interaction.customId.slice("joinRequestAccept:".length).trim();
    if (/^[A-Za-z0-9_]{1,16}$/.test(fromId)) {
      return fromId;
    }
  }

  const embed = interaction?.message?.embeds?.[0];
  const rawText = embed?.title ?? embed?.author?.name ?? embed?.description ?? "";
  const cleaned = rawText.replace(/\\_/g, "_").replace(/[*~`]/g, "").trim();

  const requestMatch = cleaned.match(/([A-Za-z0-9_]{1,16})\s+has\s+requested/i);
  if (requestMatch) {
    return requestMatch[1];
  }

  const firstWord = cleaned.split(/\s+/)[0]?.replace(/^[^A-Za-z0-9_]+|[^A-Za-z0-9_]+$/g, "");
  if (firstWord && /^[A-Za-z0-9_]{1,16}$/.test(firstWord)) {
    return firstWord;
  }

  return undefined;
}

module.exports = {
  name: "interactionCreate",
  /**
   * @param {CommandInteraction} interaction
   */
  async execute(interaction) {
    // Set when this interaction is a staff action that should be written to the logging channel.
    let staffLog = null;
    try {
      if (interaction.isChatInputCommand()) {
        const memberRoles = interaction.member.roles.cache.map((role) => role.id);
        const command = interaction.client.commands.get(interaction.commandName);
        if (command === undefined) {
          return;
        }

        if (isStaffCommand(command)) {
          staffLog = { name: `/${interaction.commandName}`, input: formatInput(interaction), status: "success" };
        }

        console.discord(`${interaction.user.username} - [${interaction.commandName}]`);
        await interaction.deferReply({ ephemeral: command.publicReply !== true }).catch(() => {});
        if (memberRoles.some((role) => config.discord.commands.blacklistRoles.includes(role))) {
          throw new HypixelDiscordChatBridgeError("You are blacklisted from the bot.");
        }

        if (command.verificationCommand === true && config.verification.enabled === false) {
          throw new HypixelDiscordChatBridgeError("Verification is disabled.");
        }

        if (command.channelsCommand === true && config.statsChannels.enabled === false) {
          throw new HypixelDiscordChatBridgeError("Channel Stats is disabled.");
        }

        if (command.moderatorOnly === true && isModerator(interaction) === false) {
          throw new HypixelDiscordChatBridgeError("You don't have permission to use this command.");
        }

        if (command.verifiedOnly === true && isVerifiedMember(interaction) === false) {
          throw new HypixelDiscordChatBridgeError("You don't have permission to use this command.");
        }

        if (command.guildOnly === true && isGuildMember(interaction) === false) {
          throw new HypixelDiscordChatBridgeError("You don't have permission to use this command.");
        }

        if (command.linkedOnly === true && isLinkedMember(interaction) === false) {
          throw new HypixelDiscordChatBridgeError("You are not linked to a Minecraft account.");
        }

        if (command.requiresBot === true && isBotOnline() === false) {
          throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
        }

        // Counted once every permission check has passed, so refused attempts don't count.
        recordCommandUse("discord", interaction.commandName);
        await command.execute(interaction);
      } else if (interaction.isAutocomplete?.()) {
        const command = interaction.client.commands.get(interaction.commandName);
        const allowed = command !== undefined && (command.moderatorOnly !== true || isModerator(interaction));
        // Suggestions are only a help, so if they fail the name can still be typed out.
        await interaction.respond(allowed ? await getSuggestions(interaction).catch(() => []) : []).catch(() => {});
      } else if (interaction.isButton() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.()) {
        // Buttons, menus and forms that belong to a command have a customId starting with its componentPrefix.
        const componentCommand = [...interaction.client.commands.values()].find(
          (command) => command.componentPrefix && interaction.customId.startsWith(`${command.componentPrefix}:`)
        );
        if (componentCommand) {
          const action = componentCommand.describeComponent?.(interaction);
          if (action) {
            staffLog = { ...action, status: "success" };
          }

          await componentCommand.handleComponent(interaction, isModerator(interaction));
          return;
        }

        const isJoinRequestAccept =
          interaction.customId === "joinRequestAccept" || interaction.customId.startsWith("joinRequestAccept:");

        if (isJoinRequestAccept) {
          const requestUsername = extractJoinRequestUsername(interaction);
          staffLog = {
            name: "Accept join request (button)",
            input: requestUsername ?? interaction?.message?.embeds?.[0]?.description ?? "Unknown request",
            status: "success"
          };
        }

        await interaction.deferReply({ ephemeral: true }).catch(() => {});
        if (!isJoinRequestAccept) return;

        if (isModerator(interaction) === false) {
          throw new HypixelDiscordChatBridgeError("You don't have permission to accept join requests.");
        }

        if (isBotOnline() === false) {
          throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
        }

        const username = extractJoinRequestUsername(interaction);
        if (!username) throw new HypixelDiscordChatBridgeError("Something is missing");
        bot.chat(`/g accept ${username}`);
        recordGuildJoinSource(username, { discordId: interaction.user.id, discordName: interaction.user.username, method: "accepted their join request (Discord button)" });
        const embed = new SuccessEmbed(`Successfully accepted **${username}** into the guild.`);

        await interaction.followUp({ embeds: [embed] });
      }
    } catch (error) {
      if (staffLog) {
        staffLog.status = error instanceof HypixelDiscordChatBridgeError ? "failed" : "error";
        staffLog.error = error;
      }

      console.error(error);
      const errrorMessage = error instanceof HypixelDiscordChatBridgeError ? "" : "Please try again later. The error has been sent to the Developers.\n\n";

      const errorEmbed = new ErrorEmbed(`${errrorMessage}\`\`\`${error}\`\`\``);
      if (interaction.replied || interaction.deferred) {
        await interaction.editReply({ embeds: [errorEmbed] });
      } else {
        await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
      }

      if (error instanceof HypixelDiscordChatBridgeError === false) {
        const username = interaction.user.username ?? interaction.user.tag ?? "Unknown";
        const commandOptions = JSON.stringify(interaction.options?.data) ?? "Unknown";
        const commandName = interaction.commandName ?? "Unknown";
        const errorStack = error.stack ?? error ?? "Unknown";
        const userID = interaction.user.id ?? "Unknown";

        const errorLog = new ErrorEmbed(
          `Command: \`${commandName}\`\nOptions: \`${commandOptions}\`\nUser ID: \`${userID}\`\nUser: \`${username}\`\n\`\`\`${errorStack}\`\`\``
        );
        await interaction.client.channels.cache
          .get(config.discord.channels.loggingChannel)
          ?.send({ content: `<@&${config.discord.commands.commandRole}>`, embeds: [errorLog] })
          .catch((error) => console.error(error));
      }
    } finally {
      if (staffLog) {
        await logStaffAction(interaction, staffLog);
      }
    }
  }
};

function isBotOnline() {
  if (bot === undefined || bot._client.chat === undefined) {
    return false;
  }

  return true;
}

function isModerator(interaction) {
  const user = interaction.member;
  const userRoles = user.roles.cache.map((role) => role.id);

  if (config.discord.commands.checkPerms === true && !(userRoles.includes(config.discord.commands.commandRole) || config.discord.commands.users.includes(user.id))) {
    return false;
  }

  return true;
}