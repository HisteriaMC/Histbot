const config = require("../../config.json");
const {PermissionsBitField} = require("discord.js");
const {gameServer} = require("../../ssh");

module.exports.run = async(client, message, args) => {
    console.log("world")
    if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)

    message.reply("En attente de réponse, ça pourrait prendre du temps..").then(async (msg) => {
        let replied = await gameServer("resetminage", ...args);
        msg.edit(replied.slice(0, 2000) || "Pas de réponse :(");
    });
};

module.exports.config = {
    name: "resetminage",
    description: "Reset un minage",
    format: "resetminage [1-4]",
    aliases: ["resetm", "resetminages"],
    canBeUseByBot: true,
    category: "hidden",
    needed_args: 0,
    args: {server: "string"},
    permission: PermissionsBitField.Flags.Administrator
};