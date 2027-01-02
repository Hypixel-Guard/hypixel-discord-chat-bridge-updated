const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { Embed, SuccessEmbed } = require("../../contracts/embedHandler.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const { addInactivityByStaff, endInactivity, getActiveInactivity, describeExpiry } = require("../../contracts/inactivity.js");
const ms = require("ms");

async function resolvePlayer(username) {
  try {
    const uuid = await getUUID(username);
    return { uuid, username: await getUsername(uuid).catch(() => username) };
  } catch {
    throw new HypixelDiscordChatBridgeError(`Couldn't find a Minecraft player called \`${username}\`.`);
  }
}

module.exports = {
  name: "manage-inactivity",
  description: "Staff: add, remove or list inactivity notices for guild members.",
  moderatorOnly: true,
  options: [
    {
      name: "add",
      description: "Put a member on an inactivity notice (no time = indefinite).",
      type: 1,
      options: [
        { name: "username", description: "Minecraft username", type: 3, required: true },
        { name: "time", description: "How long, e.g. 3d, 2w. Leave empty for indefinite.", type: 3, required: false },
        { name: "reason", description: "Why they're inactive", type: 3, required: false }
      ]
    },
    {
      name: "remove",
      description: "End a member's inactivity notice.",
      type: 1,
      options: [{ name: "username", description: "Minecraft username", type: 3, required: true }]
    },
    {
      name: "list",
      description: "Show everyone currently on an inactivity notice.",
      type: 1
    }
  ],

  execute: async (interaction) => {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "list") {
      const active = Object.entries(getActiveInactivity());
      const lines = await Promise.all(
        active.map(async ([uuid, entry]) => {
          const username = await getUsername(uuid).catch(() => uuid);
          return `• **${username.replace(/_/g, "\\_")}** — ${describeExpiry(entry)} · ${entry.reason ?? "None"}`;
        })
      );

      const embed = new Embed()
        .setTitle(`Inactivity notices (${active.length})`)
        .setDescription((lines.join("\n") || "Nobody is on an inactivity notice.").slice(0, 4000));
      return await interaction.followUp({ embeds: [embed] });
    }

    const { uuid, username } = await resolvePlayer(interaction.options.getString("username"));

    if (subcommand === "remove") {
      if (!endInactivity(uuid)) {
        throw new HypixelDiscordChatBridgeError(`**${username}** isn't on an inactivity notice.`);
      }
      return await interaction.followUp({ embeds: [new SuccessEmbed(`Removed **${username}**'s inactivity notice.`)] });
    }

    // add
    const timeInput = interaction.options.getString("time");
    let expire = null;
    if (timeInput) {
      const seconds = Math.floor(ms(timeInput) / 1000);
      if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new HypixelDiscordChatBridgeError("Please enter a valid time, like `3d` or `2w`, or leave it empty for indefinite.");
      }
      expire = Math.floor(Date.now() / 1000) + seconds;
    }

    const description = await addInactivityByStaff({ uuid, username, expire, reason: interaction.options.getString("reason"), staffId: interaction.user.id });
    await interaction.followUp({ embeds: [new SuccessEmbed(description)] });
  }
};
