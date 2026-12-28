const {PermissionFlagsBits} = require("discord-api-types/v10");
const {RESTJSONErrorCodes} = require("discord.js");
const sanctions = require("../../sanctions");
const sleep = require("../../sleep");

//Two bans of the same member at once would leave the recorded one different from the real one
let running = new Set();

module.exports.run = async(client, message, args) => {
    if(!message.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) return message.channel.send("Je n'ai pas la permission !").catch(console.error);

    let {target, seconds, reason, error} = sanctions.parse(args);
    let id = sanctions.userId(target);
    if(!id) return message.reply("Utilisateur introuvable.");
    let member, user, ban;
    try {
        member = await sanctions.findMember(message.guild, target);
        user = member?.user ?? await orNull(client.users.fetch(id), RESTJSONErrorCodes.UnknownUser);
        //Discord would accept a second ban but keep the first one, its reason and its end
        if(user && !member) ban = await orNull(message.guild.bans.fetch({user: id, force: true}), RESTJSONErrorCodes.UnknownBan);
    } catch (err) { //Not the same as somebody who left: their rank would not be checked
        return message.reply(`Discord ne répond pas, réessaie dans un instant : ${err}`);
    }
    if(!user) return message.reply("Utilisateur introuvable.");
    if(ban) return message.reply("Cette personne est déjà bannie. Pour changer la durée ou la raison, débannis-la d'abord.");

    if (member && member.roles.highest.position >= message.member.roles.highest.position) return message.reply("Tu ne peux pas bannir une personne avec un grade équivalent ou supérieur au tien !");
    if(error) return message.reply(error);
    if(member && !member.bannable) return message.reply(`Je ne peux pas ban ${user} parce que c'est une personne plus puissante que moi :sob:`);

    let key = message.guild.id + id;
    if(running.has(key)) return message.reply("Cette personne est déjà en train d'être bannie.");
    running.add(key);
    try {
        await apply(client, message, user, member !== null, seconds, reason);
    } finally {
        running.delete(key);
    }
};

function orNull(promise, code) {
    return promise.catch(error => {
        if (error.code === code) return null;
        throw error;
    });
}

async function apply(client, message, user, present, seconds, reason) {
    let sanction = await sanctions.open(client, "ban", message.guild, user, message.author, seconds, reason);
    //Before the ban: afterwards the bot shares no server with them
    let warned = await sanctions.warn(message.guild, user, sanction, message.author);
    if(warned) await sleep(2000);

    try {
        await message.guild.bans.create(user.id, {reason: sanctions.auditReason(sanction, message.author)});
    } catch (err) {
        await sanctions.cancel(client, sanction);
        return message.reply(`Désolé ${message.author} je ne peux pas ban cette personne parce que : ${err}`);
    }
    return message.reply({
        content: `${sanctions.emote(client, "<:AYAYAYYAYAYAAAYYYA:721481611346182214>", "🔨")} **${user.username}** a bien été banni par **${message.author.username}** pour **${sanctions.cut(reason, 1000)}**` + sanctions.summary(sanction, warned, present),
        allowedMentions: {parse: [], repliedUser: true}
    });
}

module.exports.config = {
    name: "ban",
    description: "Bannir quelqu'un du serveur discord, même s'il est parti, pour toujours ou pour un temps (30m, 12h, 7d, 2w, 1d12h).",
    format: "ban <user> [durée] [raison]",
    canBeUseByBot: false,
    category: "Moderation",
    permission: PermissionFlagsBits.BanMembers,
    needed_args: 1
};
