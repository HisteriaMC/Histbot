const config = require("../../config.json");
const {PermissionsBitField} = require("discord.js");
const {ssh, isName} = require("../../ssh");

module.exports.run = async(client, message, args) => {
    if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)

    if (args[0] && !isName(args[0])) return message.reply("Argument invalide. Format: " + module.exports.config.format);

    let SSHcommand = "cd /root/servers && ./updateserver.sh "+(args[0] ?? "");

    message.reply("En attente de réponse..").then(async (msg) => {
        let replied = await ssh(["root@192.168.1.100"], SSHcommand);
        msg.edit((SSHcommand+"\n"+replied).slice(0, 2000));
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