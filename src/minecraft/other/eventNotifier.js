const { getSkyblockCalendar } = require("../../../API/functions/getCalendar.js");
const minecraftCommand = require("../../contracts/minecraftCommand.js");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const config = require("../../../config.json");
const axios = require("axios");

/** " (Wheat, Carrot, Melon)" for the contest starting at `startTimestamp`, or nothing if the crops can't be looked up. */
async function getContestCrops(startTimestamp) {
  try {
    const { data } = await axios.get("https://dawjaw.net/jacobs", { timeout: 10000 });
    const contest = data.find((crop) => crop.time >= Math.floor(startTimestamp / 1000));
    return contest?.crops === undefined ? "" : ` (${contest.crops.join(", ")})`;
  } catch (error) {
    console.error(`Unable to look up the Jacob's Contest crops: ${error.message}`);
    return "";
  }
}

// Announces upcoming SkyBlock calendar events in guild chat, checked once a minute.
// The settings are read on every check, so /edit-events works without a restart.
setInterval(async () => {
  const { enabled, notifiers, customTime } = config.minecraft.skyblockEventsNotifications;
  if (!enabled) {
    return;
  }

  try {
    const eventBOT = new minecraftCommand(bot);
    eventBOT.officer = false;

    const EVENTS = getSkyblockCalendar();
    for (const event in EVENTS.events) {
      const eventData = EVENTS.events[event];
      const startTimestamp = eventData.events[0].start_timestamp;
      if (notifiers[event] === false || startTimestamp < Date.now()) {
        continue;
      }

      const minutes = Math.floor((startTimestamp - Date.now()) / 1000 / 60);
      const isReminder = getCustomTime(customTime, event).includes(minutes.toString());
      if (!isReminder && minutes !== 0) {
        continue;
      }

      const extraInfo = event === "JACOBS_CONTEST" ? await getContestCrops(startTimestamp) : "";
      if (isReminder) {
        eventBOT.send(`[EVENT] ${eventData.name}${extraInfo}: Starting in ${minutes}m!`);
        await delay(1500);
      }
      if (minutes === 0) {
        eventBOT.send(`[EVENT] ${eventData.name}${extraInfo}: Starting now!`);
        await delay(1500);
      }
    }
  } catch (e) {
    console.error(e);
  }
}, 60000);

function getCustomTime(events, value) {
  if (events === undefined || value === undefined) {
    return [];
  }
  return Object.keys(events).filter((key) => events[key].includes(value));
}
