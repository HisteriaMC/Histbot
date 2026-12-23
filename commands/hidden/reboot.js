const {PermissionsBitField} = require("discord.js");
const {gameServer} = require("../../ssh");
const hidden = require("../../hidden.json");

module.exports.run = async(client, message, args) => {
    //if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)
    if (!hidden.rcon.servers.includes(message.channel.guild.id)) return message.channel.send("Petit malin va ! Tu croyais me berner comme ça");

    message.reply("En attente de réponse..").then(async (msg) => {
        let replied = await gameServer("reboot", ...args);
        msg.edit(replied.slice(0, 2000) || "Pas de réponse :(");
    });
};

module.exports.config = {
    name: "reboot",
    description: "Redémarrer les serveurs",
    format: "reboot <server/all> [time]",
    aliases: ["restart"],
    canBeUseByBot: true,
    category: "hidden",
    needed_args: 1,
    args: {server: "string", time: "int"},
    permission: PermissionsBitField.Flags.Administrator
};