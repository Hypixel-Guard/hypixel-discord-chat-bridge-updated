const { Embed } = require("../../contracts/embedHandler.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { runAutoGuildRank } = require("../other/autoGuildRank.js");

const MAX_LINES = 40;

function listLines(lines) {
  if (lines.length <= MAX_LINES) return lines.join("\n");
  return [...lines.slice(0, MAX_LINES), `…and ${lines.length - MAX_LINES} more`].join("\n");
}

module.exports = {
  name: "autorank",
  description: "Runs auto rank now. Preview by default; set apply to True to promote and demote for real.",
  moderatorOnly: true,
  requiresBot: true,
  options: [
    {
      name: "apply",
      description: "Actually promote and demote (default: False, only shows what would change)",
      type: 5,
      required: false
    }
  ],

  execute: async (interaction) => {
    const apply = interaction.options.getBoolean("apply") ?? false;
    await interaction.editReply({ content: `Checking guild members${apply ? "" : " (preview)"}... this can take a few minutes.` });

    let result;
    try {
      result = await runAutoGuildRank({ dryRun: !apply });
    } catch (error) {
      throw new HypixelDiscordChatBridgeError(error?.message ?? String(error));
    }

    const promoted = result.changes.filter((change) => change.action === "promote");
    const demoted = result.changes.filter((change) => change.action === "demote");
    const format = (change) => `**${change.username}** (${change.rank}) · ${change.rule}`;

    const sections = [
      `Checked **${result.checked}** members. ${apply ? "Changes confirmed by Hypixel were logged." : "Preview only, nothing was changed. Run with `apply:True` to make these changes."}`,
      `**${apply ? "Promoted" : "Would promote"} (${promoted.length})**\n${listLines(promoted.map(format)) || "Nobody"}`,
      `**${apply ? "Demoted" : "Would demote"} (${demoted.length})**\n${listLines(demoted.map(format)) || "Nobody"}`
    ];
    if (result.failed.length > 0) sections.push(`**Couldn't change (${result.failed.length})**\n${listLines(result.failed)}`);
    if (result.skipped.length > 0) sections.push(`**Skipped (${result.skipped.length})**\n${listLines(result.skipped)}`);
    if (result.errors.length > 0) sections.push(`**Couldn't check (${result.errors.length})**\n${listLines(result.errors)}`);

    const embed = new Embed().setTitle(apply ? "Auto rank: done" : "Auto rank: preview").setDescription(sections.join("\n\n").slice(0, 4096));

    await interaction.editReply({ content: "", embeds: [embed] });
  }
};
