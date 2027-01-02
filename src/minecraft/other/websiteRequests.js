// Lets the guild website ask the bot for things on behalf of someone who logged in there.
// It listens on a socket file next to the staff file, which only the bot and the website's group can open.
// Nothing on the internet can reach it, and every request is checked here again.

const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { addToGuildBlacklist, findBlacklisted, getBlacklistEntry, removeFromGuildBlacklist, setBlacklistReason } = require("../../contracts/guildBlacklist.js");
const { addInactivityByStaff, endInactivity, endOwnInactivity, submitInactivity } = require("../../contracts/inactivity.js");
const { STATS, addPledge, choosePick, findPledge, joinCompetition, leaveCompetition, receivePledge, removePledge } = require("../../contracts/competition.js");
const { announceOffer } = require("./competitionRunner.js");
const { getUUID, getUsername } = require("../../contracts/API/mowojangAPI.js");
const { logStaffAction } = require("../../contracts/staffCommandLog.js");
const { loadLinked } = require("../../contracts/linkedAccounts.js");
const config = require("../../../config.json");
const path = require("path");
const http = require("http");
const fs = require("fs");

const MAX_BODY = 4096;
const MAX_REASON = 200;
// Every change is posted for staff, so adding and ending notices over and over would flood their channel.
const MAX_OWN_CHANGES = 6;
const MAX_COMPETITION_CHANGES = 20;
const HOUR_MS = 60 * 60 * 1000;

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HypixelDiscordChatBridgeError("That's too long.");
  }

  try {
    return JSON.parse(body) ?? {};
  } catch {
    throw new HypixelDiscordChatBridgeError("That request couldn't be read.");
  }
}

const refuse = (message) => {
  throw new HypixelDiscordChatBridgeError(message);
};

function checkReason(reason, { required = false, max = MAX_REASON } = {}) {
  if (typeof reason !== "string" || reason.trim().length > max) refuse(`Please keep the reason under ${max} characters.`);
  if (required && !reason.trim()) refuse("Please give a reason.");
  return reason.trim();
}

function checkDays(days) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) refuse("Please enter a whole number of days.");
  return days * 86400;
}

const ownChanges = new Map();

/** Refuses someone who changed their notice or competition too often in the last hour. Only changes that worked count. */
async function limitOwnChanges(discordId, url, change) {
  const [what, limit] = url.startsWith("/competition/") ? ["competition", MAX_COMPETITION_CHANGES] : ["notice", MAX_OWN_CHANGES];
  const key = `${what} ${discordId}`;
  const recent = (ownChanges.get(key) ?? []).filter((time) => Date.now() - time < HOUR_MS);
  if (recent.length >= limit) refuse("You changed this a lot in the last hour. Please try again later.");

  const reply = await change();
  ownChanges.set(key, [...recent, Date.now()]);
  return reply;
}

async function addOwnInactivity({ discordId, uuid, days, reason }) {
  const { entry, alreadyActive } = await submitInactivity({ discordId, uuid, seconds: checkDays(days), reason: checkReason(reason) });
  if (alreadyActive) refuse("You already have an active inactivity notice.");
  return { reason: entry.reason, expire: entry.expire };
}

/** Something about the competition, for the member the request is from. */
const competitionAction =
  (run) =>
  async ({ discordId, uuid, ...data }) => {
    if (!config.website?.competitions?.enabled) refuse("Competitions are turned off.");
    if (typeof uuid !== "string" || loadLinked()[uuid] !== discordId) refuse("You are not linked to a Minecraft account.");
    // Last, so that nothing in the request can replace who they are.
    await run({ ...data, discordId, uuid, username: await getUsername(uuid) });
    return { done: true };
  };

// What members can do for themselves, from My page and the competition page.
const OWN_ACTIONS = {
  "/competition/join": competitionAction(({ discordId, uuid, username }) => joinCompetition({ discordId, uuid, username })),
  "/competition/leave": competitionAction(({ uuid }) => leaveCompetition(uuid)),
  "/competition/pledge": competitionAction(async ({ discordId, uuid, username, amount }) => {
    const pledge = addPledge({ discordId, uuid, username, amount });
    // So that staff know someone has coins to hand in.
    await logStaffAction(
      { client, user: { id: discordId } },
      { name: "competition pledge (website)", input: `${pledge.amount.toLocaleString("en-CA")} coins`, status: "success" }
    );
  }),
  "/competition/pick": competitionAction(async ({ discordId, stat }) => {
    const offer = choosePick({ discordId, stat });
    await announceOffer(offer).catch((error) => console.error(`Unable to post that ${STATS[offer.choice].name} was chosen: ${error.message}`));
  }),
  "/competition/unpledge": competitionAction(({ uuid, id }) => removePledge({ id, uuid })),
  "/inactivity": addOwnInactivity,
  "/inactivity/end": async ({ discordId, uuid }) => {
    await endOwnInactivity({ discordId, uuid });
    return { done: true };
  }
};

async function resolvePlayer(typed) {
  if (typeof typed !== "string" || !/^\w{1,16}$/.test(typed.trim())) refuse("That isn't a valid Minecraft username.");
  const uuid = await getUUID(typed.trim()).catch(() => refuse(`Couldn't find a Minecraft player called ${typed.trim()}.`));
  return { uuid, username: await getUsername(uuid).catch(() => typed.trim()) };
}

function findEntry(id) {
  return getBlacklistEntry(id) ?? refuse("They aren't on the guild blacklist anymore.");
}

// What staff can do from the dashboard. Each one refuses bad requests, and gives what to write in the staff log and how to do it.
const STAFF_ACTIONS = {
  "/staff/inactivity/add": async ({ username, days, reason }) => {
    const text = checkReason(reason);
    const expire = days === null ? null : Math.floor(Date.now() / 1000) + checkDays(days);
    const player = await resolvePlayer(username);
    return {
      input: `${player.username}, ${days === null ? "no end date" : `${days} days`}, reason: ${text || "None"}`,
      run: (staffId) => addInactivityByStaff({ ...player, expire, reason: text, staffId })
    };
  },
  "/staff/inactivity/remove": async ({ username }) => {
    const { uuid, username: name } = await resolvePlayer(username);
    return { input: name, run: () => endInactivity(uuid) || refuse(`${name} isn't on an inactivity notice.`) };
  },
  "/staff/competition/received": async ({ id, holder }) => {
    const { username, amount } = findPledge(id);
    return {
      input: `${username}, ${amount.toLocaleString("en-CA")} coins, held by ${String(holder).slice(0, 20)}`,
      run: (staffId) => receivePledge({ id, holder, staffId })
    };
  },
  "/staff/competition/remove": async ({ id }) => {
    const { username, amount, received } = findPledge(id);
    return { input: `${username}, ${amount.toLocaleString("en-CA")} coins${received ? `, held by ${received.holder}` : ""}`, run: () => removePledge({ id }) };
  },
  "/staff/blacklist/add": async ({ username, reason }) => {
    const text = checkReason(reason, { required: true, max: 1000 });
    const player = await resolvePlayer(username);
    const person = { ...player, discordId: loadLinked()[player.uuid] ?? null };
    return {
      input: `${player.username}, reason: ${text}`,
      run: (staffId) =>
        findBlacklisted(person) ? refuse(`${player.username} is already on the guild blacklist.`) : addToGuildBlacklist({ ...person, reason: text, addedBy: staffId })
    };
  },
  "/staff/blacklist/remove": async ({ id }) => {
    const entry = findEntry(id);
    return { input: `${entry.username ?? entry.discordId}, reason they were on it: ${entry.reason}`, run: () => removeFromGuildBlacklist(id) };
  },
  "/staff/blacklist/reason": async ({ id, reason }) => {
    const text = checkReason(reason, { required: true, max: 1000 });
    const entry = findEntry(id);
    return { input: `${entry.username ?? entry.discordId}, reason: ${text}`, run: () => setBlacklistReason(id, text) };
  }
};

/** Asks Discord itself, so someone who just lost the role can't do anything anymore. */
async function checkStaff(discordId) {
  const server = client.guilds.cache.get(config.discord.bot.serverID);
  if (typeof discordId !== "string" || !/^\d+$/.test(discordId) || !server) refuse("You don't have permission to do that.");
  const member = await server.members.fetch({ user: discordId, force: true }).catch(() => null);
  if (!member?.roles.cache.has(config.discord.commands.commandRole)) refuse("You don't have permission to do that.");
}

async function runStaffAction(url, { discordId, ...data }) {
  await checkStaff(discordId);
  const { input, run } = await STAFF_ACTIONS[url](data);

  // Written to the staff log like a command, whether it worked or not.
  const log = (status, error) =>
    logStaffAction({ client, user: { id: discordId } }, { name: `${url.slice("/staff/".length).replace("/", " ")} (website)`, input, status, error });
  try {
    await run(discordId);
  } catch (error) {
    await log(error instanceof HypixelDiscordChatBridgeError ? "failed" : "error", error);
    throw error;
  }
  await log("success");
  return { done: true };
}

/**
 * @param {string} file - Where to put the socket.
 * @param {() => Promise<void>} onChange - Called after a request changed something the website shows, and before it's answered.
 * @returns {import("http").Server}
 */
function startWebsiteRequests(file, onChange) {
  const server = http.createServer(async (request, response) => {
    const send = (status, data) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    try {
      const isStaffAction = Object.hasOwn(STAFF_ACTIONS, request.url);
      if (request.method !== "POST" || (!isStaffAction && !Object.hasOwn(OWN_ACTIONS, request.url))) return send(404, { error: "Unknown request." });

      const data = await readJson(request);
      const reply = isStaffAction ? await runStaffAction(request.url, data) : await limitOwnChanges(data.discordId, request.url, () => OWN_ACTIONS[request.url](data));
      // First, so the website already shows it when it loads its data again.
      await onChange();
      send(200, reply);
    } catch (error) {
      if (error instanceof HypixelDiscordChatBridgeError) return send(400, { error: error.message });
      console.error(error);
      send(500, { error: "The bot ran into a problem. Please try again, or use the command on Discord." });
    }
  });

  server.on("error", (error) => console.error(`The website can't reach the bot: ${error.message}`));
  // The file stays behind when the bot is stopped, and would block the new one.
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  server.listen(file, () => fs.chmodSync(file, 0o660));
  return server;
}

module.exports = { startWebsiteRequests };
