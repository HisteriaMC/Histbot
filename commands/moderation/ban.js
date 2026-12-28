const {PermissionFlagsBits} = require("discord-api-types/v10");
const sanctions = require("../../sanctions");
const sleep = require("../../sleep");

//Two bans of the same member at once would leave the recorded one different from the real one
let running = new Set();

module.exports.run = async(client, message, args) => {
    if(!message.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) return message.channel.send("Je n'ai pas la permission !").catch(console.error);

    let {target, seconds, reason, error} = sanctions.parse(args);
    let banned = await sanctions.findMember(message.guild, target).catch(() => null);
    if(!banned) return message.reply("Utilisateur introuvable.");

    if (banned.roles.highest.position >= message.member.roles.highest.position) return message.reply("Tu ne peux pas bannir une personne avec un grade équivalent ou supérieur au tien !");
    if(error) return message.reply(error);
    if(!banned.bannable) return message.reply(`Je ne peux pas ban ${banned.user} parce que c'est une personne plus puissante que moi :sob:`);

    let key = message.guild.id + banned.id;
    if(running.has(key)) return message.reply("Cette personne est déjà en train d'être bannie.");
    running.add(key);
    try {
        await ban(client, message, banned, seconds, reason);
    } finally {
        running.delete(key);
    }
};

async function ban(client, message, banned, seconds, reason) {
    let sanction = await sanctions.open(client, "ban", banned, message.author, seconds, reason);
    //Before the ban: afterwards the bot shares no server with them
    let warned = await sanctions.warn(banned, sanction, message.author);
    if(warned) await sleep(2000);

    try {
        await banned.ban({reason: sanctions.auditReason(sanction, message.author)});
    } catch (err) {
        await sanctions.cancel(client, sanction);
        return message.reply(`Désolé ${message.author} je ne peux pas ban cette personne parce que : ${err}`);
    }
    return message.reply({
        content: `<:AYAYAYYAYAYAAAYYYA:721481611346182214> **${banned.user.username}** a bien été banni par **${message.author.username}** pour **${sanctions.cut(reason, 1000)}**` + sanctions.summary(sanction, warned),
        allowedMentions: {parse: [], repliedUser: true}
    });
}

module.exports.config = {
    name: "ban",
    description: "Bannir quelqu'un du serveur discord, pour toujours ou pour un temps (30m, 12h, 7d, 2w, 1d12h).",
    format: "ban <user> [durée] [raison]",
    canBeUseByBot: false,
    category: "Moderation",
    permission: PermissionFlagsBits.BanMembers,
    needed_args: 1
};
