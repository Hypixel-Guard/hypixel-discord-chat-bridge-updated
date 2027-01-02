// Passes on player data the bot fetched from Hypixel for a command or auto rank, so the daily stats can use it too
// instead of asking again. Nothing happens until someone listens.

const listeners = { profiles: null, player: null };

/** @param {{ profiles: (uuid: string, profiles: object[]) => Promise<void>, player: (player: object) => Promise<void> }} handlers */
function onFetchedStats(handlers) {
  Object.assign(listeners, handlers);
}

// The command that fetched the data never waits for this, and never fails because of it.
function pass(type, ...data) {
  Promise.resolve()
    .then(() => listeners[type]?.(...data))
    .catch((error) => console.error(`Unable to use fetched ${type} for the daily stats: ${error?.message ?? error}`));
}

const passProfiles = (uuid, profiles) => pass("profiles", uuid, profiles);
const passPlayer = (player) => pass("player", player);

module.exports = { onFetchedStats, passProfiles, passPlayer };
