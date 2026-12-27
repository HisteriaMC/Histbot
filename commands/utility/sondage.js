const config = require("../../config.json");
const survey = require("../../survey");
const {PermissionFlagsBits, ChannelType} = require("discord-api-types/v10");

const DEFAULT_HOURS = 7 * 24;
const MAX_HOURS = 30 * 24;

module.exports.run = async(client, message, args) => {
    //Whoever invites the bot is administrator of his own server
    if (![config.serverId, config.staffServerId].includes(message.guild.id)) return message.reply("Le sondage n'est pas disponible sur ce serveur");

    let running = await survey.current(client);
    switch (args.shift()) {
        case "ouvrir": case "open":
            if (running) return message.reply(`Un sondage est déjà ouvert dans <#${running.channel}> jusqu'au <t:${running.closes_at}:f>. Pour l'arrêter : \`${config.prefix}sondage fermer\``);
            return open(client, message, args);

        case "fermer": case "close":
            if (!running) return message.reply("Aucun sondage ouvert");
            await survey.close(client, running);
            return message.reply("Sondage fermé");

        case "resultats": case "résultats": case "results": {
            //The answers name their authors
            if (message.guild.id !== config.staffServerId) return message.reply("Les résultats ne se lisent que sur le serveur staff");
            let last = await survey.last(client);
            if (!last) return message.reply("Aucun sondage pour le moment");
            return message.reply(await survey.resultsMessage(client, last));
        }

        default:
            return message.reply("Format : " + config.prefix + module.exports.config.format +
                "\nPar défaut 7 jours, dans ce salon. Exemple : `" + config.prefix + "sondage ouvrir 5j #annonces code=moncode`" +
                "\nLe code cadeau doit déjà exister en jeu, il est donné à ceux qui ont répondu.");
    }
};

async function open(client, message, args) {
    let hours = DEFAULT_HOURS;
    let channel = message.channel;
    let gift = null;

    for (const arg of args) {
        let match;
        if ((match = arg.match(/^(\d{1,4})(h|j|d)$/i))) hours = parseInt(match[1]) * (match[2].toLowerCase() === "h" ? 1 : 24);
        else if ((match = arg.match(/^<#(\d+)>$/))) channel = await client.channels.fetch(match[1]).catch(() => null);
        else if ((match = arg.match(/^code=([\w-]{1,50})$/i))) gift = match[1];
        else return message.reply(`Je ne comprends pas \`${arg.replaceAll("`", "")}\`. Exemple : \`${config.prefix}sondage ouvrir 5j #annonces code=moncode\``);
    }

    if (hours < 1 || hours > MAX_HOURS) return message.reply("La durée va de 1h à 30j");
    if (!channel || ![config.serverId, config.staffServerId].includes(channel.guild?.id)
        || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) return message.reply("Salon introuvable");

    try {
        let opened = await survey.open(client, channel, hours * survey.HOUR, gift);
        if (channel.id !== message.channel.id) message.reply(`Sondage ouvert dans <#${channel.id}> jusqu'au <t:${opened.closes_at}:f>`);
    } catch (error) {
        console.error("Ouverture du sondage :", error);
        message.reply("Impossible d'ouvrir le sondage : " + error.message);
    }
}

module.exports.config = {
    name: "sondage",
    description: "Ouvrir pour un temps limité le sondage sur la prochaine version, et lire les réponses",
    format: "sondage <ouvrir [durée] [#salon] [code=...]/fermer/resultats>",
    alias: ["survey"],
    canBeUseByBot: false,
    category: "hidden",
    needed_args: 0,
    permission: PermissionFlagsBits.Administrator
};
