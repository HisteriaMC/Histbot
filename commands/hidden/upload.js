const {PermissionsBitField} = require("discord.js");
const {ssh, isName, isPath} = require("../../ssh");
const hidden = require("../../hidden.json");

module.exports.run = async(client, message, args) => {
    if (!hidden.rcon.servers.includes(message.channel.guild.id)) return message.channel.send("Petit malin va ! Tu croyais me berner comme ça");

    //<serveur> [plugin] [chemin] : only the last one may contain a /
    if (!args.every((arg, i) => i === 2 ? isPath(arg) : isName(arg))) return message.reply("Argument invalide. Format: " + module.exports.config.format);

    let SSHcommand = "";
    if (args[0] === "beta") {
        let server = args[1] ?? "betatest";
        SSHcommand = `cd /root/servers && for dir in v7/*/plugins; do echo "Copying files to $dir"; cp -r miscs/${server}/plugins/* "$dir"; done`;
    } else {
        let plugin = args[1] ?? "MiniCore";
        let path = args[2] ?? "plugins";

        if(args[0]) {
            SSHcommand = "cp /root/servers/miscs/" + args[0] + "/"+path+"/"+plugin+"/ /root/servers/upload/ -r && ";
        }

        SSHcommand += "cd /root/servers/upload/ && ./upload.sh " + path + " " + plugin;
    }
    message.reply("En attente de réponse..").then(async (msg) => {
        let replied = await ssh(["root@192.168.1.100"], SSHcommand);
        //count lines of replied
        let lines = replied.split("\n").length;
        msg.edit("`" + SSHcommand + "`\nOn va dire que ça a marché hein, réponse de **" + lines + "** lignes\n" + replied.split("\n").slice(0, 3).join("\n").slice(0, 1000));
    });
};

module.exports.config = {
    name: "upload",
    description: "Upload le core",
    format: "upload [serveur/beta] [plugin] [chemin]",
    canBeUseByBot: true,
    category: "hidden",
    permission: PermissionsBitField.Flags.Administrator
};
