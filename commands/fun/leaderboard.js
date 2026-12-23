const config = require('../../config.json');

module.exports.run = async(client, message, args) => {
    //A negative size would return nearly everyone, each of them fetched one by one
    const max = Number(args[0] ?? 10);
    if (!Number.isInteger(max) || max < 1 || max > 50) return message.reply("La taille du top doit être entre 1 et 50")

    const d = new Date(), top = await client.xpapi.getTop(max);
    let description = '';

    for (const [key, user] of Object.entries(top)) {
        let member = await client.users.fetch(user.id).catch(() => ''), username;
        if (member) username = member.username;
        else username = user.id + "(erreur)";
        description = description.concat(`__${key}.__ ${username} - **${user.lvl}** lvl | **${user.xp}** xp\n`);
    }
    if(description.length > 2048) description = description.slice(0, 2048);
    message.reply({
        embeds: [{
            title: `**Leaderboard XP**`,
            color: config.color,
            timestamp: d,
            footer: {
                icon_url: config.imageURL,
                text: "@Histeria " + d.getFullYear()
            },
            description: description
        }]
    })
};


module.exports.config = {
    name: "leaderboard",
    description: "Récupérer le top des membres en xp du serveur",
    format: "leaderboard [max]",
    canBeUseByBot: false,
    category: "Fun",
    args: {max: "int"}
};
