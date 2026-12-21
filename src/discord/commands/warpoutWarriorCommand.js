const { SuccessEmbed } = require("../../contracts/embedHandler.js");
const { getWarpoutMode, setWarpoutMode } = require("../../contracts/warpoutSettings.js");

const DESCRIPTIONS = {
  warrior: "Warpout warrior is now **on**: !warpout will only warp the person who sent it.",
  disabled: "Warpout is now **disabled**: !warpout will not warp anyone.",
  normal: "Warpout is now **normal**: !warpout warps the player it names."
};

module.exports = {
  name: "warpoutwarrior",
  description: "Staff: set how !warpout behaves (warrior, disabled or normal).",
  moderatorOnly: true,
  options: [
    {
      name: "mode",
      description: "warrior: warps only the sender. disabled: off. normal: regular warpout.",
      type: 3,
      required: false,
      choices: [
        { name: "warrior (warp only the sender)", value: "warrior" },
        { name: "disabled", value: "disabled" },
        { name: "normal (regular warpout)", value: "normal" }
      ]
    }
  ],

  execute: async (interaction) => {
    const given = interaction.options.getString("mode");
    if (given === null) {
      const embed = new SuccessEmbed(`Current mode: **${getWarpoutMode()}**.`);
      return interaction.followUp({ embeds: [embed] });
    }

    setWarpoutMode(given);
    await interaction.followUp({ embeds: [new SuccessEmbed(DESCRIPTIONS[given])] });
  }
};
