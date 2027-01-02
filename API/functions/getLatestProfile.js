/* eslint-disable no-throw-literal */
const { getUUID, getUsername } = require("../../src/contracts/API/mowojangAPI.js");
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
 * @param {string} uuid
 * @param {{
 *  museum?: boolean,
 *  garden?: boolean,
 *  bestProfile?: boolean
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

  const cacheKey = options?.bestProfile ? `${uuid}:best` : uuid;
  if (cache.has(cacheKey)) {
    const data = cache.get(cacheKey);

    if (data.last_save + 300000 > Date.now()) {
      return withExtras(data);
    }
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

  const profileData = options?.bestProfile ? getBestProfile(allProfiles, uuid) : allProfiles.find((a) => a.selected) || null;
  if (profileData == null) {
    throw "Player does not have selected profile.";
  }

  const profile = profileData.members[uuid];
  if (profile == null) {
    throw "Uh oh, this player is not in this Skyblock profile.";
  }

  const output = {
    username: formatUsername(username, profileData.game_mode),
    rawUsername: username,
    last_save: Date.now(),
    profiles: profileRes.profiles,
    profile: profile,
    profileData: profileData,
    uuid: uuid
  };

  // The museum and garden are left out of the cache, since this player may have been looked up without them.
  // Both keep their own.
  cache.set(cacheKey, output);

  // @ts-ignore
  return withExtras(output);
}

module.exports = { getLatestProfile };