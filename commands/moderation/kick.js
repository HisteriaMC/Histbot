const {User} = require("discord.js");
const sanctions = require("../../sanctions");
const {PermissionFlagsBits} = require("discord-api-types/v10");

module.exports.run = async(client, message, args) => {
    if(!message.guild.members.cache.get(client.user.id).permissions.has(PermissionFlagsBits.KickMembers)) return message.channel.send("Je n'ai pas la permission !").catch(console.error);

    let kicked = message.mentions.users.first();
    if(!kicked && args[0]) kicked = message.guild.members.cache.get(args[0]);
    if(!kicked) return message.reply("Utilisateur introuvable.");
    if(kicked instanceof User) kicked = message.guild.members.cache.get(kicked.id);

    if (kicked.roles.highest.position >= message.member.roles.highest.position) return message.reply("Tu ne peux pas kick une personne avec un grade équivalent ou supérieur au tien !")

    args = args.slice(1);//Enlever le pseudo du kicked
    let kickReason = args.join(" ");
    if(!kickReason) kickReason = "Aucune raison fournie";
    if(!kicked.kickable) return message.reply(`Je ne peut pas ban <@${kicked.id}> parce que c'est une personne plus puissante que moi :sob:`)

    let reason = {name: "Raison", value: sanctions.cut(kickReason, 1000)};
    let warned = await kicked.send({embeds: [sanctions.notice(message.guild, "Vous avez été expulsé", sanctions.COLORS.kick, [reason, {name: "Modérateur", value: message.author.username}])]})
        .catch(error => {console.log("Impossible de dm le kick "+message.guild.name+" erreur : "+error)})

    setTimeout(() => {
        kicked.kick(sanctions.cut(`Bot Histeria | Par ${message.author.username} | ${kickReason}`, 512)).then(member => {
        message.reply(sanctions.answer(sanctions.card(member.user, "expulsé", sanctions.COLORS.kick, `${member} a été expulsé par ${message.author}`, [
            reason, {name: "Message privé", value: warned ? "Envoyé" : "Non envoyé, ses messages privés sont fermés"}
        ], {"ID utilisateur": member.id, "ID staff": message.author.id})));
    }) .catch(err => {
        message.reply(`Désolé ${message.author} je ne peux pas kick cette personne parce que : ${err}`);
    })}, 2000);
};

module.exports.config = {
    name: "kick",
    description: "Kick quelqu'un du serveur discord.",
    format: "kick <user> [raison]",
    canBeUseByBot: false,
    category: "Moderation",
    permission: PermissionFlagsBits.KickMembers,
    needed_args: 1
};
