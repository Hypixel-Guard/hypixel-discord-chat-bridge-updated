# Hypixel Guard Bridge

The Discord and Minecraft bot for the **Hypixel Guard** guild. It links Hypixel guild chat with a Discord channel, and adds guild management on top: GEXP tracking and reports, inactivity notices, verification, auto-ranking and staff tools.

It's a customised fork of DuckySoLucky's [hypixel-discord-chat-bridge](https://github.com/DuckySoLucky/hypixel-discord-chat-bridge).

> [!WARNING]
> The bot logs in to Hypixel with [mineflayer](https://github.com/PrismarineJS/mineflayer), a non-standard Minecraft client. Hypixel may ban the bot's Minecraft account for this, so run it on an account you're prepared to lose.

## Contents

- [What it does](#what-it-does)
- [Setting up](#setting-up)
- [Configuration](#configuration)
- [Discord commands](#discord-commands)
- [Minecraft commands](#minecraft-commands)
- [Deploying](#deploying)
- [Working on the bot](#working-on-the-bot)
- [Contributors](#contributors)
- [Credits](#credits)

## What it does

**Chat bridge**
- Copies guild chat and officer chat to Discord and back, including images, GIFs, emoji and stickers.
- Blocks links in Minecraft chat except Hypixel's own, filters chosen words, and lets guild members ping each other on Discord by typing `@name`.

**Guild management**
- **GEXP tracking:** records every member's GEXP each day. `/gexp` shows a colour-coded report against the requirement, with join dates, 🆕 for members who joined under 14 days ago and 💤 for members on an inactivity notice.
- **Weekly GEXP report:** posts every week to a staff channel. It shows how many members are below the requirement and the 10 lowest earners over the last two weeks. Members on an inactivity notice are left out.
- **Inactivity notices:** members file their own with `/inactivity`, and staff manage them with `/manage-inactivity`, including notices with no end date.
- **Join requests and requirements:** checks people who ask to join against the guild requirements, with an "Accept Request" button for staff.
- **Auto-ranking:** promotes or demotes members on a schedule, following the rules in the config. Staff can preview or run it any time with `/autorank`.
- **Guild full alert:** pings chosen staff when the guild reaches 125/125.

**Discord roles**
- **Verification:** links Discord accounts to Minecraft accounts, sets nicknames, and gives verified, guild member and custom roles, kept up to date automatically.
- **Stats channels:** channels whose names show live guild stats.

**Staff logs**
- Every staff command is logged with who ran it and what they typed.
- Joins, leaves and kicks are logged with who invited or kicked the player, read from the guild log when it was done in-game.

**Extras**
- About 70 Minecraft chat commands for SkyBlock and minigame stats, plus a few games.
- SkyBlock event reminders and Hypixel news and status updates.

## Setting up

You need:
- Node.js 20.18.3 or newer
- A Minecraft account for the bot. It must be in the guild with a rank that can use `/g` commands and view `/g log`.
- A Discord bot application with the **Server Members** and **Message Content** intents turned on
- A Hypixel API key

Steps:

```sh
git clone https://github.com/AirmailSoap3209/hypixel-discord-chat-bridge-updated.git
cd hypixel-discord-chat-bridge-updated
npm install
cp config.example.json config.json   # then fill it in (see Configuration)
npm start
```

On the first start, the bot prints a Microsoft login link in the console. Sign in with the bot's Minecraft account. The login is saved in `auth-cache/`, so you only do this once.

The repo also has a `Dockerfile`, which installs with pnpm and runs the bot in a container.

## Configuration

All settings live in `config.json`. It's created from `config.example.json`, which has every option with example values.

`config.json` is not in git, because it holds the bot's tokens and keys. If you add a setting to the example, the bot copies it into `config.json` with its default value the next time it starts.

**Settings you must fill in:**

| Setting | What it is |
|---|---|
| `discord.bot.token` | The Discord bot's token |
| `discord.bot.serverID` | Your Discord server's ID |
| `discord.channels.guildChatChannel` | Channel that guild chat is bridged to |
| `discord.channels.officerChannel` | Channel that officer chat is bridged to. Staff alerts and the weekly report go here by default. |
| `discord.channels.loggingChannel` | Where joins, leaves, kicks and staff commands are logged |
| `discord.commands.commandRole` | The staff role. Members with it can use staff commands. |
| `minecraft.API.hypixelAPIkey` | Your Hypixel API key |

To copy a Discord ID, turn on Developer Mode in Discord's settings, then right-click a channel, role or user and choose "Copy ID".

**Other sections:**

| Section | Controls |
|---|---|
| `minecraft.bot` | Command prefix (`!`) and how Discord messages look in guild chat |
| `minecraft.guildRequirements` | Requirements for joining, and whether to auto-accept people who meet them |
| `minecraft.guildAutoRank` | Promotion and demotion rules, and how often they run. Scheduled runs only demote when `scheduledDemotions` is `true`. Rules can use any stat from `src/contracts/getVariableStats.js`, including `skyblockSkillsOverflowAverageLevel` and `skyblockColeweight` (calculated by the bot, no extra API calls). |
| `minecraft.gexpTracking` | Daily GEXP collection, the requirement for each timeframe (`kickThresholds`), and the weekly report (`weeklyReport`: channel, day, hour) |
| `minecraft.skyblockEventsNotifications` | Which SkyBlock events to announce, and how early |
| `minecraft.hypixelUpdates` | Hypixel news, status and SkyBlock version alerts |
| `discord.commands` | `checkPerms`, extra staff `users`, and roles blocked from the bot |
| `discord.other` | Message style (`bot`, `webhook` or `minecraft`), word filter, join messages |
| `discord.guildCapacityAlert` | Who to ping (users and roles) when the guild is full |
| `imagePreview` | Image, GIF and emoji relay in both directions |
| `verification` | Linking accounts, nicknames, roles (verified, unverified, guild member, guest for verified players outside the guild, veteran for those who used to be in it, and `custom` roles such as one per guild rank), auto role updates and inactivity notices (channel, maximum length) |
| `website` | Writes the data for the [guild website](https://github.com/Hypixel-Guard/hypixel-guard-website) every hour: public data (GEXP, members and requirements) to `file`, and what needs a Discord login to `staffFile`. With `staffFile` set, the bot also records who joins, leaves and changes rank in `data/guildHistory.json`. It also saves everyone's SkyBlock and Bedwars stats once a day in `data/memberStats.json`, unless `trackStats` is `false`. Most of them come from what commands and auto rank fetched anyway, and only the rest is asked from Hypixel. Members who log in can add an inactivity notice, and staff can manage notices and the guild blacklist, which reaches the bot through `bot.sock` next to that file. `competitions` runs a weekly SkyBlock competition for members who join on the website, with a donated prize pool: `channel` is where the results are posted (the guild chat channel when empty), `url` is the link in those posts, and `holders` are the people who keep the coins. Who has less of the week's stat than the top of their division gets a boost, up to `maxBoost` times (`1` turns it off). `data/competitionLog.json` has how fast everyone in it progressed, without names, for tuning that. Who hands in at least `sponsorMinimum` coins can ban a stat from the next draw, and gets the `sponsorRole` for 7 days (leave it empty for no role, and keep it below the bot's own role). Leave `staffFile` empty to turn the login off. |
| `statsChannels` | Channels renamed with live guild stats |
| `specialUsers` | Per-user extras: fixed display names, the `!truenetworth` boost list, people blocked from pinging, and the starting `!` command blacklist |

Guild chat messages, such as the join message, can be edited in `messages.json`.

**Where the bot keeps its data:** the `data/` folder holds linked accounts, inactivity notices, GEXP history, command usage stats, the guild blacklist, the demotion blacklist and the other blacklists. It's not in git, so back it up when moving the bot to a new server.

## Discord commands

Run `/help` in Discord for the full list with options, or `/credits` to see who made the bot.

**Everyone**

| Command | What it does |
|---|---|
| `/verify`, `/unverify`, `/update` | Link or unlink your Minecraft account, and refresh your roles |
| `/inactivity` | Tell staff you'll be away, for up to the configured maximum |
| `/toggleping` | Choose whether guild members can ping you from Minecraft |
| `/requirements` | Check whether a player meets the guild requirements |
| `/rankcheck` | Show a player's guild rank, and which requirements for the next one they do and don't meet |
| `/guildtop`, `/guildfull`, `/online` | Top GEXP earners, how full the guild is, and who's online |
| `/command-stats` | The most used commands, in Minecraft, Discord or both, for all time or recent days |
| `/boop`, `/ping`, `/uptime`, `/info`, `/help`, `/credits` | Small utilities |

**Staff only** (every use is logged)

| Command | What it does |
|---|---|
| `/gexp` | GEXP report for a day, week, two weeks or month |
| `/gexp-report` | Preview the weekly GEXP report, or post it now with `post:True` |
| `/gexpcheck` | Members under a set amount of weekly GEXP. Members on an inactivity notice are left out unless you pick that filter. Filter by rank, verification, inactivity or blacklist, then create a list of kick commands and optionally run them. |
| `/autorank` | Check every member against the auto-rank rules. Shows a preview by default; `apply:True` promotes and demotes for real. |
| `/demotion-blacklist add/remove/list` | Players auto rank will never demote (they can still be promoted) |
| `/manage-inactivity add/remove/list` | Manage inactivity notices. Leave `time` empty for no end date. |
| `/invite`, `/kick`, `/promote`, `/demote`, `/set-rank`, `/mute`, `/unmute` | Guild moderation. The reply says what Hypixel answered, so a refused command shows as an error. |
| `/blacklist add/remove/get` | People who aren't welcome in the guild. Staff are warned when they ask to join or enter the Discord, and they're never auto-accepted. |
| `/say`, `/msg`, `/execute` | Send messages or commands as the Minecraft bot |
| `/ignore`, `/chatblacklist`, `/command-blacklist`, `/viewblacklist` | Put players on the bot's Hypixel ignore list, or block them from the bridge or from `!` commands |
| `/linked`, `/force-verify`, `/force-unverify`, `/force-update` | See and fix linked accounts and roles |
| `/edit-events`, `/edit-messages` | Change event and message settings |
| `/update-channels`, `/purge`, `/debugmode`, `/check-api-key`, `/restart` | Maintenance |

## Minecraft commands

Type these in guild chat with the `!` prefix, e.g. `!skills ThyRandomOne`. Most take an optional player name and default to whoever typed them.

SkyBlock commands about a player also take a profile, as in `!skills ThyRandomOne Mango`, or `!skills Mango` for your own. Without one they use the profile the player has selected, and `!coleweight` uses their best one.

- **SkyBlock:** `skyblock`, `level`, `skills`, `overflow`, `catacombs`, `personalbest`, `f1`-`f7` and `m1`-`m7`, `rtca`, `essence`, `slayer`, `networth`, `networthstats`, `truenetworth`, `coins`, `accessories`, `bestiary`, `fairysouls`, `hotm`, `forge`, `coleweight`, `foraging`, `garden`, `gardenoverflow`, `farmingweight`, `jacob`, `chocolatefactory`, `crimsonisle`, `kuudra`, `dojo`, `trophyfish`, `safari`, `tickets`, `obby`, `mayor`, `specialmayor`, `fetchur`
- **Guild ranks:** `reqs <number>` shows a rank's name and requirements (1 is the rank people join with), `rankcheck` shows a player's rank and what they still need for the next one
- **Item renders:** `render`, `armor`, `equipment`, `pet`
- **Other games:** `player`, `guild`, `guildexp`, `bedwars`, `skywars`, `duels`, `UHC`, `megawalls`, `murdermystery`, `woolwars`
- **Fun:** `8ball`, `ask`, `boop`, `boo`, `flip`, `d6`, `d20`, `calculate`, `quickmaths`, `unscramble`, `deport`, `blackadder`, `warpout`, and random pictures with `kitty`, `duck`, `chicken`, `rabbit`, `raccoon`, `dinosaur`, `picket`

Commands have a short cooldown, which staff skip.

## Deploying

Every push to `main` runs the tests on GitHub Actions ([deploy.yml](.github/workflows/deploy.yml)). If they pass, it connects to the server over SSH and runs the server's deploy script. Pull requests run the tests too, so a broken change shows up before it's merged.

The server needs three GitHub secrets: `DEPLOY_HOST`, `DEPLOY_USER` and `DEPLOY_SSH_KEY`.

The server keeps its own `config.json` and `data/` folder, which aren't in git. A config change made locally has to be copied to the server by hand.

## Working on the bot

```sh
npm test          # run the tests (jest)
npm run lint      # check code style (eslint)
npm run nodemon   # run the bot and restart it when files change
```

Where things are:

| Folder | What's in it |
|---|---|
| `src/discord/commands/` | One file per slash command |
| `src/minecraft/commands/` | One file per `!` command |
| `src/minecraft/handlers/ChatHandler.js` | Reads Hypixel chat: guild chat, joins, kicks, requests and so on |
| `src/discord/events/interactionCreate.js` | Runs slash commands and checks permissions |
| `src/minecraft/other/`, `src/discord/other/` | Scheduled jobs: GEXP tracking, the weekly report, auto-rank, role updates |
| `src/contracts/` | Shared helpers |
| `tests/` | Tests, which also run before every deploy |

The tests run against `config.example.json`, so they never need real tokens.

`.github/CODEOWNERS` makes AirmailSoap3209 the reviewer for every pull request.

## Contributors

- **ElongateArms**: most of the SkyBlock stat commands and their fixes, image/GIF/emoji relay between Discord and Minecraft, the link filter, blacklists and ping controls, command cooldowns, and the auto-deploy setup.
- **AirmailSoap3209**: set up and maintains the bot. GEXP tracking, `/gexp` and the weekly GEXP report, inactivity management, verification and role fixes, staff command logging, `!ask` and `!safari`.

In Discord, `/credits` shows the same list.

## Credits

Based on [hypixel-discord-chat-bridge](https://github.com/DuckySoLucky/hypixel-discord-chat-bridge) by **DuckySoLucky**, with commands by **Kathund**, **Altpapier**, **dallincotton06** and **Zickles**.

The bot uses data and code from:
- [Hypixel API](https://api.hypixel.net/) and [Hypixel API Reborn](https://github.com/Hypixel-API-Reborn/hypixel-api-reborn)
- [SkyHelper](https://github.com/Altpapier/SkyHelperAPI) and [SkyCrypt](https://github.com/SkyCryptWebsite/SkyCrypt)
- [Mowojang](https://mowojang.matdoes.dev/)
- [Senither](https://github.com/Senither), [Pixelicc](https://github.com/Pixelicc), [DawJaw](https://dawjaw.net/jacobs), [Soopy](https://soopy.dev/) and [Elite Farmers](https://elitebot.dev/)

Licensed MIT (see `package.json`), the same as the original project.
