const config = require("../../config.json");
const {PermissionsBitField} = require("discord.js");
const {gameServer} = require("../../ssh");

//Approves the Bedrock version that is on the test servers, production follows once few players are left.
//Everything else happens in deploy.sh on the game server, see deploy/README.md of BedrockProxyV2.
module.exports.run = async(client, message, args) => {
    if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)

    message.reply("En attente de réponse..").then(async (msg) => {
        let replied = await gameServer("deploy", ...args);
        msg.edit(replied.slice(0, 2000) || "Pas de réponse :(");
    });
};

module.exports.config = {
    name: "deploy",
    description: "Mettre en production la version Bedrock testée sur la betatest",
    format: "deploy [cancel|status]",
    canBeUseByBot: false,
    category: "hidden",
    needed_args: 0,
    args: {action: "string"},
    permission: PermissionsBitField.Flags.Administrator
};
