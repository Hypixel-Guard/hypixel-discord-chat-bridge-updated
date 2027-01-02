const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { Embed } = require("./embedHandler.js");
const { fetchGuildSnapshot } = require("../minecraft/other/gexpTracker.js");

const WARNING_COLOUR = 15548997;

/** The name of whoever an entry is about, for messages. */
function describeEntry(entry) {
  return entry.username ? `**${entry.username.replace(/_/g, "\\_")}**` : `<@${entry.discordId}>`;
}

function blacklistEmbed(entry, title = "Guild Blacklist") {
  return new Embed()
    .setColor(WARNING_COLOUR)
    .setTitle(title)
    .setDescription(entry.reason)
    .addFields(
      { name: "Minecraft", value: entry.username ? entry.username.replace(/_/g, "\\_") : "Unknown", inline: true },
      { name: "Discord", value: entry.discordId ? `<@${entry.discordId}>` : "Unknown", inline: true },
      { name: "Added", value: `<t:${entry.addedAt}:f> by <@${entry.addedBy}>` }
    );
}

/** An entry with its buttons. Kick is only offered for someone who is in the guild, or when that can't be looked up. */
async function blacklistMessage(entry, title) {
  const inGuild = entry.uuid
    ? await fetchGuildSnapshot().then(
        (guild) => guild.members.some((member) => member.uuid === entry.uuid),
        () => null
      )
    : false;
  const embed = blacklistEmbed(entry, title).addFields({ name: "In the guild", value: inGuild === null ? "Couldn't check" : inGuild ? "Yes" : "No" });
  const button = (action, label, style) => new ButtonBuilder().setCustomId(`blacklist:${action}:${entry.id}`).setLabel(label).setStyle(style);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button("edit", "Edit Reason", ButtonStyle.Secondary),
        button("remove", "Remove", ButtonStyle.Secondary),
        button("kick", "Kick From Guild", ButtonStyle.Danger).setDisabled(inGuild === false)
      )
    ],
    allowedMentions: { parse: [] }
  };
}

module.exports = { WARNING_COLOUR, describeEntry, blacklistEmbed, blacklistMessage };
