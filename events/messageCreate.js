const config = require("../config.json");
const {PermissionFlagsBits, ChannelType} = require("discord-api-types/v10");
const prefix = config.prefix;
let lastxp = {};
let lastcount;


module.exports = (client, message) => {
    if(message.author.id === client.user.id) return;
    if (message.channel.type === ChannelType.DM) return;
    //linkticket(message);
    helpping(client, message);
    xp(client, message);
    counting(client, message);
    //eventPicasso(client, message);

    if (!message.content.startsWith(prefix)) {
        autorespond(client, message);
        return;
    }

    let args = message.content.slice(prefix.length).trim().split(/ +/g);
    let command = args.shift().toLowerCase();
    let cmd = client.commands.get(command);

    if (!cmd || !message.member) return; //webhooks have no member, so no permissions to check
    let conf = cmd.config;
    if (conf.permission && !message.member.permissions.has(conf.permission)) return message.reply("Vous n'avez pas la permission d'utiliser cette commande");
    if (conf.needed_args && conf.needed_args > args.length) return message.reply("Il manque un argument. Format: "+config.prefix + conf.format)
    if (message.author.bot && !conf.canBeUseByBot) return;
    if (message.guild.id === config.serverId
        && message.channel.id !== config.commandChannel
        && !message.member.permissions.has(PermissionFlagsBits.ManageMessages)
        && !conf.bypassChannel) return;
    if (conf.delete) message.delete();

    Promise.resolve()
        .then(() => cmd.run(client, message, args))
        .catch(error => console.error("Commande " + conf.name + " :", error));
};

function autorespond (client, message){
    if(message.guild.id !== config.serverId) return;
    if(message.author.bot) return;
    // this is to trigger the autorespond if the word is in () or "" or followed by a ponctuation mark
    list_to_replace = ["\"", "(", ")", "[", "]", "{", "}", "'", ".", ",", ":", ";", "?", "/", "\\", "!"];
    for (const char of list_to_replace) {
      message.content = message.content.replaceAll(char, " ");
    }
    let stopped = false;
    message.content.split(' ').forEach(autorespondname => {
        autorespondname = autorespondname.toLowerCase();
        if (!stopped && client.autorespond.get(autorespondname)) {
            message.reply(client.autorespond.get(autorespondname));
            stopped = true;
        }
    });
}
/*function linkticket (message){
    if (!message.channel.parent ||
        (message.channel.parent && !config.tickets.allchannels.includes(message.channel.parent.id))
        || message.member.permissions.has(PermissionFlagsBits.BanMembers)) return;
    if (message.content.includes('http') || message.content.includes('www.') || message.content.includes('.com'))
        message.channel.send(`${message.content} par ${message.author}`);

}*/
function helpping (client, message){
    if(message.content.startsWith("<@!"+client.user.id+">")) message.reply("Pour avoir de l'aide utilisez "+config.prefix+"help")
}
async function counting(client, message) {
    if (message.channel.id === config.counting && message.author.id !== client.user.id) {
        if (lastcount === -1) return; //searching for the first message

        if (lastcount == null) {
            lastcount = -1;
            let found = false;
            let messages = await message.channel.messages.fetch({limit: 5}).catch(err => console.log(err));
            let i = 0;

            messages.forEach(msg => {
                if (i !== 0) {
                    let numtest = msg.content.split(' ')[0]??"no";

                    if(!found){
                        let parsed = parseInt(numtest);

                        if(isNaN(parsed)) lastcount = 0;
                        else lastcount = parsed;

                        found = true;
                    }
                }
                i++;
            });
            if(!found) lastcount = 0;
        }

        let num = message.content.split(' ')[0]??"no";
        if(parseInt(num) !== (lastcount + 1)){
            if(lastcount > 3){
                await message.member.roles.add(config.countBannedRole, "Fail sur le count à " + lastcount);

                //ban time depends on lastcount
                let timestamp = Math.floor((Date.now() / 1000) + (lastcount * 3600 * 3) + 86400); //86400 of default ban + 3 hours/count

                message.member.send("Vous avez été banni jusqu'au <t:"+timestamp+":f> (<t:"+timestamp+":R>) du channel de comptage car vous ne savez pas compter..")
                    .catch(() => console.log("Impossible de dm le banni du comptage"));
                message.channel.send("On recommence à 0 à cause de <@"+message.author.id+"> on était à "+lastcount +", il a été banni du salon jusqu'au <t:"+timestamp+":f> (<t:"+timestamp+":R>)");
                client.mysqldiscord.execute("INSERT INTO `countBanned` (user, expire, failed_at) VALUES(?, ?, ?);", [message.author.id, timestamp, lastcount]);
            } else message.channel.send("On recommence à 0 à cause de <@"+message.author.id+"> on était à "+lastcount);
            lastcount = 0;
        } else lastcount = lastcount + 1;
    }
}
function xp (client, message){ //Inspired from https://github.com/Androz2091/AtlantaBot/blob/a56c9aaf8283703d9ad745935e4ec9163ec531ab/events/message.js#L252
    if(![config.serverId, config.staffServerId].includes(message.guild?.id)) return;
    if(message.author.bot) return;
    if(message.content.length <= 5) return;
    let id = message.author.id;
    let lvl = client.xpapi.getLvl(id);

    let date = new Date();
    if(lastxp[id] >= date.getTime()) return;

    client.xpapi.addXP(id, 1);
    lastxp[id] = date.getTime() + 60000;

    const won = Math.floor(Math.random() * ( Math.floor(10) - Math.ceil(5))) + Math.ceil(5);
    const neededXp = 5 * (lvl * lvl) + 80 * lvl + 100;
    const newXp = client.xpapi.getXP(id);
    if(newXp >= neededXp){
        client.xpapi.addLvl(id, won);
    }
}

/*async function eventPicasso(client, message) {
    if (message.channel.id !== "960965774661525514") return;
    if (message.author.bot) return;
    if (message.content.length < 10) {
        //Remove message and log the message to the channel log
        message.delete();
        client.log("Le message de <@" + message.author.id + "> a été supprimée car il était trop court. Contenu : " + message.content, "gen");
        message.author.send("Votre message est trop court. Veuillez relire l'annonce correctement.").catch();
        return;
    }
    //Check if the message contains an image
    if (message.attachments.size <= 0) {
        //Remove message and log the message to the channel log
        message.delete();
        client.log("Le message de <@" + message.author.id + "> a été supprimée car il n'a pas d'image. Contenu : " + message.content, "gen");
        message.author.send("Votre message n'a pas d'image. Veuillez relire l'annonce correctement.").catch();
        return;
    }
    for (const emote of ['<:1_:738770632195702916>', '<:1_:738770607734390856>']) {
        await message.react(emote);
    }
    await message.startThread({
        name: 'Réaction à l\'item',
        autoArchiveDuration: 'MAX',
        reason: 'Thread pour réaction à l\'item',
    });
}*/
