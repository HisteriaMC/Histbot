const {PermissionFlagsBits} = require("discord-api-types/v10");
const sanctions = require("../../sanctions");

module.exports.run = async(client, message, args) => {
    if(!message.guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) return message.channel.send("Je n'ai pas la permission !").catch(console.error);

    let {target} = sanctions.parse(args);
    let id = sanctions.userId(target);
    if(!id) return message.reply("Utilisateur introuvable.");
    //Can have left the server: closing the mute prevents it from being given back when they return
    let unmuted;
    try {
        unmuted = await sanctions.findMember(message.guild, target);
    } catch (err) {
        return message.reply(`Discord ne répond pas, réessaie dans un instant : ${err}`);
    }

    let mutedrole = sanctions.mutedRole(message.guild);
    if(unmuted && !mutedrole) return message.reply("Il n'y a pas de role Muted sur ce serveur :sob:");

    let hasRole = unmuted?.roles.cache.has(mutedrole.id) ?? false;
    if(hasRole) {
        try {
            await unmuted.roles.remove(mutedrole, `Bot Histeria | Unmute par ${message.author.username}`);
        } catch (err) {
            return message.reply(`Désolé ${message.author} je ne peux pas unmute cette personne parce que : ${err}`);
        }
    }

    let closed = 0;
    let warning = "";
    try {
        closed = await sanctions.close(client, message.guild.id, id, "mute");
    } catch (error) {
        console.error("Unmute de " + id + " : " + error.message);
        warning = "\n⚠️ La base de données ne répond pas : s'il quitte le serveur et revient, il pourrait être mute à nouveau.";
    }
    if(!hasRole && !closed) return message.reply((unmuted ? "Cet utilisateur n'est pas mute." : "Utilisateur introuvable.") + warning);
    if(!unmuted) return message.reply("Cette personne n'est plus sur le serveur, elle ne sera plus mute à son retour.");

    await unmuted.send(`Vous avez été unmute du serveur **${message.guild.name}** par **${message.author.username}** ${sanctions.emote(client, "<a:OUI:702130016850411610>", "✅")}`)
        .catch(error => {console.log("Impossible de dm le unmute "+message.guild.name+" erreur : "+error)});
    return message.reply(`${sanctions.emote(client, "<a:OUI:702130016850411610>", "✅")} **${unmuted.user.username}** a bien été unmute par **${message.author.username}**` + warning);
};

module.exports.config = {
    name: "unmute",
    description: "Unmute quelqu'un du serveur discord.",
    format: "unmute <user>",
    category: "Moderation",
    canBeUseByBot: false,
    permission: PermissionFlagsBits.BanMembers,
    needed_args: 1
};
