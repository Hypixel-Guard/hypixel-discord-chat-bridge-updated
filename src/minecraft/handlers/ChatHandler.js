const { checkRequirements, generateEmbed } = require("../../discord/commands/requirementsCommand.js");
const { replaceAllRanks, replaceVariables, replaceVariablesEscaped } = require("../../contracts/helperFunctions.js");
const { findMentions, resolveMentions, isBlockedSender } = require("../../contracts/mentions.js");
const { isPingBlocked } = require("../../contracts/pingBlock.js");
const { consumeRelayOverride } = require("../../contracts/relayOverrides.js");
const { isRepeatNoticeSuppressed } = require("../../contracts/repeatNotice.js");
const { isStaffGuildRank } = require("../../contracts/staff.js");
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const updateCommand = require("../../discord/commands/updateCommand.js");
const { checkGuildCapacity } = require("../other/guildCapacityMonitor.js");
const { takeGuildJoinSource } = require("../../contracts/guildJoinAttribution.js");
const { parseRankChange, recordGuildEvent } = require("../../contracts/guildHistory.js");
const { lookUpJoinSource } = require("../other/guildLogLookup.js");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hypixel = require("../../contracts/API/HypixelRebornAPI.js");
const { getUUID } = require("../../contracts/API/mowojangAPI.js");
const eventHandler = require("../../contracts/EventHandler.js");
const { isUuid } = require("../../../API/utils/uuid.js");
const { findBlacklisted } = require("../../contracts/guildBlacklist.js");
const { blacklistEmbed } = require("../../contracts/blacklistEmbed.js");
const { loadLinked } = require("../../contracts/linkedAccounts.js");
const messages = require("../../../messages.json");
const config = require("../../../config.json");
const { readFileSync } = require("fs");

class StateHandler extends eventHandler {
  constructor(minecraft, command, discord) {
    super();
    this.minecraft = minecraft;
    this.discord = discord;
    this.command = command;
  }

  registerEvents(bot) {
    this.bot = bot;
    this.bot.on("message", (message) => this.onMessage(message));
  }

  async onMessage(event) {
    const message = event.toString();
    const colouredMessage = event.toMotd();

    // NOTE: fixes "100/100❤     100/100✎ Mana" spam in the debug channel
    if (message.includes("✎ Mana") && message.includes("❤") && message.includes("/")) {
      return;
    }

    if (config.discord.channels.debugMode === true) {
      this.minecraft.broadcastMessage({
        fullMessage: colouredMessage,
        message: message,
        chat: "debugChannel"
      });
    }

    if (this.isLobbyJoinMessage(message) && config.discord.other.autoLimbo === true) {
      return bot.chat("/limbo");
    }

    if (this.isRequestMessage(message)) {
      const username = replaceAllRanks(
        message.split("has requested to join the Guild!")[0].replaceAll("-----------------------------------------------------\n", "")
      ).trim();
      const embeds = [{ color: 2067276, description: replaceVariablesEscaped(messages.requestMessage, { username }) }];
      const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`joinRequestAccept:${username}`).setLabel("Accept Request").setStyle(ButtonStyle.Success)
      );
      const logMessage = await client.channels.cache.get(`${config.discord.channels.loggingChannel}`).send({ embeds, components: [buttons] });

      const { entry: blacklisted, checked: blacklistChecked } = await this.checkBlacklist(username);
      if (blacklisted) {
        embeds.push(blacklistEmbed(blacklisted, "⚠️ This player is on the guild blacklist"));
        buttons.addComponents(new ButtonBuilder().setCustomId(`blacklist:view:${blacklisted.id}`).setLabel("View Blacklist").setStyle(ButtonStyle.Danger));
        await logMessage.edit({ embeds, components: [buttons] });
        bot.chat(`/oc [WARNING!] ${username} is blacklisted: ${blacklisted.reason.replace(/\s+/g, " ")}`.slice(0, 256));
        await delay(1000);
      }

      if (config.minecraft.guildRequirements.enabled) {
        const data = await this.tryToCheckRequirements(username);
        if (data === null) {
          bot.chat(`/oc Couldn't check ${username}'s requirements, please check them by hand`);
          embeds.push({ color: 15548997, description: "Couldn't check this player's requirements, as their stats couldn't be loaded. Try `/requirements` in a few minutes." });
          await logMessage.edit({ embeds });
          return;
        }

        bot.chat(`/oc ${data.username} ${data.passed ? "meets" : "Doesn't meet"} Requirements. More info in the guild logs channel`);
        await delay(1000);
        if (data.passed && config.minecraft.guildRequirements.autoAccept && blacklistChecked && !blacklisted) bot.chat(`/guild accept ${username}`);
        const embed = generateEmbed(data);
        await logMessage.edit({ embeds: [...embeds, embed] });
        await client.channels.cache.get(`${config.discord.channels.officerChannel}`).send({ embeds: [embed] });
      }
    }

    if (this.isLoginMessage(message)) {
      if (config.discord.other.joinMessage === true) {
        const username = message.split(">")[1].trim().split("joined.")[0].trim();
        return this.minecraft.broadcastPlayerToggle({
          fullMessage: colouredMessage,
          username: username,
          message: replaceVariablesEscaped(messages.loginMessage, { username }),
          color: 2067276,
          channel: "Guild"
        });
      }
    }

    if (this.isLogoutMessage(message)) {
      if (config.discord.other.joinMessage === true) {
        const username = message.split(">")[1].trim().split("left.")[0].trim();
        return this.minecraft.broadcastPlayerToggle({
          fullMessage: colouredMessage,
          username: username,
          message: replaceVariablesEscaped(messages.logoutMessage, { username }),
          color: 15548997,
          channel: "Guild"
        });
      }
    }

    if (this.isJoinMessage(message)) {
      const username = this.getUsernameFromEventMessage(message);
      const joinedAt = Date.now();
      setTimeout(() => this.tryToUpdateUser(username), 15000);
      setTimeout(() => {
        checkGuildCapacity().catch((error) => console.error(`Unable to check guild capacity: ${error.message}`));
      }, 2000);

      await delay(1000);
      bot.chat(`/gc ${replaceVariables(messages.guildJoinMessage, { prefix: config.minecraft.bot.prefix })}`);

      const broadcastMessage = {
        message: replaceVariablesEscaped(messages.joinMessage, { username }),
        title: `Member Joined`,
        icon: `https://mc-heads.net/avatar/${username}`,
        color: 2067276
      };

      // The staff log also says who let them in: remembered if it was done through the bot,
      // otherwise read from Hypixel's guild log once it has recorded the join.
      const logJoin = async () => {
        let addedBy;
        let by = null;
        const source = takeGuildJoinSource(username);
        if (source) {
          by = `@${source.discordName}`;
          addedBy = `Added by: <@${source.discordId}> (${source.discordName}), who ${source.method}`;
        } else {
          await delay(4000);
          try {
            const entry = await lookUpJoinSource(username);
            by = entry?.actor ?? null;
            addedBy = entry
              ? `Added by: ${entry.actor.replace(/_/g, "\\_")} (in-game: "${entry.actor} ${entry.action}", ${entry.time})`
              : "Added by: unknown (not found in the guild log)";
          } catch (error) {
            addedBy = `Added by: unknown (${error.message})`;
          }
        }

        recordGuildEvent({ type: "join", username, at: joinedAt, by });
        return this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, message: `${broadcastMessage.message}\n${addedBy}`, channel: "Logger" });
      };

      return [
        logJoin().catch((error) => console.error(`Unable to log guild join: ${error.message}`)),
        this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, channel: "Guild" })
      ];
    }

    if (this.isLeaveMessage(message)) {
      const username = this.getUsernameFromEventMessage(message);
      recordGuildEvent({ type: "leave", username });
      setTimeout(() => this.tryToUpdateUser(username), 15000);

      const broadcastMessage = {
        message: replaceVariablesEscaped(messages.leaveMessage, { username }),
        title: `Member Left`,
        icon: `https://mc-heads.net/avatar/${username}`,
        color: 15548997
      };

      return [
        this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, channel: "Logger" }),
        this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, channel: "Guild" })
      ];
    }

    if (this.isKickMessage(message)) {
      const username = this.getUsernameFromEventMessage(message);
      setTimeout(() => this.tryToUpdateUser(username), 15000);

      const broadcastMessage = {
        message: replaceVariablesEscaped(messages.kickMessage, { username }),
        title: `Member Kicked`,
        icon: `https://mc-heads.net/avatar/${username}`,
        color: 15548997
      };

      // Hypixel's message reads "[RANK] Player was kicked from the guild by [RANK] Staff!"
      const kickedBy = message.match(/was kicked from the guild by (?:\[[^\]]+\] )?([A-Za-z0-9_]{1,16})/)?.[1] ?? "unknown";
      recordGuildEvent({ type: "kick", username, by: kickedBy === "unknown" ? null : kickedBy });

      return [
        this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, message: `${broadcastMessage.message}\nKicked by: ${kickedBy.replace(/_/g, "\\_")}`, channel: "Logger" }),
        this.minecraft.broadcastHeadedEmbed({ ...broadcastMessage, channel: "Guild" })
      ];
    }

    if (this.isPromotionMessage(message)) {
      const username = this.getUsernameFromEventMessage(message);
      recordGuildEvent({ type: "promote", username, ...parseRankChange(message) });
      const rank = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(" to ")
        .pop()
        .trim();

      setTimeout(() => this.tryToUpdateUser(username), 15000);

      const broadcastMessage = {
        message: replaceVariablesEscaped(messages.promotionMessage, {
          username,
          rank
        }),
        title: `Member Promoted`,
        icon: `https://mc-heads.net/avatar/${username}`,
        color: 2067276
      };

      return [
        this.minecraft.broadcastCleanEmbed({ ...broadcastMessage, channel: "Guild" }),
        this.minecraft.broadcastCleanEmbed({ ...broadcastMessage, channel: "Logger" })
      ];
    }

    if (this.isDemotionMessage(message)) {
      const username = this.getUsernameFromEventMessage(message);
      recordGuildEvent({ type: "demote", username, ...parseRankChange(message) });
      const rank = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(" to ")
        .pop()
        .trim();
      setTimeout(() => this.tryToUpdateUser(username), 15000);

      const broadcastMessage = {
        message: replaceVariablesEscaped(messages.demotionMessage, {
          username,
          rank
        }),
        title: `Member Demoted`,
        icon: `https://mc-heads.net/avatar/${username}`,
        color: 15548997
      };

      return [
        this.minecraft.broadcastCleanEmbed({ ...broadcastMessage, channel: "Guild" }),
        this.minecraft.broadcastCleanEmbed({ ...broadcastMessage, channel: "Logger" })
      ];
    }

    if (this.isCannotMuteMoreThanOneMonth(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: messages.cannotMuteMoreThanOneMonthMessage,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isBlockedMessage(message)) {
      const blockedMsg = message.match(/".+"/g)[0].slice(1, -1);
      return this.minecraft.broadcastCleanEmbed({
        message: replaceVariablesEscaped(messages.messageBlockedByHypixel, {
          message: blockedMsg
        }),
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isRepeatMessage(message)) {
      if (isRepeatNoticeSuppressed()) {
        return;
      }

      return client.channels.cache.get(config.discord.channels.guildChatChannel).send({
        embeds: [
          {
            color: 15548997,
            description: messages.repeatMessage
          }
        ]
      });
    }

    if (this.isNoPermission(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: messages.noPermissionMessage,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isMuted(message)) {
      const formattedMessage = message.split(" ").slice(1).join(" ");
      this.minecraft.broadcastHeadedEmbed({
        message: formattedMessage.charAt(0).toUpperCase() + formattedMessage.slice(1),

        title: `Bot is currently muted for a Major Chat infraction.`,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isIncorrectUsage(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: message.split("'").join("`"),
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isAlreadyBlacklistedMessage(message)) {
      return this.minecraft.broadcastHeadedEmbed({
        message: messages.alreadyBlacklistedMessage,
        title: `Ignore List`,
        color: 2067276,
        channel: "Guild"
      });
    }

    if (this.isBlacklistMessage(message)) {
      const username = message.split(" ")[1];

      return [
        this.minecraft.broadcastHeadedEmbed({
          message: replaceVariablesEscaped(messages.blacklistMessage, {
            username
          }),
          title: `Ignore List`,
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastHeadedEmbed({
          message: replaceVariablesEscaped(messages.blacklistMessage, {
            username
          }),
          title: `Ignore List`,
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isBlacklistRemovedMessage(message)) {
      const username = message.split(" ")[1];
      return [
        this.minecraft.broadcastHeadedEmbed({
          message: replaceVariablesEscaped(messages.blacklistRemoveMessage, {
            username
          }),
          title: `Ignore List`,
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastHeadedEmbed({
          message: replaceVariablesEscaped(messages.blacklistRemoveMessage, {
            username
          }),
          title: `Ignore List`,
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isOnlineInvite(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[2];
      return [
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.onlineInvite, { username }),
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.onlineInvite, { username }),
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isOfflineInvite(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[6]
        .match(/\w+/g)[0];
      return [
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.offlineInvite, { username }),
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.offlineInvite, { username }),
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isFailedInvite(message)) {
      return [
        this.minecraft.broadcastCleanEmbed({
          message: message.replace(/\[(.*?)\]/g, "").trim(),
          color: 15548997,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: message.replace(/\[(.*?)\]/g, "").trim(),
          color: 15548997,
          channel: "Logger"
        })
      ];
    }

    if (this.isGuildMuteMessage(message)) {
      const time = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[7];
      return [
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.guildMuteMessage, { time }),
          color: 15548997,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.guildMuteMessage, { time }),
          color: 15548997,
          channel: "Logger"
        })
      ];
    }

    if (this.isGuildUnmuteMessage(message)) {
      return [
        this.minecraft.broadcastCleanEmbed({
          message: messages.guildUnmuteMessage,
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: messages.guildUnmuteMessage,
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isUserMuteMessage(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[3]
        .replace(/[^\w]+/g, "");
      const time = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[5];
      return [
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.userMuteMessage, {
            username,
            time
          }),
          color: 15548997,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.userMuteMessage, {
            username,
            time
          }),
          color: 15548997,
          channel: "Logger"
        })
      ];
    }

    if (this.isUserUnmuteMessage(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[3];
      return [
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.userUnmuteMessage, {
            username
          }),
          color: 2067276,
          channel: "Guild"
        }),
        this.minecraft.broadcastCleanEmbed({
          message: replaceVariablesEscaped(messages.userUnmuteMessage, {
            username
          }),
          color: 2067276,
          channel: "Logger"
        })
      ];
    }

    if (this.isSetrankFail(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: messages.setrankFailMessage,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isGuildQuestCompletion(message)) {
      this.minecraft.broadcastHeadedEmbed({
        title: "Guild Quest Completion",
        message: message,
        color: 15844367,
        channel: "Guild"
      });
    }

    if (this.isAlreadyMuted(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: messages.alreadyMutedMessage,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isNotInGuild(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(" ")[0];
      return this.minecraft.broadcastCleanEmbed({
        message: replaceVariablesEscaped(messages.notInGuildMessage, {
          username
        }),
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isLowestRank(message)) {
      const username = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(" ")[0];
      return this.minecraft.broadcastCleanEmbed({
        message: replaceVariablesEscaped(messages.lowestRankMessage, {
          username
        }),
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isAlreadyHasRank(message)) {
      return this.minecraft.broadcastCleanEmbed({
        message: messages.alreadyHasRankMessage,
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isTooFast(message)) {
      return console.warn(message);
    }

    if (this.isPlayerNotFound(message)) {
      const username = message.split(" ")[8].slice(1, -1);
      return this.minecraft.broadcastCleanEmbed({
        message: replaceVariablesEscaped(messages.playerNotFoundMessage, {
          username
        }),
        color: 15548997,
        channel: "Guild"
      });
    }

    if (this.isGuildLevelUpMessage(message)) {
      const level = message
        .replace(/\[(.*?)\]/g, "")
        .trim()
        .split(/ +/g)[5];
      return this.minecraft.broadcastCleanEmbed({
        message: replaceVariablesEscaped(messages.guildLevelUpMessage, { level }),
        color: 16766720,
        channel: "Guild"
      });
    }

    // When a chat message mentions Discord, Hypixel appends its "Please be mindful of Discord links..."
    // warning to the same packet on a new line. Only the chat line itself should be parsed and relayed.
    const chatLine = message.split("\n")[0];
    const colouredChatLine = colouredMessage.split("\n")[0];

    const regex =
      config.discord.other.messageMode === "minecraft"
        ? /^(?<chatType>§[0-9a-fA-F](Guild|Officer)) > (?<rank>§[0-9a-fA-F](?:\[.*?\])?)?\s*(?<username>[^§\s]+)\s*(?:(?<guildRank>§[0-9a-fA-F](?:\[.*?\])?))?\s*§f: (?<message>.*)/
        : // Guild and officer chat only; party chat isn't relayed.
          /^(?<chatType>Guild|Officer) > (?:(?:\[(?<rank>[^\]]+)\] )?(?:(?<username>\w+)(?: \[(?<guildRank>[^\]]+)\])?: )?)?(?<message>.+)$/;

    const match = (config.discord.other.messageMode === "minecraft" ? colouredChatLine : chatLine).match(regex);

    if (!match) {
      return;
    }

    // Commands that split a long reply across several chat messages register how the bot's own
    // echoes should reach Discord: the first chunk carries the full text, the rest are skipped.
    let relayMessage = match.groups.message;
    let forceRelay = false;
    if (match.groups.username === this.bot.username) {
      const override = consumeRelayOverride(match.groups.message.replace(/§[0-9a-fk-or]/g, ""));
      if (override === null) {
        return;
      }

      if (override !== undefined) {
        relayMessage = override;
        forceRelay = true;
      }
    }

    // Only the bot relays Discord messages, so "name: text" typed by a player is ordinary chat.
    const isRelayed = match.groups.username === this.bot.username && this.isDiscordMessage(match.groups.message);
    if (forceRelay || isRelayed === false) {
      const { chatType, rank, username, guildRank = "[Member]" } = match.groups;
      if (relayMessage.includes("replying to") && username === this.bot.username) {
        return;
      }

      this.minecraft.broadcastMessage({
        fullMessage: forceRelay ? colouredChatLine.replace(match.groups.message, relayMessage) : colouredChatLine,
        chat: chatType,
        chatType,
        username,
        rank,
        guildRank,
        message: relayMessage,
        color: this.minecraftChatColorToHex(this.getRankColor(colouredChatLine))
      });

      if (forceRelay === false && username !== undefined && username !== this.bot.username) {
        this.pingMentions(chatType, username, relayMessage);
      }
    }

    if (this.isCommand(match.groups.message)) {
      // Never run commands from the bot's own lines: a reply such as "!deport is on cooldown" would otherwise
      // trigger itself. Commands from Discord users are run by MinecraftManager when they're sent, not from the echo.
      if (match.groups.username === this.bot.username) {
        return;
      }

      const officer = match.groups.chatType.includes("Officer");
      return this.command.handle(match.groups.username, match.groups.message, officer, isStaffGuildRank(match.groups.guildRank));
    }
  }

  /** The player's guild blacklist entry, if any. `checked` is false when it couldn't be looked up. */
  async checkBlacklist(username) {
    try {
      const uuid = await getUUID(username);
      return { entry: findBlacklisted({ uuid, discordId: loadLinked()[uuid] }), checked: true };
    } catch (error) {
      console.error(`Unable to check ${username} against the guild blacklist: ${error?.message ?? error}`);
      return { entry: undefined, checked: false };
    }
  }

  /** The player's requirements, or null when their stats couldn't be loaded. */
  async tryToCheckRequirements(username) {
    try {
      return await checkRequirements(await getUUID(username));
    } catch (error) {
      console.error(`Unable to check the requirements of ${username}: ${error?.message ?? error}`);
      return null;
    }
  }

  async pingMentions(chatType, username, message) {
    try {
      const names = findMentions(message.replace(/§[0-9a-fk-or]/g, ""));
      if (names.length === 0) {
        return;
      }

      const linked = JSON.parse(readFileSync("data/linked.json").toString());

      const senderUuid = await getUUID(username).catch(() => undefined);
      const senderId = senderUuid === undefined ? undefined : (linked[senderUuid] ?? (await this.findDiscordIdFromHypixel(senderUuid).catch(() => undefined)));
      if (isBlockedSender(senderId)) {
        return;
      }

      const discordIds = await resolveMentions(names, {
        getMemberUuids: () => hypixel.getGuild("player", this.bot.username).then((guild) => guild.members.map((member) => member.uuid)),
        getUuid: getUUID,
        linked,
        findDiscordId: (uuid) => this.findDiscordIdFromHypixel(uuid),
        isInServer: (discordId) => this.isInDiscordServer(discordId),
        onSkip: (name, reason) => console.log(`Not pinging @${name} for ${username}: ${reason}`)
      });

      const blockedIds = discordIds.filter(isPingBlocked);
      if (blockedIds.length > 0) {
        await this.minecraft.broadcastPingBlocked({ username, discordIds: blockedIds });
      }

      const pingIds = discordIds.filter((id) => blockedIds.includes(id) === false);
      if (pingIds.length > 0) {
        await this.minecraft.broadcastPing({ chat: chatType, username, discordIds: pingIds });
      }
    } catch (error) {
      console.error(`Failed to ping mentioned guild members: ${error}`);
    }
  }

  async isInDiscordServer(discordId) {
    const server = client.channels.cache.get(config.discord.channels.guildChatChannel)?.guild;
    if (server === undefined) {
      return false;
    }

    return server.members.fetch(discordId).then(
      () => true,
      () => false
    );
  }

  /** The server member whose Discord username is the one set on the player's Hypixel profile, if any. */
  async findDiscordIdFromHypixel(uuid) {
    const { socialMedia } = await hypixel.getPlayer(uuid);
    const discordName = socialMedia?.find((media) => media.id === "DISCORD")?.link?.toLowerCase();
    if (!discordName) {
      return undefined;
    }

    const server = client.channels.cache.get(config.discord.channels.guildChatChannel)?.guild;
    const found = await server?.members.fetch({ query: discordName, limit: 10 });
    return found?.find((member) => member.user.username.toLowerCase() === discordName)?.id;
  }

  isDiscordMessage(message) {
    // A relayed message always has text after the separator, so "gg>" or "ok »" typed by a player is ordinary chat.
    // An ImgPrev token ("<~…~>") at the start is the player's own image, not a "name >" relayed from Discord.
    const isDiscordMessage = /^(?<username>(?!https?:\/\/)(?!<~[0-9A-Za-z-]+~>)[^\s»:>]+)\s*[»:>]\s*(?<message>\S.*)/;

    const match = message.match(isDiscordMessage);
    if (match && ["Party", "Guild", "Officer"].includes(match.groups.username)) {
      return false;
    }

    return isDiscordMessage.test(message);
  }

  isCommand(message) {
    const regex = new RegExp(`^(?<prefix>[${config.minecraft.bot.prefix}-])(?<command>\\S+)(?:\\s+(?<args>.+))?\\s*$`);

    if (regex.test(message) === false) {
      const getMessage = /^(?<username>(?!https?:\/\/)[^\s»:>]+)\s*[»:>]\s*(?<message>.*)/;

      const match = message.match(getMessage);
      if (match === null || match.groups.message === undefined) {
        return false;
      }

      return regex.test(match.groups.message);
    }

    return regex.test(message);
  }

  getRankColor(message) {
    const regex = /§\w*\[(\w*[a-zA-Z0-9]+§?\w*(?:\+{0,2})?§?\w*)\] /g;

    const match = message.match(regex);
    if (match) {
      const color = match[0]
        .match(/§(\w)/g)
        .filter((value, index, self) => self.indexOf(value) === index)
        .at(-1);

      return color.slice(1);
    }

    return "7";
  }

  getUsernameFromEventMessage(message) {
    const regex = /(?:\[(?<rank>[^\]]+)\] )?(?<username>[^\s]+) (?<event>.+)/;

    const match = message.match(regex);
    if (match === null) {
      return "";
    }

    return match.groups.username;
  }

  isMessageFromBot(username) {
    return bot.username === username;
  }

  isAlreadyBlacklistedMessage(message) {
    return message.includes(`You've already blocked that player! /block remove <player> to unblock them!`) && !message.includes(":");
  }

  isBlacklistRemovedMessage(message) {
    return message.startsWith("Unblocked") && message.endsWith(".") && !message.includes(":");
  }

  isBlacklistMessage(message) {
    return message.startsWith("Blocked") && message.endsWith(".") && !message.includes(":");
  }

  isGuildMessage(message) {
    return message.startsWith("Guild >") && message.includes(":");
  }

  isOfficerMessage(message) {
    return message.startsWith("Officer >") && message.includes(":");
  }

  isGuildQuestCompletion(message) {
    return message.includes("GUILD QUEST TIER ") && message.includes("COMPLETED") && !message.includes(":");
  }

  isLoginMessage(message) {
    return message.startsWith("Guild >") && message.endsWith("joined.") && !message.includes(":");
  }

  isLogoutMessage(message) {
    return message.startsWith("Guild >") && message.endsWith("left.") && !message.includes(":");
  }

  isJoinMessage(message) {
    return message.includes("joined the guild!") && !message.includes(":");
  }

  isLeaveMessage(message) {
    return message.includes("left the guild!") && !message.includes(":");
  }

  isKickMessage(message) {
    return message.includes("was kicked from the guild by") && !message.includes(":");
  }

  isPromotionMessage(message) {
    return message.includes("was promoted from") && !message.includes(":");
  }

  isDemotionMessage(message) {
    return message.includes("was demoted from") && !message.includes(":");
  }

  isRequestMessage(message) {
    return message.includes("has requested to join the Guild!") && !message.includes(":");
  }

  isBlockedMessage(message) {
    return message.includes("We blocked your comment") && !message.includes(":");
  }

  isRepeatMessage(message) {
    return message == "You cannot say the same message twice!";
  }

  isNoPermission(message) {
    return (
      (message.includes("You must be the Guild Master to use that command!") ||
        message.includes("You do not have permission to use this command!") ||
        message.includes(
          "I'm sorry, but you do not have permission to perform this command. Please contact the server administrators if you believe that this is in error."
        ) ||
        message.includes("You cannot mute a guild member with a higher guild rank!") ||
        message.includes("You cannot kick this player!") ||
        message.includes("You can only promote up to your own rank!") ||
        message.includes("You cannot mute yourself from the guild!") ||
        message.includes("is the guild master so can't be demoted!") ||
        message.includes("is the guild master so can't be promoted anymore!") ||
        message.includes("You do not have permission to kick people from the guild!")) &&
      !message.includes(":")
    );
  }

  isIncorrectUsage(message) {
    return message.includes("Invalid usage!") && !message.includes(":");
  }

  isOnlineInvite(message) {
    return message.includes("You invited") && message.includes("to your guild. They have 5 minutes to accept.") && !message.includes(":");
  }

  isOfflineInvite(message) {
    return message.includes("You sent an offline invite to") && message.includes("They will have 5 minutes to accept once they come online!") && !message.includes(":");
  }

  isFailedInvite(message) {
    return (
      (message.includes("is already in another guild!") ||
        message.includes("You cannot invite this player to your guild!") ||
        (message.includes("You've already invited") && message.includes("to your guild! Wait for them to accept!")) ||
        message.includes("is already in your guild!")) &&
      !message.includes(":")
    );
  }

  isUserMuteMessage(message) {
    return message.includes("has muted") && message.includes("for") && !message.includes(":");
  }

  isUserUnmuteMessage(message) {
    return message.includes("has unmuted") && !message.includes(":");
  }

  isCannotMuteMoreThanOneMonth(message) {
    return message.includes("You cannot mute someone for more than one month") && !message.includes(":");
  }

  isGuildMuteMessage(message) {
    return message.includes("has muted the guild chat for") && !message.includes(":");
  }

  isGuildUnmuteMessage(message) {
    return message.includes("has unmuted the guild chat!") && !message.includes(":");
  }

  isSetrankFail(message) {
    return message.includes("I couldn't find a rank by the name of ") && !message.includes(":");
  }

  isAlreadyMuted(message) {
    return message.includes("This player is already muted!") && !message.includes(":");
  }

  isNotInGuild(message) {
    return message.includes(" is not in your guild!") && !message.includes(":");
  }

  isLowestRank(message) {
    return message.includes("is already the lowest rank you've created!") && !message.includes(":");
  }

  isAlreadyHasRank(message) {
    return message.includes("They already have that rank!") && !message.includes(":");
  }

  isLobbyJoinMessage(message) {
    return (message.endsWith(" the lobby!") || message.endsWith(" the lobby! <<<")) && message.includes("[MVP+");
  }

  isTooFast(message) {
    return message.includes("You are sending commands too fast! Please slow down.") && !message.includes(":");
  }

  isMuted(message) {
    return message.includes("Your mute will expire in") && !message.includes(":");
  }

  isPlayerNotFound(message) {
    return message.startsWith(`Can't find a player by the name of`);
  }

  isGuildLevelUpMessage(message) {
    return message.includes("The Guild has reached Level") && !message.includes(":");
  }

  minecraftChatColorToHex(color) {
    switch (color) {
      case "0":
        return "#000000";
      case "1":
        return "#0000AA";
      case "2":
        return "#00AA00";
      case "3":
        return "#00AAAA";
      case "4":
        return "#AA0000";
      case "5":
        return "#AA00AA";
      case "6":
        return "#FFAA00";
      case "7":
        return "#AAAAAA";
      case "8":
        return "#555555";
      case "9":
        return "#5555FF";
      case "a":
        return "#55FF55";
      case "b":
        return "#55FFFF";
      case "c":
        return "#FF5555";
      case "d":
        return "#FF55FF";
      case "e":
        return "#FFFF55";
      case "f":
        return "#FFFFFF";
      default:
        return "#FFFFFF";
    }
  }

  async tryToUpdateUser(uuid) {
    try {
      if (config.verification.enabled === false) {
        return;
      }

      if (isUuid(uuid) === false) {
        uuid = await getUUID(uuid);
      }

      const linkedData = readFileSync("data/linked.json");
      if (linkedData === undefined) {
        return;
      }

      const linked = JSON.parse(linkedData.toString());
      if (linked === undefined) {
        return;
      }

      const discordId = linked[uuid];
      if (discordId === undefined) return;
      await updateCommand.updateRoles({ discordId, uuid });

      console.log(`Updated roles for ${uuid}`);
    } catch (error) {
      console.error(`Unable to update the roles of ${uuid}: ${error?.message ?? error}`);
    }
  }
}

module.exports = StateHandler;
