const config = require("../../config.json");
const {PermissionsBitField} = require("discord.js");
const {gameServer} = require("../../ssh");

module.exports.run = async(client, message, args) => {
    if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)

    message.reply("En attente de réponse..").then(async (msg) => {
        let replied = await gameServer("updateserver", ...args);
        msg.edit(replied.slice(0, 2000) || "Pas de réponse :(");
    });
};

module.exports.config = {
    name: "updateserver",
    description: "Mettre à jour pocketmine sur les serveurs",
    format: "updateServer [server]",
    aliases: ["update"],
    canBeUseByBot: true,
    category: "hidden",
    needed_args: 0,
    args: {server: "string"},
    permission: PermissionsBitField.Flags.Administrator
};