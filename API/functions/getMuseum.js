/* eslint-disable no-throw-literal */
const config = require("../../config.json");
// @ts-ignore
const { get } = require("axios");

const cache = new Map();

const forMember = (members, uuid) => ({ museum: members ? members[uuid] : null, museumData: members ?? null });

/**
 *
 * @param {string} profileID
 * @param {string} uuid
 * @returns {Promise<object>}
 */
async function getMuseum(profileID, uuid) {
  if (cache.has(profileID)) {
    const data = cache.get(profileID);

    if (data.last_save + 300000 > Date.now()) {
      return forMember(data.members, uuid);
    }
  }

  const { data } = await get(`https://api.hypixel.net/v2/skyblock/museum?key=${config.minecraft.API.hypixelAPIkey}&profile=${profileID}`);
  if (data === undefined || data.success === false) {
    throw "Request to Hypixel API failed. Please try again!";
  }

  // Cached for the whole profile, as co-op members share it but each have their own museum.
  cache.set(profileID, { members: data.members, last_save: Date.now() });

  return forMember(data.members, uuid);
}

module.exports = { getMuseum };
