/* eslint-disable no-throw-literal */
const { getUUID, getUsername } = require("../../src/contracts/API/mowojangAPI.js");
const { passProfiles } = require("../../src/contracts/fetchedStats.js");
const { formatUsername } = require("../../src/contracts/helperFunctions.js");
const { getMuseum } = require("./getMuseum.js");
const { getGarden } = require("./getGarden.js");
const { isUuid } = require("../utils/uuid.js");
const config = require("../../config.json");
// @ts-ignore
const { get } = require("axios");

const cache = new Map();

function getBestProfile(allProfiles, uuid) {
  const validProfiles = allProfiles.filter((a) => a?.members?.[uuid] != null);
  if (validProfiles.length === 0) {
    return null;
  }

  return validProfiles.reduce((best, current) => {
    const bestXp = best.members[uuid]?.leveling?.experience ?? 0;
    const currentXp = current.members[uuid]?.leveling?.experience ?? 0;

    if (currentXp !== bestXp) {
      return currentXp > bestXp ? current : best;
    }

    return current.selected && !best.selected ? current : best;
  });
}

/**
 * The selected profile, the best one with `bestProfile`, or the one called `profileName`.
 * @param {string} uuid
 * @param {{
 *  museum?: boolean,
 *  garden?: boolean,
 *  bestProfile?: boolean,
 *  profileName?: string | null
 * }} options
 * @returns {Promise<import("../../types/profiles.js").LatestProfile>}
 */
async function getLatestProfile(uuid, options = { museum: false, garden: false, bestProfile: false }) {
  if (!isUuid(uuid)) {
    uuid = await getUUID(uuid).catch((error) => {
      throw error;
    });
  }

  const withExtras = async (data) => ({
    ...data,
    ...(options?.museum ? await getMuseum(data.profileData.profile_id, uuid) : {}),
    ...(options?.garden ? await getGarden(data.profileData.profile_id) : {})
  });

  const { username, profiles, last_save } = await getProfiles(uuid);
  const profileData = pickProfile(profiles, uuid, username, options);
  const profile = profileData.members[uuid];
  if (profile == null) {
    throw "Uh oh, this player is not in this Skyblock profile.";
  }

  const output = await withExtras({
    // The reply says which profile it's about when someone asked for one.
    username: `${formatUsername(username, profileData.game_mode)}${options?.profileName ? ` (${profileData.cute_name})` : ""}`,
    rawUsername: username,
    last_save,
    profiles,
    profile,
    profileData,
    uuid
  });
  // After the extras, so the museum is cached by now if it was needed.
  passProfiles(uuid, profiles);
  return output;
}

/** All of a player's profiles, kept for 5 minutes. The museum and garden have their own caches. */
async function getProfiles(uuid) {
  const cached = cache.get(uuid);
  if (cached && cached.last_save + 300000 > Date.now()) {
    return cached;
  }

  const [username, { data: profileRes }] = await Promise.all([
    getUsername(uuid),
    get(`https://api.hypixel.net/v2/skyblock/profiles?key=${config.minecraft.API.hypixelAPIkey}&uuid=${uuid}`)
  ]).catch((error) => {
    throw error?.response?.data?.cause ?? "Request to Hypixel API failed. Please try again!";
  });

  if (profileRes.success === false) {
    throw "Request to Hypixel API failed. Please try again!";
  }

  /** @type {import("../../types/profiles").Profile[]} */
  const allProfiles = profileRes.profiles;
  if (allProfiles == null || allProfiles.length == 0) {
    throw "Player has no SkyBlock profiles.";
  }

  const output = { username, profiles: allProfiles, last_save: Date.now() };
  cache.set(uuid, output);
  return output;
}

/** @param {import("../../types/profiles").Profile[]} profiles */
function pickProfile(profiles, uuid, username, { bestProfile, profileName } = {}) {
  if (profileName) {
    const own = profiles.filter((profile) => profile?.members?.[uuid] != null);
    const named = own.find((profile) => profile.cute_name?.toLowerCase() === profileName.toLowerCase());
    if (!named) {
      throw `${username} has no ${profileName} profile. Theirs: ${own.map((profile) => profile.cute_name).join(", ")}.`;
    }
    return named;
  }

  const profileData = bestProfile ? getBestProfile(profiles, uuid) : profiles.find((profile) => profile.selected);
  if (profileData == null) {
    throw "Player does not have selected profile.";
  }
  return profileData;
}

module.exports = { getBestProfile, getLatestProfile };
