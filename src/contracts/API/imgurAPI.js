const config = require("../../../config.json");
// const { ImgurClient } = require("imgur");

// const imgurClient = new ImgurClient({
//   clientId: config.minecraft.API.imgurAPIkey
// });

// Discord allows at most 10 attachments per message.
const MAX_FILES_PER_MESSAGE = 10;

/**
 * Uploads one image, or several together in a single message, to the guild chat channel.
 * @param {Buffer<ArrayBufferLike> | Buffer<ArrayBufferLike>[]} images
 * @returns {Promise<import('discord.js').Message[] | null>} the messages sent, or null if it failed
 */
async function uploadImage(images) {
  const files = (Array.isArray(images) ? images : [images]).filter(Boolean);
  if (files.length === 0) return null;

  // const response = await imgurClient.upload({
  //  image: image
  // });
  // if (response.success === false) {
  //    throw "An error occured while uploading the image. Please try again later.";
  // }
  // return response;

  try {
    /** @type {import('discord.js').Client} */
    // @ts-ignore
    const channel = client.channels.cache.get(config.discord.channels.guildChatChannel);
    const sent = [];
    for (let start = 0; start < files.length; start += MAX_FILES_PER_MESSAGE) {
      sent.push(await channel.send({ files: files.slice(start, start + MAX_FILES_PER_MESSAGE) }));
    }

    console.log(`${files.length} image(s) uploaded to Discord channel.`);
    return sent;
  } catch (error) {
    console.log(error);
    return null;
  }
}

module.exports = { uploadImage };
