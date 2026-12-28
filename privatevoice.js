const {ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ModalBuilder, OverwriteType, PermissionFlagsBits, Routes, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder} = require("discord.js");
const config = require("./config.json");

//Joining the creator channel opens a voice channel that belongs to the member, deleted when the last human leaves
//(a bot left alone is disconnected with it). The rooms are in the database: only a channel listed there is ever deleted.

const CATEGORY_MAX = 50;
const COOLDOWN = 10 * 1000; //Between two rooms created by the same member
const SETTLE = 10 * 1000; //Time for a move to show up in the voice states
const TRANSFER = 60 * 1000; //The owner may only have lost their connection
const CHECK_INTERVAL = 5 * 60 * 1000;
const RENAME_MAX = 2, RENAME_WINDOW = 10 * 60 * 1000; //Limit of Discord, discord.js waits for its end
const NOTICE_TIME = 30 * 1000;

const UNKNOWN_CHANNEL = 10003, NOT_IN_VOICE = 40032, INVALID_FORM = 50035;

const {Connect, ViewChannel} = PermissionFlagsBits;
const STAFF = [PermissionFlagsBits.MoveMembers, PermissionFlagsBits.ManageChannels];
//The @everyone deny applies to the bot too, and a voice channel can't be managed without Connect
const BOT = ViewChannel | Connect | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.MoveMembers |
    PermissionFlagsBits.SendMessages | PermissionFlagsBits.EmbedLinks | PermissionFlagsBits.ReadMessageHistory;
//Nothing more for the owner: Speak or SendMessages would lift a mute role, MuteMembers acts on the whole server,
//MoveMembers and ManageChannels would allow to kick the staff out. The panel does the rest.
const GUEST = ViewChannel | Connect;

const rooms = new Map(); //Channel id => {id, owner, locked, settled, renames, queue}
const busy = new Map(); //Member being given a room => they joined the creator channel again in the meantime
const created = new Map(); //Member => time of their last creation
const waiting = new Set(); //Members in the creator channel until the end of their cooldown
let loaded = false;
let timer = null;

function query(connection, sql, params = []) {
    return new Promise((resolve, reject) => {
        connection.query(sql, params, (err, results) => err ? reject(err) : resolve(results));
    });
}

function ensureTables(client) {
    return query(client.mysqldiscord,
        "CREATE TABLE IF NOT EXISTS `privateVoice` (" +
        "`channel` VARCHAR(20) NOT NULL PRIMARY KEY, " +
        "`owner` VARCHAR(20) NOT NULL, " +
        "`locked` TINYINT NOT NULL, " +
        "`created_at` INT NOT NULL) DEFAULT CHARSET=utf8mb4"
    );
}

function mainGuild(client) {
    return client.guilds.cache.get(config.serverId);
}

function newRoom(id, owner, locked) {
    return {id, owner, locked, settled: true, renames: [], queue: Promise.resolve()};
}

function ownedBy(user) {
    return [...rooms.values()].find(room => room.owner === user);
}

function isIn(guild, user, channel) {
    return guild.voiceStates.cache.get(user)?.channelId === channel;
}

//A member missing from the cache counts as a human: better keep a room than delete it with someone in it
function humansIn(guild, channel) {
    return [...guild.voiceStates.cache.values()].filter(state => state.channelId === channel && !state.member?.user.bot).map(state => state.id);
}

function cleanName(name) {
    //Control characters, invisible spaces and text direction changes. Cutting must not leave half an emoji
    name = name.replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu, " ").replace(/\s+/g, " ").trim();
    name = name.slice(0, 100).replace(/[\ud800-\udbff]$/, "").trim();
    return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name : "";
}

/* ------------------------------------------------------------------ *
 * Permissions
 * ------------------------------------------------------------------ */

function isStaffRole(role) {
    return role.id !== role.guild.id && (role.permissions.any(STAFF) || Object.values(config.tickets.roles).includes(role.id));
}

function isStaff(member) {
    return member.permissions.any(STAFF) || member.roles.cache.some(isStaffRole);
}

function change(overwrites, id, type, {allow = 0n, deny = 0n}) {
    let current = overwrites.get(id) ?? {id, type, allow: 0n, deny: 0n};
    overwrites.set(id, {...current, allow: (current.allow & ~deny) | allow, deny: (current.deny & ~allow) | deny});
}

function overwritesOf(channel) {
    return new Map(channel.permissionOverwrites.cache.map(({id, type, allow, deny}) => [id, {id, type, allow: allow.bitfield, deny: deny.bitfield}]));
}

function categoryOf(guild) {
    let creator = guild.channels.cache.get(config.privateVoice.creator);
    return creator?.parent ?? creator;
}

//Same permissions as the category. ViewChannel is never touched, so a hidden category gives hidden rooms
function baseOverwrites(guild, locked) {
    let overwrites = overwritesOf(categoryOf(guild));
    if (!locked) return overwrites;

    let staff = guild.roles.cache.filter(isStaffRole);
    //An allow on a role beats the deny on @everyone
    for (const overwrite of overwrites.values()) {
        if (!staff.has(overwrite.id)) overwrite.allow &= ~Connect;
    }
    change(overwrites, guild.id, OverwriteType.Role, {deny: Connect});
    for (const id of staff.keys()) {
        if (!((overwrites.get(id)?.deny ?? 0n) & Connect)) change(overwrites, id, OverwriteType.Role, {allow: Connect});
    }
    return overwrites;
}

//Discord refuses the whole request if the bot allows something it can't do itself. The denies are left as they are:
//dropping one in silence would open what the category closes
function toApi(guild, overwrites) {
    let own = categoryOf(guild).permissionsFor(guild.members.me);
    let grantable = own.bitfield;
    if (!own.has(PermissionFlagsBits.Administrator)) grantable &= ~PermissionFlagsBits.ManageRoles;
    return [...overwrites.values()].map(({id, type, allow, deny}) => ({id, type, allow: (allow & grantable).toString(), deny: deny.toString()}));
}

//Not channel.edit(): it always sends a name key, which discord.js queues behind a rename that waits for its rate limit
function patch(client, room, body) {
    return client.rest.patch(Routes.channel(room.id), {body, reason: "Vocal privé"});
}

//One at a time and from the current state, or two quick clicks would undo each other
function updateOverwrites(client, room, update) {
    let result = room.queue.then(async () => {
        let guild = mainGuild(client);
        let channel = await guild.channels.fetch(room.id, {force: true});
        await patch(client, room, {permission_overwrites: toApi(guild, update(overwritesOf(channel), guild))});
    });
    room.queue = result.catch(() => {});
    return result;
}

function setAccess(client, room, users, allowed) {
    return updateOverwrites(client, room, overwrites => {
        for (const user of users) {
            if (allowed) {
                change(overwrites, user, OverwriteType.Member, {allow: GUEST});
            } else {
                change(overwrites, user, OverwriteType.Member, {deny: Connect});
                overwrites.get(user).allow &= ~ViewChannel; //Back to what their roles show them
            }
        }
        return overwrites;
    });
}

async function setLocked(client, room, locked) {
    await updateOverwrites(client, room, (overwrites, guild) => {
        let base = baseOverwrites(guild, locked);
        for (const overwrite of overwrites.values()) {
            if (overwrite.type === OverwriteType.Member) base.set(overwrite.id, overwrite);
        }
        return base;
    });
    room.locked = locked;
    await query(client.mysqldiscord, "UPDATE `privateVoice` SET `locked` = ? WHERE `channel` = ?", [locked ? 1 : 0, room.id]);
}

/* ------------------------------------------------------------------ *
 * Life of a room
 * ------------------------------------------------------------------ */

async function forget(client, room) {
    rooms.delete(room.id);
    clearTimeout(room.transfer);
    clearTimeout(room.arrival);
    await query(client.mysqldiscord, "DELETE FROM `privateVoice` WHERE `channel` = ?", [room.id]);
}

async function remove(client, room) {
    rooms.delete(room.id); //First, so that nobody is sent to it anymore
    try {
        await mainGuild(client).channels.delete(room.id, "Vocal privé vide");
    } catch (error) {
        if (error.code !== UNKNOWN_CHANNEL) {
            room.settled = true;
            rooms.set(room.id, room); //The next check tries again
            throw error;
        }
    }
    await forget(client, room);
}

//Deletes the room if it is empty, looks for a new owner if theirs left
async function check(client, room) {
    if (!room.settled || rooms.get(room.id) !== room) return;
    let guild = mainGuild(client);
    if (!guild?.available) return; //During an outage of Discord everything looks empty
    if (!guild.channels.cache.has(room.id)) return forget(client, room);

    let humans = humansIn(guild, room.id);
    if (!humans.length) return remove(client, room);
    if (!humans.includes(room.owner)) scheduleTransfer(client, room);
}

function scheduleTransfer(client, room) {
    if (room.transfer) return;
    room.transfer = setTimeout(() => {
        room.transfer = null;
        transfer(client, room).catch(error => console.error("Transfert d'un vocal privé :", error));
    }, TRANSFER);
}

async function transfer(client, room) {
    if (rooms.get(room.id) !== room) return;
    let guild = mainGuild(client);
    let humans = humansIn(guild, room.id);
    if (!humans.length || humans.includes(room.owner)) return;

    //One room each. Whoever has another one is about to lose it, since they are here
    let next = humans.find(user => !ownedBy(user));
    if (!next) return scheduleTransfer(client, room);

    let previous = room.owner;
    room.owner = next;
    try {
        await query(client.mysqldiscord, "UPDATE `privateVoice` SET `owner` = ? WHERE `channel` = ?", [next, room.id]);
    } catch (error) {
        room.owner = previous;
        throw error;
    }
    await setAccess(client, room, [next], true);
    await sendPanel(client, room, `<@${next}> est maintenant propriétaire de ce vocal.`);
}

//False if the member is not in the creator channel anymore
async function moveInto(client, guild, user, room) {
    if (!isIn(guild, user, config.privateVoice.creator)) return false;

    //The voice states are updated after the answer of Discord: until then the room looks empty
    room.settled = false;
    clearTimeout(room.arrival);
    room.arrival = setTimeout(() => {
        room.settled = true;
        check(client, room).catch(error => console.error("Vocal privé :", error));
    }, SETTLE);

    try {
        await guild.voiceStates.cache.get(user).setChannel(room.id, "Vocal privé");
        return true;
    } catch (error) {
        clearTimeout(room.arrival);
        room.settled = true;
        if (error.code === NOT_IN_VOICE) return false;
        throw error;
    }
}

async function create(client, guild, user) {
    let category = categoryOf(guild);
    if (category.type === ChannelType.GuildCategory && category.children.cache.size >= CATEGORY_MAX) {
        return tell(guild, user, "Il y a trop de vocaux ouverts pour l'instant, réessaie plus tard.");
    }
    await query(client.mysqldiscord, "SELECT 1"); //No room if it can't be saved

    let locked = config.privateVoice.locked;
    let overwrites = baseOverwrites(guild, locked);
    change(overwrites, user, OverwriteType.Member, {allow: GUEST});
    change(overwrites, client.user.id, OverwriteType.Member, {allow: BOT});
    let member = await guild.members.fetch(user);
    let channel = await guild.channels.create({
        name: cleanName("Vocal de " + member.displayName),
        type: ChannelType.GuildVoice,
        parent: category.type === ChannelType.GuildCategory ? category.id : null,
        permissionOverwrites: toApi(guild, overwrites),
        reason: "Vocal privé de " + user
    });

    let room = newRoom(channel.id, user, locked);
    room.settled = false;
    rooms.set(room.id, room);
    let moved;
    try {
        await query(client.mysqldiscord, "INSERT INTO `privateVoice` (`channel`, `owner`, `locked`, `created_at`) VALUES (?, ?, ?, ?)",
            [room.id, user, locked ? 1 : 0, Math.floor(Date.now() / 1000)]);
        moved = await moveInto(client, guild, user, room);
    } catch (error) {
        await remove(client, room).catch(error => console.error("Suppression d'un vocal privé :", error));
        throw error;
    }
    if (!moved) {
        room.settled = true;
        return check(client, room);
    }

    //The room works without its panel, and may already be gone
    await sendPanel(client, room, `<@${user}>`).catch(error => {
        if (rooms.has(room.id)) console.error("Panneau d'un vocal privé :", error);
    });
}

async function giveRoom(client, guild, user) {
    if (!isIn(guild, user, config.privateVoice.creator)) return;

    let room = ownedBy(user);
    if (room && !guild.channels.cache.has(room.id)) {
        await forget(client, room);
        room = null;
    }
    if (room) {
        try {
            if (!await moveInto(client, guild, user, room)) await check(client, room);
            return;
        } catch (error) {
            //It may have been deleted in the meantime: they get a new one
            if (rooms.has(room.id) && error.code !== UNKNOWN_CHANNEL) throw error;
        }
    }

    let left = (created.get(user) ?? 0) + COOLDOWN - Date.now();
    if (left > 0) {
        if (waiting.has(user)) return;
        waiting.add(user);
        setTimeout(() => {
            waiting.delete(user);
            enter(client, guild, user);
        }, left);
        return;
    }
    created.set(user, Date.now());
    await create(client, guild, user);
}

//Never rejects
async function enter(client, guild, user) {
    if (busy.has(user)) {
        busy.set(user, true);
        return;
    }
    busy.set(user, false);
    try {
        await giveRoom(client, guild, user);
    } catch (error) {
        console.error(`Vocal privé de ${user} :`, error);
        await tell(guild, user, "Impossible de créer ton vocal pour l'instant, réessaie plus tard.");
    }
    let again = busy.get(user);
    busy.delete(user);
    if (again) await enter(client, guild, user);
}

//In the chat of the creator channel, where the member still is
async function tell(guild, user, text) {
    if (!isIn(guild, user, config.privateVoice.creator)) return;
    try {
        let message = await guild.channels.cache.get(config.privateVoice.creator).send({content: `<@${user}> ${text}`, allowedMentions: {users: [user]}});
        setTimeout(() => message.delete().catch(() => {}), NOTICE_TIME);
    } catch (error) {
        console.error("Vocal privé, message non envoyé : " + error);
    }
}

async function onVoiceState(client, oldState, newState) {
    if (oldState.channelId === newState.channelId || newState.guild.id !== config.serverId || !loaded) return;

    let joined = rooms.get(newState.channelId);
    if (joined?.owner === newState.id) {
        clearTimeout(joined.arrival);
        joined.settled = true;
    }

    //Started before the check: an owner who comes back to the creator channel must not lose their room
    let entering = newState.channelId === config.privateVoice.creator && !newState.member?.user.bot ? enter(client, newState.guild, newState.id) : null;
    let left = rooms.get(oldState.channelId);
    if (left) await check(client, left);
    await entering;
}

//Also catches what was missed while the bot was down or disconnected
async function sweep(client) {
    let guild = mainGuild(client);
    if (!guild?.available) return;

    if (!loaded) {
        await ensureTables(client);
        for (const row of await query(client.mysqldiscord, "SELECT * FROM `privateVoice`")) {
            if (row.channel !== config.privateVoice.creator && !rooms.has(row.channel)) rooms.set(row.channel, newRoom(row.channel, row.owner, row.locked === 1));
        }
        loaded = true;
    }

    //A bot must be recognised as such
    for (const state of [...guild.voiceStates.cache.values()]) {
        if (!state.member && (rooms.has(state.channelId) || state.channelId === config.privateVoice.creator)) await guild.members.fetch(state.id).catch(() => {});
    }
    for (const room of [...rooms.values()]) {
        await check(client, room).catch(error => console.error("Vocal privé :", error));
    }
    for (const user of humansIn(guild, config.privateVoice.creator)) await enter(client, guild, user);

    for (const [user, time] of created) {
        if (Date.now() - time > COOLDOWN) created.delete(user);
    }
}

//ready can fire again after a reconnection
async function start(client) {
    if (!timer) timer = setInterval(() => sweep(client).catch(error => console.error("Vocaux privés :", error)), CHECK_INTERVAL);
    await sweep(client);
}

/* ------------------------------------------------------------------ *
 * Control panel
 * ------------------------------------------------------------------ */

function panel(room) {
    let button = (action, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId("voice:" + action).setLabel(label).setStyle(style);
    let select = (action, text) => new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder().setCustomId("voice:" + action).setPlaceholder(text).setMinValues(1).setMaxValues(10));
    return {
        embeds: [{
            title: "Vocal privé",
            color: config.color,
            description: `Propriétaire : <@${room.owner}>\n` +
                (room.locked ? "🔒 **Fermé** : seules les personnes invitées peuvent entrer." : "🔓 **Ouvert** : tout le monde peut entrer.") +
                "\n\nLe salon est supprimé quand la dernière personne le quitte. Si le propriétaire part, quelqu'un d'autre le devient au bout d'une minute."
        }],
        components: [
            new ActionRowBuilder().addComponents(
                room.locked ? button("open", "Ouvrir", ButtonStyle.Success) : button("lock", "Fermer", ButtonStyle.Danger),
                button("rename", "Renommer"),
                button("limit", "Limite de membres")),
            select("invite", "Inviter quelqu'un"),
            select("remove", "Retirer quelqu'un")
        ]
    };
}

async function sendPanel(client, room, content) {
    let channel = mainGuild(client).channels.cache.get(room.id);
    if (!channel) return;
    let previous = room.panel;
    let message = await channel.send({content, ...panel(room), allowedMentions: {users: [room.owner]}});
    room.panel = message.id;
    if (previous) await channel.messages.delete(previous).catch(() => {});
}

function inputModal(action, title, label, max, value) {
    return new ModalBuilder().setCustomId("voice:" + action).setTitle(title).addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("value").setLabel(label).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(max).setValue(value)));
}

function renameRefusal(room) {
    room.renames = room.renames.filter(time => Date.now() - time < RENAME_WINDOW);
    if (room.renames.length < RENAME_MAX) return null;
    return `Discord limite les changements de nom, réessaie <t:${Math.ceil((room.renames[0] + RENAME_WINDOW) / 1000)}:R>.`;
}

async function rename(client, room, value) {
    let name = cleanName(value);
    if (!name) return "Ce nom est vide.";
    let refusal = renameRefusal(room);
    if (refusal) return refusal;

    let time = Date.now();
    room.renames.push(time);
    //The bot may not know about every rename, after a restart for example. The request then waits for minutes
    let timeout;
    let late = new Promise(resolve => timeout = setTimeout(() => resolve(true), 5000));
    try {
        if (await Promise.race([patch(client, room, {name}), late]) === true) return "Discord limite les changements de nom : le nouveau nom sera appliqué dans quelques minutes.";
    } catch (error) {
        room.renames = room.renames.filter(rename => rename !== time);
        if (error.code === INVALID_FORM) return "Discord refuse ce nom, choisis-en un autre.";
        throw error;
    } finally {
        clearTimeout(timeout);
    }
    return "Le vocal a été renommé.";
}

async function limit(client, room, value) {
    if (!/^\d{1,2}$/.test(value.trim())) return "Donne un nombre entre 0 et 99 (0 pour ne pas mettre de limite).";
    let max = Number(value);
    await patch(client, room, {user_limit: max});
    return max ? `Le vocal est limité à ${max} membre(s).` : "Le vocal n'a plus de limite.";
}

async function membersOf(guild, users) {
    let members = await Promise.all(users.map(user => guild.members.fetch(user).catch(() => null)));
    return members.filter(member => member);
}

async function invite(client, room, guild, users) {
    let members = await membersOf(guild, users);
    if (!members.length) return "Cette personne n'est pas sur le serveur.";
    await setAccess(client, room, members.map(member => member.id), true);
    return `${members.join(", ")} : accès donné à <#${room.id}>.`;
}

async function removeMembers(client, room, guild, users) {
    let members = await membersOf(guild, users);
    let kept = members.filter(member => member.id === room.owner || member.id === client.user.id || isStaff(member));
    let removed = members.filter(member => !kept.includes(member));
    if (removed.length) {
        await setAccess(client, room, removed.map(member => member.id), false);
        for (const member of removed) {
            if (!isIn(guild, member.id, room.id)) continue;
            await member.voice.disconnect("Retiré d'un vocal privé").catch(error => {
                if (error.code !== NOT_IN_VOICE) throw error;
            });
        }
    }
    return [
        removed.length ? `${removed.join(", ")} : accès retiré.` : "",
        kept.length ? `${kept.join(", ")} : impossible de retirer le propriétaire ou un membre du staff.` : ""
    ].filter(line => line).join("\n") || "Cette personne n'est pas sur le serveur.";
}

async function act(client, interaction, room, action) {
    switch (action) {
        case "open":
        case "lock":
            await setLocked(client, room, action === "lock");
            await interaction.message.edit(panel(room));
            return room.locked ? "Le vocal est fermé : seules les personnes invitées peuvent entrer." : "Le vocal est ouvert à tous.";

        case "invite": return invite(client, room, interaction.guild, interaction.values);
        case "remove": return removeMembers(client, room, interaction.guild, interaction.values);
        case "name": return rename(client, room, interaction.fields.getTextInputValue("value"));
        case "size": return limit(client, room, interaction.fields.getTextInputValue("value"));
    }
    return "Cette action n'existe plus.";
}

async function onInteraction(client, interaction) {
    let refuse = content => interaction.reply({content, flags: MessageFlags.Ephemeral});
    if (!loaded) return refuse("Le bot démarre, réessaie dans un instant.");
    let room = rooms.get(interaction.channelId);
    if (!room) return refuse("Ce salon n'est pas un vocal privé.");
    if (interaction.user.id !== room.owner && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
        return refuse("Seul le propriétaire du vocal peut faire ça.");
    }

    let action = interaction.customId.split(":")[1];
    if (action === "rename") {
        let refusal = renameRefusal(room);
        if (refusal) return refuse(refusal);
        return interaction.showModal(inputModal("name", "Renommer le vocal", "Nouveau nom", 100, interaction.channel?.name ?? ""));
    }
    if (action === "limit") {
        return interaction.showModal(inputModal("size", "Limite de membres", "Nombre maximum (0 : pas de limite)", 2, String(interaction.channel?.userLimit ?? 0)));
    }

    await interaction.deferReply({flags: MessageFlags.Ephemeral});
    let content;
    try {
        content = await act(client, interaction, room, action);
    } catch (error) {
        console.error(`Vocal privé ${room.id}, ${action} :`, error);
        content = "Une erreur est survenue, réessaie dans un instant.";
    }
    await interaction.editReply({content, allowedMentions: {parse: []}});
}

module.exports = {start, onVoiceState, onInteraction};
