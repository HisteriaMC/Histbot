const {PermissionFlagsBits} = require("discord-api-types/v10");
const sanctions = require("../../sanctions");

module.exports.run = async(client, message, args) => {
    if(!message.guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return message.channel.send("Je n'ai pas la permission !").catch(console.error);

    let {target, seconds, reason, error} = sanctions.parse(args);
    let muted = await sanctions.findMember(message.guild, target).catch(() => null);
    if(!muted) return message.reply("Utilisateur introuvable.");

    if (muted.roles.highest.position >= message.member.roles.highest.position) return message.reply("Tu ne peux pas mute une personne avec un grade équivalent ou supérieur au tien !");
    if(error) return message.reply(error);

    let mutedrole = sanctions.mutedRole(message.guild);
    if(!mutedrole) return message.reply("Il n'y a pas de role Muted sur ce serveur :sob:");
    if(muted.roles.cache.has(mutedrole.id)) return message.reply("Cet utilisateur est déjà mute.");

    let sanction = await sanctions.open(client, "mute", message.guild, muted.user, message.author, seconds, reason);
    try {
        await muted.roles.add(mutedrole, sanctions.auditReason(sanction, message.author));
    } catch (err) {
        await sanctions.cancel(client, sanction);
        return message.reply(`Désolé ${message.author} je ne peux pas mute cette personne erreur : ${err}`);
    }

    let warned = await sanctions.warn(message.guild, muted.user, sanction, message.author);
    return message.reply({
        content: `😡 **${muted.user.username}** a bien été mute par **${message.author.username}** pour **${sanctions.cut(reason, 1000)}**` + sanctions.summary(sanction, warned),
        allowedMentions: {parse: [], repliedUser: true}
    });
};

module.exports.config = {
    name: "mute",
    description: "Mute quelqu'un du serveur discord, pour toujours ou pour un temps (30m, 12h, 7d, 2w, 1d12h).",
    format: "mute <user> [durée] [raison]",
    canBeUseByBot: false,
    category: "Moderation",
    permission: PermissionFlagsBits.BanMembers,
    needed_args: 1
};
