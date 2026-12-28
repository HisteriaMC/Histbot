const crypto = require("node:crypto");
const {ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, RESTJSONErrorCodes, TextInputBuilder, TextInputStyle} = require("discord.js");
const config = require("./config.json");
const appeal = require("./appeal");
const bar = require("./bar");

//Bans and mutes given by the bot. They are in the database, so the temporary ones end on time whatever happens
//to the bot, and the members can appeal: with a modal for a mute, on the web page of appeal.js for a ban.

const CHECK_INTERVAL = 60 * 1000;
const DATABASE_TIMEOUT = 5000;
const MAX_DURATION = 5 * 365 * 24 * 3600;
const COLORS = {ban: 0xED4245, mute: 0xE67E22, kick: 0xE67E22, lifted: 0x57F287};
const SECONDS = {m: 60, h: 3600, d: 86400, j: 86400, w: 604800, s: 604800}; //First letter of the unit, s is "semaine"

const UNIT = "(?:minutes?|mins?|mn|m|heures?|h|days?|d|jours?|j|weeks?|w|semaines?|sem)";
const DURATION = new RegExp(`^(?:\\d+${UNIT})+$`, "i");
//Units that are not accepted, but show that a duration was meant
const LIKE_UNIT = new RegExp(`^(?:${UNIT}|s|secs?|secondes?|seconds?|hours?|mo|mois|months?|ans?|années?|y|years?)$`, "i");

//The answer of Discord when there is nothing left to lift
const GONE = [RESTJSONErrorCodes.UnknownBan, RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser,
    RESTJSONErrorCodes.UnknownRole, RESTJSONErrorCodes.UnknownGuild];

function query(connection, sql, params = []) {
    return new Promise((resolve, reject) => {
        connection.query(sql, params, (err, results) => err ? reject(err) : resolve(results));
    });
}

function now() {
    return Math.floor(Date.now() / 1000);
}

function ensureTables(client) {
    return query(client.mysqldiscord,
        "CREATE TABLE IF NOT EXISTS `sanction` (" +
        "`id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY, " +
        "`guild` VARCHAR(20) NOT NULL, " +
        "`user` VARCHAR(20) NOT NULL, " +
        "`type` VARCHAR(10) NOT NULL, " +
        "`reason` TEXT NOT NULL, " +
        "`moderator` VARCHAR(20) NOT NULL, " +
        "`created_at` INT NOT NULL, " +
        "`expire` INT NULL, " + //NULL: permanent
        "`active` TINYINT NOT NULL DEFAULT 1, " +
        "`token` CHAR(32) NOT NULL UNIQUE, " + //Of the appeal link
        "`applied_at` INT NOT NULL, " + //Last time the bot gave the role of a mute
        "`appealed_at` INT NULL, " +
        "`appeal_sent` TINYINT NOT NULL DEFAULT 0, " + //0 while Discord has not accepted the appeal
        "INDEX (`guild`, `user`), " +
        "INDEX (`active`, `expire`)) DEFAULT CHARSET=utf8mb4"
    );
}

async function get(client, id) {
    let rows = await query(client.mysqldiscord, "SELECT * FROM `sanction` WHERE `id` = ?", [id]);
    return rows[0] ?? null;
}

//Returns how many were active
async function close(client, guild, user, type) {
    let result = await query(client.mysqldiscord, "UPDATE `sanction` SET `active` = 0 WHERE `guild` = ? AND `user` = ? AND `type` = ? AND `active` = 1", [guild, user, type]);
    return result.affectedRows;
}

function closeOne(client, sanction) {
    return query(client.mysqldiscord, "UPDATE `sanction` SET `active` = 0 WHERE `id` = ?", [sanction.id]);
}

/* ------------------------------------------------------------------ *
 * Used by the commands
 * ------------------------------------------------------------------ */

function startsWithDuration(text) {
    let [first, next = ""] = text.trim().split(/\s+/);
    return DURATION.test(first) || (/^\d+$/.test(first) && LIKE_UNIT.test(next));
}

//"7d spam" gives the seconds (null: permanent) and the reason, or the error to show
function parseDuration(text) {
    let [, first, rest] = text.trim().match(/^(\S*)\s*([\s\S]*)$/);
    let [, next, afterNext] = rest.match(/^(\S*)\s*([\s\S]*)$/);
    if (/^\d+$/.test(first) && LIKE_UNIT.test(next)) [first, rest] = [first + next, afterNext]; //"7 jours"

    if (DURATION.test(first)) {
        let seconds = 0;
        for (const [, count, unit] of first.matchAll(new RegExp(`(\\d+)(${UNIT})`, "gi"))) seconds += count * SECONDS[unit[0].toLowerCase()];
        //"1d 12h" must not become one day with "12h" as its reason
        if (startsWithDuration(rest)) return {error: "Écris la durée en un seul morceau, par exemple `1d12h`. Si c'est la raison qui commence par une durée, mets un mot avant."};
        if (seconds > 0 && seconds <= MAX_DURATION) return {seconds, reason: rest};
        return {error: "La durée va de 1 minute à 5 ans. Sans durée, la sanction est définitive."};
    }

    //"1.5d", "30s" or "7" must not become the reason of a permanent sanction. "3ème avertissement" is a reason
    let letters = first.split(/[^a-zà-ÿ]+/i).filter(Boolean);
    if (/^[+-]?\d+([.,]\d+)?$/.test(first) || (/^[+-]?\d/.test(first) && letters.length && letters.every(unit => LIKE_UNIT.test(unit)))) {
        return {error: `Je ne comprends pas la durée \`${cut(first, 50).replaceAll("`", "")}\`. Exemples : \`30m\`, \`12h\`, \`7d\`, \`2w\`, \`1d12h\`. ` +
            "Si c'est le début de la raison, commence-la par un mot."};
    }
    return {seconds: null, reason: text.trim()};
}

//Arguments of the commands: <user> [durée] [raison]
function parse(args) {
    let [, target, rest] = args.join(" ").trim().match(/^(\S*)\s*([\s\S]*)$/);
    let {seconds, reason, error} = parseDuration(rest);
    return {target, seconds, reason: reason || "Aucune raison fournie", error};
}

//Mention or ID. Only the first argument counts: the reason or the message replied to can mention someone else
function userId(target) {
    return target.match(/^(?:<@!?(\d{17,20})>|(\d{17,20}))$/)?.slice(1).find(Boolean) ?? null;
}

//Null if they are not on the server, throws if Discord can't tell
async function findMember(guild, target) {
    let id = userId(target);
    if (!id) return null;
    return guild.members.fetch(id).catch(error => {
        if (GONE.includes(error.code)) return null;
        throw error;
    });
}

//Never cuts an emoji in two: Discord.js can't encode half of one in the audit log reason
function cut(text, max) {
    return text.length <= max ? text : text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function durationText(seconds) {
    if (!seconds) return "définitif";
    return [[Math.floor(seconds / 86400), "j"], [Math.floor(seconds / 3600) % 24, "h"], [Math.floor(seconds / 60) % 60, "min"]]
        .filter(([count]) => count > 0).map(([count, unit]) => `${count} ${unit}`).join(" ");
}

//The start identifies the ban when it ends, see lift
function auditTag(sanction) {
    return `Bot Histeria #${sanction.id} |`;
}

function auditReason(sanction, moderator) {
    return cut(`${sanction.id ? auditTag(sanction) : "Bot Histeria |"} Par ${moderator.username} | ` +
        `${durationText(sanction.expire && sanction.expire - sanction.created_at)} | ${sanction.reason}`, 512);
}

//Replaces the active sanction of the same type. Without the database the sanction has no id: it can be applied
//but will not end by itself. Active before it is really applied, so that a crash in between can't make it permanent
async function open(client, type, guild, user, moderator, seconds, reason) {
    let sanction = {
        id: null, guild: guild.id, user: user.id, type: type, reason: reason, moderator: moderator.id,
        created_at: now(), applied_at: now(), expire: seconds ? now() + seconds : null, token: crypto.randomBytes(16).toString("hex")
    };

    let timeout;
    let saving = save(client, sanction);
    try {
        sanction.id = await Promise.race([
            saving,
            new Promise((resolve, reject) => timeout = setTimeout(() => reject(new Error("pas de réponse")), DATABASE_TIMEOUT))
        ]);
    } catch (error) {
        console.error("Enregistrement d'une sanction : " + error.message);
        //The moderator is told that it is not recorded: if the database answers later, it must not be
        saving.then(id => closeOne(client, {id})).catch(() => {});
    }
    clearTimeout(timeout);
    return sanction;
}

async function save(client, sanction) {
    await close(client, sanction.guild, sanction.user, sanction.type);
    let {id, ...row} = sanction;
    return (await query(client.mysqldiscord, "INSERT INTO `sanction` SET ?", [row])).insertId;
}

//The sanction could not be applied
async function cancel(client, sanction) {
    if (sanction.id) await closeOne(client, sanction).catch(error => console.error("Annulation de la sanction " + sanction.id + " : " + error.message));
}

//Embed about someone, with their avatar
function card(user, title, color, text, fields, ids) {
    let avatar = user.displayAvatarURL({size: 256});
    return {
        author: {name: `${user.username} | ${title}`, icon_url: avatar}, color, description: text, thumbnail: {url: avatar}, image: bar(color),
        fields: fields.filter(({value}) => value), footer: {text: Object.entries(ids).filter(([, id]) => id).map(([label, id]) => `${label} : ${id}`).join(" | ")},
        timestamp: new Date().toISOString()
    };
}

//Embed for the member, in DM
function notice(guild, title, color, fields, text) {
    return {
        author: {name: guild.name, icon_url: guild.iconURL() ?? undefined}, title, color, description: text, image: bar(color),
        fields: fields.filter(({value}) => value), timestamp: new Date().toISOString()
    };
}

function answer(embed) {
    return {embeds: [embed], allowedMentions: {parse: [], repliedUser: true}};
}

function endText(sanction) {
    return sanction.expire && `<t:${sanction.expire}:f> (<t:${sanction.expire}:R>)`;
}

function lengthText(sanction) {
    return capitalize(durationText(sanction.expire && sanction.expire - sanction.created_at));
}

function capitalize(text) {
    return text[0].toUpperCase() + text.slice(1);
}

//Returns false when they can't receive it
async function warn(guild, user, sanction, moderator) {
    let ban = sanction.type === "ban";
    let text, components = [];
    if (sanction.id && sanction.guild === config.serverId && (ban ? appeal.pageOpen() : appeal.enabled())) {
        let button = new ButtonBuilder().setLabel("Faire appel");
        //A banned user shares no server with the bot, which can't answer them anymore: they need the page
        if (ban) button.setStyle(ButtonStyle.Link).setURL(`${config.appeal.url}?s=${sanction.token}`);
        else button.setStyle(ButtonStyle.Primary).setCustomId(`sanction:appeal:${sanction.id}`);
        components.push(new ActionRowBuilder().addComponents(button));
        text = "Si vous pensez que c'est une erreur, vous pouvez faire appel." + (ban ? " Le lien est personnel, ne le partagez pas." : "");
    }

    let embed = notice(guild, ban ? "Vous avez été banni" : "Vous avez été mute", COLORS[sanction.type], [
        {name: "Raison", value: cut(sanction.reason, 1000)},
        {name: "Modérateur", value: moderator.username, inline: true},
        {name: "Durée", value: lengthText(sanction), inline: true},
        {name: "Fin", value: endText(sanction)}
    ], text);
    try {
        await user.send({embeds: [embed], components});
        return true;
    } catch (error) {
        console.log("Impossible de dm " + (ban ? "le banni " : "le mute ") + guild.name + " erreur : " + error);
        return false;
    }
}

//Answer to the moderator. present: whether they were on the server
function report(user, sanction, moderator, warned, present = true) {
    let done = sanction.type === "ban" ? "banni" : "mute";
    return answer(card(user, `${done} ${sanction.expire ? "temporairement" : "définitivement"}`, COLORS[sanction.type], `${user} a été ${done} par ${moderator}`, [
        {name: "Raison", value: cut(sanction.reason, 1000)},
        {name: "Durée", value: lengthText(sanction), inline: true},
        {name: "Fin", value: endText(sanction), inline: true},
        {name: "Message privé", value: warned ? "Envoyé" : present ? "Non envoyé, ses messages privés sont fermés" : "Non envoyé, cette personne n'est pas sur le serveur"},
        {name: "Attention", value: !sanction.id && "La base de données ne répond pas, la sanction n'est pas enregistrée" +
            (sanction.expire ? " : **elle ne se terminera pas toute seule**, il faudra la retirer à la main." : ".")}
    ], {"ID utilisateur": user.id, "ID staff": moderator.id, "Sanction": sanction.id}));
}

function mutedRole(guild) {
    return guild.roles.cache.find(role => role.name === "Muted");
}

/* ------------------------------------------------------------------ *
 * End of the sanctions
 * ------------------------------------------------------------------ */

//Throws if it has to be tried again
async function lift(client, sanction) {
    let guild = client.guilds.cache.get(sanction.guild);
    if (!guild) return; //The bot left it
    if (!guild.available) throw new Error("serveur indisponible");

    try {
        if (sanction.type === "ban") {
            let ban = await guild.bans.fetch({user: sanction.user, force: true});
            //Unbanned then banned again by hand while the bot was down: this ban is not ours
            if (!ban.reason?.startsWith(auditTag(sanction))) return console.log(`Sanction ${sanction.id} : le ban a été remplacé, il reste en place`);
            await guild.bans.remove(sanction.user, `Bot Histeria | Fin du ban temporaire #${sanction.id}`);
        } else {
            let role = mutedRole(guild);
            if (!role) return;
            let member = await guild.members.fetch({user: sanction.user, force: true});
            if (member.roles.cache.has(role.id)) await member.roles.remove(role, `Bot Histeria | Fin du mute temporaire #${sanction.id}`);
        }
    } catch (error) {
        if (!GONE.includes(error.code)) throw error;
    }
}

let lifting = false;
let failed = new Set(); //Reported once, but tried again at each pass

async function liftExpired(client) {
    if (lifting) return;
    lifting = true;
    try {
        let rows = await query(client.mysqldiscord, "SELECT `id` FROM `sanction` WHERE `active` = 1 AND `expire` <= ?", [now()]);
        for (const {id} of rows) {
            let sanction = await get(client, id);
            if (!sanction.active) continue; //Closed or replaced since the beginning of the pass
            try {
                await lift(client, sanction);
            } catch (error) {
                if (!failed.has(id)) {
                    console.error("Fin de la sanction " + id + " : " + error);
                    client.log(`Impossible de retirer le ${sanction.type} temporaire de \`${sanction.user}\` (${error.message}), je réessaie toutes les minutes`, "staff")
                        .catch(console.error);
                }
                failed.add(id);
                continue;
            }
            failed.delete(id);
            await closeOne(client, sanction);
        }
    } finally {
        lifting = false;
    }
}

let timer = null;

//ready can fire again after a reconnection
async function start(client) {
    if (timer) return;
    timer = setInterval(() => liftExpired(client).catch(error => {
        console.error("Fin des sanctions : " + error);
        if (error.fatal) throw error; //Connection lost: nobody catches it, the bot restarts to reconnect
    }), CHECK_INTERVAL);
    await ensureTables(client);
    await appeal.start(client);
    await liftExpired(client);
    await checkMutes(client);
}

//Leaving the server removes the roles, coming back must not end the mute
async function onMemberAdd(client, member) {
    let rows = await query(client.mysqldiscord,
        "SELECT `id` FROM `sanction` WHERE `guild` = ? AND `user` = ? AND `type` = 'mute' AND `active` = 1 AND (`expire` IS NULL OR `expire` > ?)",
        [member.guild.id, member.id, now()]);
    let role = mutedRole(member.guild);
    if (rows.length && role) await muteAgain(client, member, role, rows[0].id);
}

async function muteAgain(client, member, role, id) {
    await member.roles.add(role, `Bot Histeria | Toujours mute (#${id})`);
    await query(client.mysqldiscord, "UPDATE `sanction` SET `applied_at` = ? WHERE `id` = ?", [now(), id]);
}

//What happened while the bot was down: role removed by hand, or lost by leaving and coming back.
//It also puts the muted members in the cache, without which Discord.js doesn't tell when their roles change
async function checkMutes(client) {
    let rows = await query(client.mysqldiscord, "SELECT `id`, `guild`, `user`, `applied_at` FROM `sanction` WHERE `type` = 'mute' AND `active` = 1 AND `applied_at` < ?",
        [now() - 60]); //The role of a new one may not be there yet
    for (const guild of client.guilds.cache.values()) {
        let mutes = rows.filter(row => row.guild === guild.id);
        let role = mutedRole(guild);
        if (!role || !guild.available) continue;

        for (let i = 0; i < mutes.length; i += 100) { //Limit of Discord
            let part = mutes.slice(i, i + 100);
            try {
                let members = await guild.members.fetch({user: part.map(({user}) => user)});
                for (const {id, user, applied_at} of part) {
                    let member = members.get(user);
                    if (!member || member.roles.cache.has(role.id)) continue;
                    if (member.joinedTimestamp / 1000 > applied_at) await muteAgain(client, member, role, id);
                    else await closeOne(client, {id});
                }
            } catch (error) {
                console.error("Vérification des mutes de " + guild.name + " : " + error);
            }
        }
    }
}

//Role removed by hand: the mute is over, it must not come back when they rejoin
async function onMemberUpdate(client, oldMember, member) {
    let role = mutedRole(member.guild);
    if (role && oldMember.roles.cache.has(role.id) && !member.roles.cache.has(role.id)) await close(client, member.guild.id, member.id, "mute");
}

async function onBanRemove(client, ban) {
    await close(client, ban.guild.id, ban.user.id, "ban");
}

/* ------------------------------------------------------------------ *
 * Appeal of a mute, in the DM
 * ------------------------------------------------------------------ */

async function onInteraction(client, interaction) {
    let [, action, id] = interaction.customId.split(":");
    let sanction = await get(client, id);
    let refusal = null;
    if (!appeal.enabled()) refusal = "Les appels sont fermés pour le moment.";
    else if (!sanction || sanction.user !== interaction.user.id || sanction.type !== "mute" || sanction.guild !== config.serverId) refusal = "Cette sanction n'existe pas.";
    else if (!sanction.active || (sanction.expire && sanction.expire <= now())) refusal = "Cette sanction est terminée.";
    else if (sanction.appealed_at) refusal = "Vous avez déjà fait appel de cette sanction, l'équipe a reçu votre message.";
    if (refusal) return interaction.reply({content: refusal, flags: MessageFlags.Ephemeral});

    switch (action) {
        case "appeal":
            return interaction.showModal(new ModalBuilder().setCustomId(`sanction:send:${sanction.id}`).setTitle("Faire appel du mute").addComponents(
                new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("text").setLabel("Pourquoi faut-il revoir la sanction ?")
                    .setStyle(TextInputStyle.Paragraph).setMinLength(appeal.MIN_TEXT).setMaxLength(appeal.MAX_TEXT))));

        case "send": {
            let {text, error} = appeal.checkText(interaction.fields.getTextInputValue("text"));
            if (error) return interaction.reply({content: error, flags: MessageFlags.Ephemeral});

            await interaction.deferReply({flags: MessageFlags.Ephemeral});
            let content;
            try {
                content = await appeal.appealSanction(client, sanction, interaction.user, text)
                    ? "Votre appel a été envoyé à l'équipe."
                    : "Vous avez déjà fait appel de cette sanction, l'équipe a reçu votre message.";
            } catch (error) {
                console.error("Appel de la sanction " + sanction.id + " : " + error.message);
                content = "L'envoi a échoué, réessayez dans quelques minutes. Votre texte :\n```\n" + text.replaceAll("`", "'") + "\n```";
            }
            return interaction.editReply({content});
        }
    }
}

module.exports = {
    start, onMemberAdd, onMemberUpdate, onBanRemove, onInteraction, liftExpired,
    parse, userId, findMember, mutedRole, open, cancel, close, warn, report, card, notice, answer, COLORS, auditReason, auditTag, cut
};
