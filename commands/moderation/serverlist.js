const config = require("../../config.json");

module.exports.run = async(client, message) => {
    if (!config.owners.includes(message.author.id)) return message.channel.send(`**Seulement le bg peut faire ça** :sunglasses:`)

    let list = client.guilds.cache.map(r => r.name + ` | **${r.memberCount}** membres`).join("\n");
    for (const part of list.match(/[^]{1,1990}(?:\n|$)/g)) await message.channel.send(part);
};

module.exports.config = {
    name: "serverlist",
    description: "Voir la liste des serveurs qui ont le bot",
    format: "serverlist",
    canBeUseByBot: false,
    category: "hidden"
};
