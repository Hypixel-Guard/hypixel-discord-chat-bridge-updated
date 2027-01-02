// Lets the guild website ask the bot for things on behalf of someone who logged in there.
// It listens on a socket file next to the staff file, which only the bot and the website's group can open.
// Nothing on the internet can reach it, and every request is checked here again.

const HypixelDiscordChatBridgeError = require("../../contracts/errorHandler.js");
const { submitInactivity } = require("../../contracts/inactivity.js");
const path = require("path");
const http = require("http");
const fs = require("fs");

const MAX_BODY = 4096;
const MAX_REASON = 200;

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

async function addInactivity({ discordId, uuid, days, reason }) {
  if (!Number.isInteger(days) || days < 1) throw new HypixelDiscordChatBridgeError("Please enter a whole number of days.");
  if (typeof reason !== "string" || reason.trim().length > MAX_REASON) {
    throw new HypixelDiscordChatBridgeError(`Please keep the reason under ${MAX_REASON} characters.`);
  }

  const { entry, alreadyActive } = await submitInactivity({ discordId, uuid, seconds: days * 86400, reason: reason.trim() });
  if (alreadyActive) throw new HypixelDiscordChatBridgeError("You already have an active inactivity notice.");
  return { reason: entry.reason, expire: entry.expire };
}

/**
 * @param {string} file - Where to put the socket.
 * @param {() => void} onChange - Called after a request changed something the website shows.
 * @returns {import("http").Server}
 */
function startWebsiteRequests(file, onChange) {
  const server = http.createServer(async (request, response) => {
    const send = (status, data) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    try {
      if (request.method !== "POST" || request.url !== "/inactivity") return send(404, { error: "Unknown request." });

      const notice = await addInactivity(await readJson(request));
      send(200, notice);
      onChange();
    } catch (error) {
      if (error instanceof HypixelDiscordChatBridgeError) return send(400, { error: error.message });
      console.error(error);
      send(500, { error: "The bot ran into a problem. Please try again, or use /inactivity on Discord." });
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
