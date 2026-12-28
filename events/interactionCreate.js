const {MessageFlags} = require("discord-api-types/v10");
const config = require("../config.json");
const survey = require("../survey");
const sanctions = require("../sanctions");
const privatevoice = require("../privatevoice");
//const {InteractionType} = require("discord-api-types");

//First part of the customId
const handlers = {survey: survey, sanction: sanctions, voice: privatevoice};

module.exports = (client, interaction) => {
    //The other buttons and menus are handled by the command that sent them
    let handler = handlers[interaction.customId?.split(":")[0]];
    if (handler) {
        handler.onInteraction(client, interaction).catch(error => {
            console.error("Interaction " + interaction.customId + " :", error);
            if (!interaction.replied && !interaction.deferred) interaction.reply({content: "Une erreur est survenue, réessaie dans un instant.", flags: MessageFlags.Ephemeral}).catch(() => {});
        });
    }
    /*if(interaction.member.id === client.user.id) return;
    if (interaction.channel.type === 'DM') return;
    if (interaction.type !== InteractionType.ApplicationCommand) return;

    let args = interaction.options;
    let commande = interaction.commandName;
    let cmd = client.commands.get(commande);

    if (!cmd) return;
    let conf = cmd.config;
    if (conf.permission && !interaction.member.permissions.has(conf.permission)) return interaction.reply("Vous n'avez pas la permission d'utiliser cette commande");
    if (interaction.member.bot && !conf.canBeUseByBot) return;
    if (interaction.guild.id === config.serverid
        && interaction.channel.id !== config.commandchannel
        && !interaction.member.permissions.has(PermissionFlagsBits.BanMembers)
        && !conf.bypassChannel) return;
    if (conf.delete) interaction.delete();

    cmd.run(client, interaction, args);*/
};
