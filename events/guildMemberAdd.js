const config = require("../config.json");
const sanctions = require("../sanctions");

module.exports = (client, member) => {
    sanctions.onMemberAdd(client, member).catch(error => console.error("Sanctions :", error));

    if (member.guild.id === config.serverId && !member.user.bot) {
        member.roles.add(config.autoRole, "Rôle automatique").catch(error => console.error(`Rôle automatique de ${member.id} : ${error}`));
    }

    let channel = member.guild.channels.cache.get(config.welcome);
    if(!channel) return;
    channel.send(`**[<a:ANNONCE:700068339929710693>]** ${member.user} vient de rejoindre Histeria`).catch(error => console.error("Message de bienvenue : " + error));
};
