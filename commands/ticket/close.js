const config = require("../../config.json");
const transcript = require("../../transcript");
this.indeleting = {};

module.exports.run = async(client, message) => {
    if (!message.channel.parent || !config.tickets.allChannels.includes(message.channel.parent.id)) return message.reply("Cette commande est à exécuter dans un ticket.");

    let d = new Date();//Hardcoded anti spam
    if(this.indeleting[message.channel.id] && this.indeleting[message.channel.id] > Date.now()) return message.reply("Une autre commande de close est en cours d'execution");

    let newmsg = await message.channel.send({
        embeds: [{
            title: `**__Close Ticket__**`,
            color: config.color,
            timestamp: new Date(),
            footer: {
                icon_url: config.imageURL,
                text: "@Histeria " + new Date().getFullYear()
            },
            description: ":question: Voulez vous vraiment fermer ce ticket, confirmez avec la réaction ci-dessous"
        }]
    });
    let emotecloseid = config.tickets.emoteClose.split(":")[2].replace(">", "");

    await newmsg.react(emotecloseid);
    const filter = (reaction, user) => reaction.emoji.id === emotecloseid && user.id !== client.user.id;
    const collector = newmsg.createReactionCollector({ filter, time: 60000 });

    collector.on('collect', async (react) => {
        d = new Date()
        collector.stop();
        this.indeleting[message.channel.id] = Date.now() + 10000;
        newmsg.edit({
            embeds: [{
                title: `**__Close Ticket__**`,
                color: config.color,
                timestamp: d,
                footer: {
                    icon_url: config.imageURL,
                    text: "@Histeria " + new Date().getFullYear()
                },
                description: "Suppression du salon dans 5 secondes..."
            }]
        });
        react.remove();
        await newmsg.react(config.idees.emoteNo);
        const filter = (reaction, user) => reaction.emoji.id === config.idees.emoteNo.split(":")[2].replace(">", "")  && user.id !== client.user.id;

        const collector2 = newmsg.createReactionCollector({filter,  time: 7000 });
        let cancelled = false;
        collector2.on('collect', async (react, user) => {
            cancelled = true;
            d = new Date()
            newmsg.edit({
                embeds: [{
                    title: `**__Close Ticket__**`,
                    color: config.color,
                    timestamp: d,
                    footer: {
                        icon_url: config.imageURL,
                        text: "@Histeria " + new Date().getFullYear()
                    },
                    description: "Suppression annulée par "+user.username
                }]
            })
            await react.remove();
            collector2.stop()
        });

        let transcriptname = await transcript.create(message.channel, message.guild, client);
        await require("../../sleep")(5000)
        if(newmsg.embeds[0].description.includes("annulée") || cancelled) {
            await transcript.remove(transcriptname);
            return;
        }

        let channelname = message.channel.name;
        let topic = message.channel.topic;
        if(!topic) topic = "";
        let splitted = topic.split('@').pop();
        splitted = splitted.split('>').shift();
        let user = await client.users.fetch(splitted).catch(() => console.error("Erreur lors du get de l'utilisateur qui ferme ticket"));
        let username, id, name;
        if(user) {
            id = user.id;
            username = user.username;
        } else {
            id = message.author.id;
            username = message.author.username;
        }
        name = channelname === username ? "Inconnu" : channelname;

        client.mysqldiscord.execute('INSERT INTO `transcripts` VALUES (?, ?, ?, ?)',
            [transcriptname, name, id, username]);
        message.channel.delete();
        client.log(`Le ticket '${channelname}' de ${user?.tag||"introuvable"} a été fermé par ${message.author.tag} `+
            `https://transcripts.histeria.fr/${transcriptname}`, "gen");
        if(!user) return;
        let bywho = "";
        if(user.id !== message.author.id) bywho = " par "+message.author.tag;
        user.send({
            embeds: [{
                title: `**__Close Ticket__**`,
                color: config.color,
                timestamp: new Date(),
                footer: {
                    icon_url: config.imageURL,
                    text: "@Histeria " + new Date().getFullYear()
                },
                description: `Votre ticket '${channelname}' a bien été supprimé`+bywho+
                    '\nVous pouvez accéder à un transcript de votre ticket via [ce lien](https://transcripts.histeria.fr/'+transcriptname+')'
            }]
        }).catch(() => console.log("Impossible de dm le closeur d'un ticket"));
    });
    collector.on('end', collected => {
        if(config.tickets.categoryWait !== message.channel?.parent?.id) return;
        if(collected.size === 0) newmsg.channel.send("Absence de plus de 1 minute, annulation");
    });
};

module.exports.config = {
    name: "close",
    description: "Close un ticket",
    format: "close",
    alias: ["fermer"],
    canBeUseByBot: false,
    category: "Ticket",
    bypassChannel: true
};
