const { addToGuildBlacklist, findBlacklisted, getBlacklistEntry, removeFromGuildBlacklist, setBlacklistReason } = require("../../contracts/guildBlacklist.js");
const { ActionRowBuilder, ApplicationCommandOptionType, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const { loadLinked, findLinkedUuid } = require("../../contracts/linkedAccounts.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { blacklistMessage, describeEntry } = require("../../contracts/blacklistEmbed.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");
const { runGuildAction } = require("../../contracts/guildAction.js");

const MAX_REASON_LENGTH = 1000;

const WHO = [
  { name: "username", description: "Minecraft username", type: ApplicationCommandOptionType.String },
  { name: "user", description: "Discord user", type: ApplicationCommandOptionType.User }
];

/** Both accounts of the person meant. Whichever wasn't given is filled in from the linked accounts. */
async function resolvePerson(interaction) {
  const typedUsername = interaction.options.getString("username");
  let discordId = interaction.options.getUser("user")?.id ?? null;
  if (!typedUsername && !discordId) {
    throw new HypixelDiscordChatBridgeError("Please give a Minecraft username, a Discord user, or both.");
  }

  const linked = loadLinked();
  let uuid = null;
  if (typedUsername) {
    uuid = await getUUID(typedUsername).catch((error) => {
      throw new HypixelDiscordChatBridgeError(`Unable to look up ${typedUsername}: ${error?.message ?? error}`);
    });
  }
  uuid ??= findLinkedUuid(discordId, linked) ?? null;
  discordId ??= linked[uuid] ?? null;

  const username = uuid ? await getUsername(uuid).catch(() => typedUsername ?? uuid) : null;
  return { uuid, username, discordId };
}

function findEntry(person) {
  const entry = findBlacklisted(person);
  if (!entry) throw new HypixelDiscordChatBridgeError("They aren't on the guild blacklist.");
  return entry;
}

function reasonModal(action, entry, title, value) {
  const input = new TextInputBuilder()
    .setCustomId("reason")
    .setLabel("Reason")
    .setRequired(true)
    .setMaxLength(action === "kick" ? 200 : MAX_REASON_LENGTH)
    .setStyle(action === "kick" ? TextInputStyle.Short : TextInputStyle.Paragraph);
  if (value) input.setValue(value);

  return new ModalBuilder()
    .setCustomId(`blacklist:${action}:${entry.id}`)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

module.exports = {
  name: "blacklist",
  description: "People who aren't welcome in the guild. Staff are warned when they ask to join.",
  moderatorOnly: true,
  componentPrefix: "blacklist",
  options: [
    {
      name: "add",
      description: "Add someone to the guild blacklist",
      type: ApplicationCommandOptionType.Subcommand,
      options: [{ name: "reason", description: "Why they're blacklisted", type: ApplicationCommandOptionType.String, max_length: MAX_REASON_LENGTH, required: true }, ...WHO]
    },
    { name: "remove", description: "Take someone off the guild blacklist", type: ApplicationCommandOptionType.Subcommand, options: WHO },
    { name: "get", description: "Look someone up on the guild blacklist", type: ApplicationCommandOptionType.Subcommand, options: WHO }
  ],

  execute: async (interaction) => {
    const person = await resolvePerson(interaction);

    switch (interaction.options.getSubcommand()) {
      case "add": {
        if (findBlacklisted(person)) {
          throw new HypixelDiscordChatBridgeError("They're already on the guild blacklist. Use /blacklist get to change the reason.");
        }

        const entry = addToGuildBlacklist({ ...person, reason: interaction.options.getString("reason"), addedBy: interaction.user.id });
        await interaction.followUp(await blacklistMessage(entry, "Added to the Guild Blacklist"));
        break;
      }

      case "remove": {
        const entry = findEntry(person);
        removeFromGuildBlacklist(entry.id);
        await interaction.followUp({ embeds: [new SuccessEmbed(`Removed ${describeEntry(entry)} from the guild blacklist.\n**Reason they were on it:** ${entry.reason}`)] });
        break;
      }

      case "get":
        await interaction.followUp(await blacklistMessage(findEntry(person)));
        break;
    }
  },

  /** What to write in the staff log for a button or form, or undefined for ones that don't change anything. */
  describeComponent(interaction) {
    const [, action, id] = interaction.customId.split(":");
    const changesSomething = action === "remove" || interaction.isModalSubmit?.();
    if (!changesSomething) return undefined;

    const entry = getBlacklistEntry(id);
    const reason = interaction.isModalSubmit?.() ? `reason: ${interaction.fields.getTextInputValue("reason")}` : "";
    return { name: `Guild blacklist ${action} (button)`, input: `${entry?.username ?? entry?.discordId ?? "unknown"} ${reason}`.trim() };
  },

  async handleComponent(interaction, isModerator) {
    if (!isModerator) {
      throw new HypixelDiscordChatBridgeError("You don't have permission to use the guild blacklist.");
    }

    const [, action, id] = interaction.customId.split(":");
    const entry = getBlacklistEntry(id);
    if (!entry) {
      throw new HypixelDiscordChatBridgeError("They aren't on the guild blacklist anymore.");
    }

    const submitted = interaction.isModalSubmit?.() ? interaction.fields.getTextInputValue("reason") : null;
    if (action === "edit" && submitted === null) {
      return interaction.showModal(reasonModal("edit", entry, "Edit blacklist reason", entry.reason));
    }
    if (action === "kick" && submitted === null) {
      return interaction.showModal(reasonModal("kick", entry, "Kick from the guild"));
    }

    await interaction.deferReply({ ephemeral: true });
    if (action === "view") {
      await interaction.editReply(await blacklistMessage(entry));
    } else if (action === "edit") {
      const updated = setBlacklistReason(id, submitted);
      await interaction.editReply(await blacklistMessage(updated, "Reason Updated"));
    } else if (action === "remove") {
      removeFromGuildBlacklist(id);
      await interaction.editReply({ embeds: [new SuccessEmbed(`Removed ${describeEntry(entry)} from the guild blacklist.\n**Reason they were on it:** ${entry.reason}`)] });
    } else if (action === "kick") {
      // Their name may have changed since they were added.
      const username = await getUsername(entry.uuid).catch(() => entry.username);
      await runGuildAction("kick", username, submitted);
      await interaction.editReply({ embeds: [new SuccessEmbed(`Kicked **${username}** from the guild.`)] });
    }
  }
};
