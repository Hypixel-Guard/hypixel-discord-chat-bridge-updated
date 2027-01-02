const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { replaceVariables } = require("../../contracts/helperFunctions.js");
const { Embed } = require("../../contracts/embedHandler.js");
const config = require("../../../config.json");
const fs = require("fs");

const FIELD_LIMIT = 1024;

function buildFields(title, list) {
  const chunks = [];
  let current = "";
  for (const line of list.split("\n").filter(Boolean)) {
    if (current.length + line.length + 1 > FIELD_LIMIT) {
      chunks.push(current);
      current = "";
    }
    current += `${line}\n`;
  }
  if (current) chunks.push(current);

  return chunks.map((value, index) => ({
    name: index === 0 ? title : "​",
    value,
    inline: true
  }));
}

function formatOptions(name, required) {
  return replaceVariables(required ? ` ({${name}})` : ` [{${name}}]`, { username: "u" })
    .replaceAll("{", "")
    .replaceAll("}", "");
}

function getMinecraftCommands() {
  return (
    fs
      .readdirSync("./src/minecraft/commands")
      .filter((file) => file.endsWith(".js"))
      .map((file) => require(`../../minecraft/commands/${file}`))
      // Skip fully commented-out command files (they export an empty object)
      .filter((CommandClass) => typeof CommandClass === "function")
      .map((CommandClass) => new CommandClass())
  );
}

/** Commands are either plain objects or a SlashCommandBuilder in `data`; this gives the name, description and options of both. */
function describeCommand(command) {
  return command.data?.toJSON ? command.data.toJSON() : command;
}

function getCommands(commands) {
  const discordCommands = commands
    .map((command) => {
      const { name, options } = describeCommand(command);
      const optionsString = options?.map(({ name, required }) => formatOptions(name, required)).join("");
      return `- \`${name}${optionsString ? optionsString : ""}\`\n`;
    })
    .join("");

  const minecraftCommands = getMinecraftCommands()
    .map((command) => {
      const optionsString = command.options?.map(({ name, required }) => formatOptions(name, required)).join("");

      return `- \`${command.name}${optionsString ?? ""}\`\n`;
    })
    .join("");

  return { discordCommands, minecraftCommands };
}

module.exports = {
  name: "info",
  description: "Shows information about the bot.",
  requiresBot: true,
  getCommands,
  getMinecraftCommands,
  describeCommand,
  buildFields,
  execute: async (interaction) => {
    if (bot === undefined || bot._client.chat === undefined) {
      throw new HypixelDiscordChatBridgeError("Bot doesn't seem to be connected to Hypixel. Please try again.");
    }

    const { discordCommands, minecraftCommands } = getCommands(interaction.client.commands);

    const infoEmbed = new Embed().setTitle("Hypixel Bridge Bot Commands").addFields(
      ...buildFields("**Minecraft Commands**: ", minecraftCommands),
      ...buildFields("**Discord Commands**: ", discordCommands),
      { name: "\u200B", value: "\u200B" },
      {
        name: "**Minecraft Information**:",
        value: `Bot Username: \`${bot.username}\`\nPrefix: \`${config.minecraft.bot.prefix}\`\nSkyBlock Events: \`${
          config.minecraft.skyblockEventsNotifications.enabled ? "enabled" : "disabled"
        }\`\nAuto Accept: \`${config.minecraft.guildRequirements.autoAccept ? "enabled" : "disabled"}\`\nUptime: Online since <t:${Math.floor(
          (Date.now() - client.uptime) / 1000
        )}:R>\nVersion: \`${require("../../../package.json").version}\`\n`,
        inline: true
      },
      {
        name: `**Discord Information**`,
        value: `Guild Channel: ${config.discord.channels.guildChatChannel ? `<#${config.discord.channels.guildChatChannel}>` : "None"}\nOfficer Channel: ${
          config.discord.channels.officerChannel ? `<#${config.discord.channels.officerChannel}>` : "None"
        }\nGuild Logs Channel: ${config.discord.channels.loggingChannel ? `<#${config.discord.channels.loggingChannel}>` : "None"}\nDebugging Channel: ${
          config.discord.channels.debugChannel ? `<#${config.discord.channels.debugChannel}>` : "None"
        }\nCommand Role: <@&${config.discord.commands.commandRole}>\nMessage Mode: \`${
          config.discord.other.messageMode
        }\`\nFilter: \`${config.discord.other.filterMessages ? "enabled" : "disabled"}\`\nJoin Messages: \`${
          config.discord.other.joinMessage ? "enabled" : "disabled"
        }\``,
        inline: true
      }
    );
    await interaction.followUp({ embeds: [infoEmbed] });
  }
};
