const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");
const { populateUsernames, refreshGexpHistory } = require("../../minecraft/other/gexpTracker.js");
const { Embed, ErrorEmbed, SuccessEmbed } = require("../../contracts/embedHandler.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { getActiveInactivity } = require("../../contracts/inactivity.js");
const { loadBlacklist } = require("../../contracts/guildBlacklist.js");
const { paginateLines } = require("../../contracts/gexpActivity.js");
const { loadLinked } = require("../../contracts/linkedAccounts.js");
const { runGuildAction } = require("../../contracts/guildAction.js");
const { delay } = require("../../contracts/helperFunctions.js");
const { formatting } = require("./gexpCommand.js");
const { randomUUID } = require("crypto");

const { formatMembership, formatNumber, safeUsername } = formatting;

const SESSION_DURATION_MS = 15 * 60 * 1000;
const sessions = new Map();

// Each filter keeps only matching members. Turning one on turns off its opposite, as no one can match both.
const FILTERS = {
  below: { label: "Below Requirement", opposite: "meets", matches: (row, session) => row.gexp < session.requirement },
  meets: { label: "Meets Requirement", opposite: "below", matches: (row, session) => row.gexp >= session.requirement },
  verified: { label: "Verified", opposite: "unverified", matches: (row) => row.verified },
  unverified: { label: "Unverified", opposite: "verified", matches: (row) => !row.verified },
  inactive: { label: "Inactivity Notice", matches: (row) => row.inactive },
  blacklisted: { label: "Blacklisted", matches: (row) => row.blacklisted }
};

function matchesFilters(row, session) {
  return !session.hiddenRanks.includes(row.rank) && [...session.filters].every((filter) => FILTERS[filter].matches(row, session));
}

/** Members who told staff they'd be away are left out, unless the Inactivity Notice filter asks for them. */
function filterRows(session) {
  return session.rows.filter((row) => (!row.inactive || session.filters.has("inactive")) && matchesFilters(row, session));
}

/** Who the kick commands are for: everyone shown whose name is known. */
function getKickTargets(session) {
  return filterRows(session).filter((row) => row.username);
}

function fillReason(row, session, reason) {
  const values = { gexp: formatNumber(row.gexp), requirement: formatNumber(session.requirement), username: row.username };
  return reason.replace(/\{(gexp|requirement|username)\}/g, (match, key) => values[key]);
}

function renderSession(session) {
  const rows = filterRows(session);
  const leftOut = session.rows.filter((row) => matchesFilters(row, session)).length - rows.length;
  const pages = paginateLines(
    rows.map((row, index) => {
      const marks = `${row.inactive ? " 💤" : ""}${row.blacklisted ? " ⛔" : ""}`;
      return `${index + 1}. **${safeUsername(row.username, row.uuid)}**${marks} — ${formatNumber(row.gexp)} GEXP · ${row.rank} · ${formatMembership(row.joined)}\n`;
    })
  );
  const pageCount = Math.max(pages.length, 1);
  session.page = Math.min(Math.max(session.page, 0), pageCount - 1);

  const id = (action) => `gexpcheck:${action}:${session.id}`;
  const button = (action, label, style) => new ButtonBuilder().setCustomId(id(action)).setLabel(label).setStyle(style);
  const filterButtons = Object.entries(FILTERS).map(([name, { label }]) =>
    button(name, label, session.filters.has(name) ? ButtonStyle.Success : ButtonStyle.Secondary)
  );

  const components = [
    new ActionRowBuilder().addComponents(filterButtons.slice(0, 4)),
    new ActionRowBuilder().addComponents(filterButtons.slice(4)),
    new ActionRowBuilder().addComponents(
      button("previous", "Previous", ButtonStyle.Secondary).setDisabled(session.page === 0),
      button("next", "Next", ButtonStyle.Secondary).setDisabled(session.page >= pageCount - 1),
      button("amount", "Change Amount", ButtonStyle.Primary),
      button("kick", "Create Kick Commands", ButtonStyle.Danger).setDisabled(getKickTargets(session).length === 0)
    )
  ];
  if (session.ranks.length > 0) {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(id("ranks"))
          .setPlaceholder("Hide ranks")
          .setMinValues(0)
          .setMaxValues(session.ranks.length)
          .addOptions(session.ranks.map((rank) => ({ label: `Hide ${rank}`, value: rank, default: session.hiddenRanks.includes(rank) })))
      )
    );
  }

  const embed = new Embed()
    .setTitle(`GEXP Check: ${rows.length}/${session.rows.length} members (${session.page + 1}/${pageCount})`)
    .setDescription(pages[session.page] ?? "No members match these filters.")
    .addFields(
      { name: "Weekly requirement", value: `${formatNumber(session.requirement)} GEXP`, inline: true },
      { name: "Hidden ranks", value: session.hiddenRanks.join(", ") || "None", inline: true },
      { name: "Left out", value: leftOut > 0 ? `${leftOut} on an inactivity notice` : "None", inline: true },
      { name: "Marks", value: "💤 On an inactivity notice (only listed with the Inactivity Notice filter) · ⛔ On the guild blacklist · 🆕 Joined recently" }
    );

  return { embeds: [embed], components };
}

function textModal(session, action, title, input) {
  return new ModalBuilder()
    .setCustomId(`gexpcheck:${action}:${session.id}`)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input.setCustomId("value").setStyle(TextInputStyle.Short).setRequired(true)));
}

function parseAmount(text) {
  const amount = Number(text.replace(/[,\s]/g, ""));
  if (!Number.isInteger(amount) || amount < 1) {
    throw new HypixelDiscordChatBridgeError(`"${text}" isn't a whole number above 0.`);
  }

  return amount;
}

async function kickAll(interaction, session) {
  const kicks = session.kicks;
  if (!kicks) {
    throw new HypixelDiscordChatBridgeError("These kick commands were already used. Create them again if needed.");
  }

  // Cleared first, so pressing the button twice doesn't run them twice.
  session.kicks = null;
  await interaction.update({ components: [] });

  const failed = [];
  let attempted = 0;
  let failedInARow = 0;
  for (const { username, reason } of kicks) {
    attempted++;
    try {
      await runGuildAction("kick", username, reason);
      failedInARow = 0;
    } catch (error) {
      failed.push(`**${safeUsername(username)}**: ${error.message}`);
      // Three in a row means something is wrong, like a missing permission, rather than one odd member.
      if (++failedInARow === 3) break;
    }
    await delay(500);
  }

  let summary = `Kicked ${attempted - failed.length} of ${kicks.length} members.`;
  if (failed.length > 0) summary += `\n\n**Not kicked:**\n${failed.join("\n")}`;
  if (attempted < kicks.length) summary += `\n\nStopped after 3 failures in a row, so the last ${kicks.length - attempted} weren't tried.`;
  const embed = failed.length > 0 ? new ErrorEmbed(summary.slice(0, 4000)).setAuthor({ name: "Some kicks didn't work" }) : new SuccessEmbed(summary);
  await interaction.editReply({ embeds: [embed] });
}

module.exports = {
  name: "gexpcheck",
  description: "Members under a set amount of weekly GEXP, with filters and kick commands.",
  moderatorOnly: true,
  requiresBot: true,
  componentPrefix: "gexpcheck",
  options: [
    {
      type: 4,
      name: "amount",
      description: "Weekly GEXP requirement",
      min_value: 1,
      required: true
    }
  ],

  execute: async (interaction) => {
    const { guild, history } = await refreshGexpHistory();
    await populateUsernames(guild.members, history);

    const linked = loadLinked();
    const inactivity = getActiveInactivity();
    const blacklist = loadBlacklist();
    const botUuid = bot.player.uuid.replaceAll("-", "");
    const rows = guild.members
      // Neither of them can be kicked by the bot.
      .filter((member) => member.uuid !== botUuid && member.rank !== "Guild Master")
      .map((member) => ({
        uuid: member.uuid,
        username: history.members[member.uuid]?.username,
        rank: member.rank,
        joined: Number(member.joined),
        gexp: Object.values(member.expHistory ?? {}).reduce((total, gexp) => total + gexp, 0),
        verified: Object.hasOwn(linked, member.uuid),
        inactive: Object.hasOwn(inactivity, member.uuid),
        blacklisted: blacklist.some((entry) => entry.uuid === member.uuid || (entry.discordId && entry.discordId === linked[member.uuid]))
      }))
      .sort((a, b) => a.gexp - b.gexp);

    const session = {
      id: randomUUID(),
      requirement: interaction.options.getInteger("amount"),
      filters: new Set(["below"]),
      hiddenRanks: [],
      ranks: [...(guild.ranks ?? [])].sort((a, b) => b.priority - a.priority).map((rank) => rank.name),
      kicks: null,
      page: 0,
      rows
    };
    sessions.set(session.id, session);
    setTimeout(() => sessions.delete(session.id), SESSION_DURATION_MS).unref();

    await interaction.editReply(renderSession(session));
  },

  describeComponent(interaction) {
    const [, action, id] = interaction.customId.split(":");
    const kicks = sessions.get(id)?.kicks;
    if (action !== "run" || !kicks) return undefined;

    return { name: "/gexpcheck kick all (button)", input: kicks.map(({ username }) => username).join(", ") };
  },

  async handleComponent(interaction, isModerator) {
    if (!isModerator) {
      throw new HypixelDiscordChatBridgeError("You don't have permission to use this.");
    }

    const [, action, id] = interaction.customId.split(":");
    const session = sessions.get(id);
    if (!session) {
      throw new HypixelDiscordChatBridgeError("This GEXP check has expired. Run /gexpcheck again.");
    }

    const submitted = interaction.isModalSubmit?.() ? interaction.fields.getTextInputValue("value") : null;
    if (action === "run") {
      return kickAll(interaction, session);
    }

    if (action === "kick") {
      if (submitted === null) {
        const input = new TextInputBuilder().setLabel("Can use {gexp}, {requirement} and {username}").setPlaceholder("Inactive: {gexp}/{requirement} GEXP").setMaxLength(150);
        return interaction.showModal(textModal(session, "kick", "Reason for kicking", input));
      }

      session.kicks = getKickTargets(session).map((row) => ({ username: row.username, reason: fillReason(row, session, submitted) }));
      const commands = session.kicks.map(({ username, reason }) => `/g kick ${username} ${reason}`).join("\n");
      return interaction.reply({
        embeds: [new Embed().setDescription(`${session.kicks.length} kick commands are in the file. Nobody has been kicked yet.`)],
        files: [new AttachmentBuilder(Buffer.from(commands), { name: "kick-commands.txt" })],
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`gexpcheck:run:${session.id}`).setLabel(`Kick All ${session.kicks.length} Now`).setStyle(ButtonStyle.Danger)
          )
        ],
        ephemeral: true
      });
    }

    if (action === "amount") {
      if (submitted === null) {
        return interaction.showModal(textModal(session, "amount", "Change the weekly requirement", new TextInputBuilder().setLabel("Weekly GEXP").setValue(String(session.requirement))));
      }
      session.requirement = parseAmount(submitted);
    } else if (action === "ranks") {
      session.hiddenRanks = interaction.values;
    } else if (action === "previous") {
      session.page -= 1;
    } else if (action === "next") {
      session.page += 1;
    } else if (session.filters.has(action)) {
      session.filters.delete(action);
    } else {
      session.filters.add(action);
      session.filters.delete(FILTERS[action].opposite);
    }

    if (action !== "previous" && action !== "next") session.page = 0;
    await interaction.update(renderSession(session));
  }
};
