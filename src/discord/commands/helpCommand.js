const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { Embed, FOOTER } = require("../../contracts/embedHandler.js");
const { getCommands, getMinecraftCommands, describeCommand, buildFields } = require("./infoCommand.js");
const config = require("../../../config.json");

module.exports = {
  name: "help",
  description: "Shows help menu.",
  options: [
    {
      name: "command",
      description: "Get information about a specific command",
      type: 3,
      required: false
    }
  ],

  execute: async (interaction) => {
    const commandName = interaction.options.getString("command") || undefined;
    const { discordCommands, minecraftCommands } = getCommands(interaction.client.commands);

    if (commandName === undefined) {
      const helpMenu = new Embed()
        .setColor(0x0099ff)
        .setTitle("Hypixel Discord Chat Bridge Commands")
        .setDescription("`()` = **required** argument, `[]` = **optional** argument\n`u` = Minecraft Username")
        .addFields(...buildFields("**Minecraft**: ", minecraftCommands), { name: "​", value: "​" }, ...buildFields("**Discord**: ", discordCommands))
        .setFooter(FOOTER);

      await interaction.followUp({ embeds: [helpMenu] });
    } else {
      const minecraftCommand = getMinecraftCommands().find((command) => command.name === commandName || command.aliases?.includes(commandName));

      const type = minecraftCommand ? "minecraft" : "discord";

      const command = interaction.client.commands.map(describeCommand).find((command) => command.name === commandName) ?? minecraftCommand;
      if (command === undefined) {
        throw new HypixelDiscordChatBridgeError(`Command ${commandName} not found.`);
      }

      const description = `${
        command.aliases
          ? `\nAliases: ${command.aliases
              .map((aliase) => {
                return `\`${config.minecraft.bot.prefix}${aliase}\``;
              })
              .join(", ")}\n\n`
          : ""
      }${command.description}\n\n${
        command.options
          ?.map(({ name, required, description }) => {
            const optionString = required ? `(${name})` : `[${name}]`;
            return `\`${optionString}\`: ${description}\n`;
          })
          .join("") || ""
      }`;

      const embed = new Embed()
        .setTitle(`**${type === "discord" ? "/" : config.minecraft.bot.prefix}${command.name}**`)
        .setDescription(description + "\n")
        .setFooter({ text: `${FOOTER.text} · () = required, [] = optional` });

      await interaction.followUp({ embeds: [embed] });
    }
  }
};
