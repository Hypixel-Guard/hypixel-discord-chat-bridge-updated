const { loadLinked, saveLinked, findLinkedUuid } = require("../../contracts/linkedAccounts.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { SuccessEmbed } = require("../../contracts/embedHandler.js");
const { updateRoles } = require("./updateCommand.js");

module.exports = {
  name: "force-unverify",
  description: "Unlink someone's Discord account from their Minecraft account.",
  moderatorOnly: true,
  verificationCommand: true,
  options: [
    { name: "user", description: "Discord user", type: 6, required: false },
    { name: "username", description: "Minecraft Username, for example if they left the Discord", type: 3, required: false }
  ],

  execute: async (interaction) => {
    const user = interaction.options.getUser("user");
    const typedUsername = interaction.options.getString("username");
    if (Boolean(user) === Boolean(typedUsername)) {
      throw new HypixelDiscordChatBridgeError("Please give either a Discord user or a Minecraft username.");
    }

    const linked = loadLinked();
    const uuid = user
      ? findLinkedUuid(user.id, linked)
      : await getUUID(typedUsername).catch((error) => {
          throw new HypixelDiscordChatBridgeError(`Unable to look up ${typedUsername}: ${error?.message ?? error}`);
        });
    const discordId = linked[uuid];
    if (discordId === undefined) {
      throw new HypixelDiscordChatBridgeError(`${user ? user.username : typedUsername} isn't linked to anyone.`);
    }

    saveLinked(Object.fromEntries(Object.entries(linked).filter(([, linkedId]) => linkedId !== discordId)));

    const username = await getUsername(uuid).catch(() => uuid);
    let message = `Unlinked <@${discordId}> from \`${username}\`.`;
    // The link is gone either way, so a role that can't be changed is only mentioned.
    await updateRoles({ discordId, uuid: null }).catch((error) => {
      console.error(error);
      message += `\nTheir roles couldn't be updated: ${error.message}`;
    });

    await interaction.followUp({ embeds: [new SuccessEmbed(message)] });
  }
};
