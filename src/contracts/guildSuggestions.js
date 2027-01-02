// Suggestions while typing a slash command: guild members for "username" options and guild ranks for "rank" options.

const { fetchGuildSnapshot, readHistory } = require("../minecraft/other/gexpTracker.js");

const MAX_SUGGESTIONS = 25;

async function getNames(optionName) {
  const guild = await fetchGuildSnapshot();
  if (optionName === "rank") {
    return [...(guild.ranks ?? [])].sort((a, b) => a.priority - b.priority).map((rank) => rank.name);
  }

  // GEXP tracking already stores everyone's name, so nothing has to be looked up while someone types.
  const { members } = readHistory();
  return guild.members
    .map((member) => members[member.uuid]?.username)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

/** @param {import("discord.js").AutocompleteInteraction} interaction */
async function getSuggestions(interaction) {
  const { name, value } = interaction.options.getFocused(true);
  const typed = value.toLowerCase();
  const names = (await getNames(name)).filter((option) => option.toLowerCase().includes(typed));

  // Names starting with what was typed come first.
  const startsWith = (option) => option.toLowerCase().startsWith(typed);
  return [...names.filter(startsWith), ...names.filter((option) => !startsWith(option))]
    .slice(0, MAX_SUGGESTIONS)
    .map((option) => ({ name: option, value: option }));
}

module.exports = { getSuggestions };
