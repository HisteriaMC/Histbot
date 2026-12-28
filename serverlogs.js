const {AuditLogEvent: Action, GuildAuditLogsEntry, PermissionFlagsBits} = require("discord.js");
const config = require("./config.json");

//Every action of the main server, in the config.serverLogs channel. Everything comes from the raw gateway packets:
//they arrive before discord.js changes its cache, so what is about to change or disappear can still be read there,
//and they exist for uncached messages and members too, without partials.
//Admin actions come from the audit log (who and why), the packets only cover what it doesn't.

const TICK = 2000;
const HOLD = 3000; //An action and its audit log entry come separately, in any order: time to match them
const RECENT = 30 * 1000;
const MAX_WAITING = 500;
const MAX_EMBEDS = 10, MAX_CHARS = 6000; //Discord limits, per message
const MAX_CONTENT = 3300; //The rest of the description is for the other lines

const GREEN = 0x57F287, RED = 0xED4245, ORANGE = 0xE67E22, BLUE = 0x3498DB, GREY = 0x95A5A6;

//[title, colour, kind of target]
const ACTIONS = {
    [Action.GuildUpdate]: ["Serveur modifié", ORANGE],
    [Action.ChannelCreate]: ["Salon créé", GREEN, "channel"],
    [Action.ChannelUpdate]: ["Salon modifié", ORANGE, "channel"],
    [Action.ChannelDelete]: ["Salon supprimé", RED, "channel"],
    [Action.ChannelOverwriteCreate]: ["Permissions de salon ajoutées", ORANGE, "channel"],
    [Action.ChannelOverwriteUpdate]: ["Permissions de salon modifiées", ORANGE, "channel"],
    [Action.ChannelOverwriteDelete]: ["Permissions de salon retirées", ORANGE, "channel"],
    [Action.MemberKick]: ["Membre expulsé", RED, "user"],
    [Action.MemberPrune]: ["Membres inactifs expulsés", RED],
    [Action.MemberBanAdd]: ["Membre banni", RED, "user"],
    [Action.MemberBanRemove]: ["Membre débanni", GREEN, "user"],
    [Action.MemberUpdate]: ["Membre modifié", ORANGE, "user"],
    [Action.MemberRoleUpdate]: ["Rôles d'un membre modifiés", ORANGE, "user"],
    [Action.MemberMove]: ["Déplacement en vocal par un modérateur", BLUE],
    [Action.MemberDisconnect]: ["Déconnexion du vocal par un modérateur", ORANGE],
    [Action.BotAdd]: ["Bot ajouté", ORANGE, "user"],
    [Action.RoleCreate]: ["Rôle créé", GREEN, "role"],
    [Action.RoleUpdate]: ["Rôle modifié", ORANGE, "role"],
    [Action.RoleDelete]: ["Rôle supprimé", RED, "role"],
    [Action.InviteCreate]: ["Invitation créée", GREEN, "invite"],
    [Action.InviteUpdate]: ["Invitation modifiée", ORANGE, "invite"],
    [Action.InviteDelete]: ["Invitation supprimée", RED, "invite"],
    [Action.WebhookCreate]: ["Webhook créé", GREEN, "webhook"],
    [Action.WebhookUpdate]: ["Webhook modifié", ORANGE, "webhook"],
    [Action.WebhookDelete]: ["Webhook supprimé", RED, "webhook"],
    [Action.EmojiCreate]: ["Émoji ajouté", GREEN, "emoji"],
    [Action.EmojiUpdate]: ["Émoji modifié", ORANGE, "emoji"],
    [Action.EmojiDelete]: ["Émoji supprimé", RED, "emoji"],
    [Action.MessageDelete]: ["Message supprimé par un modérateur", RED, "user"],
    [Action.MessageBulkDelete]: ["Messages supprimés en masse", RED],
    [Action.MessagePin]: ["Message épinglé", BLUE, "user"],
    [Action.MessageUnpin]: ["Message désépinglé", BLUE, "user"],
    [Action.IntegrationCreate]: ["Intégration ajoutée", ORANGE, "integration"],
    [Action.IntegrationUpdate]: ["Intégration modifiée", ORANGE, "integration"],
    [Action.IntegrationDelete]: ["Intégration supprimée", RED, "integration"],
    [Action.StageInstanceCreate]: ["Conférence commencée", GREEN],
    [Action.StageInstanceUpdate]: ["Conférence modifiée", ORANGE],
    [Action.StageInstanceDelete]: ["Conférence terminée", GREY],
    [Action.StickerCreate]: ["Autocollant ajouté", GREEN, "sticker"],
    [Action.StickerUpdate]: ["Autocollant modifié", ORANGE, "sticker"],
    [Action.StickerDelete]: ["Autocollant supprimé", RED, "sticker"],
    [Action.GuildScheduledEventCreate]: ["Évènement créé", GREEN, "event"],
    [Action.GuildScheduledEventUpdate]: ["Évènement modifié", ORANGE, "event"],
    [Action.GuildScheduledEventDelete]: ["Évènement supprimé", RED, "event"],
    [Action.ThreadCreate]: ["Fil créé", GREEN, "thread"],
    [Action.ThreadUpdate]: ["Fil modifié", ORANGE, "thread"],
    [Action.ThreadDelete]: ["Fil supprimé", RED, "thread"],
    [Action.ApplicationCommandPermissionUpdate]: ["Permissions d'une commande modifiées", ORANGE],
    [Action.SoundboardSoundCreate]: ["Son ajouté", GREEN, "sound"],
    [Action.SoundboardSoundUpdate]: ["Son modifié", ORANGE, "sound"],
    [Action.SoundboardSoundDelete]: ["Son supprimé", RED, "sound"],
    [Action.AutoModerationRuleCreate]: ["Règle AutoMod créée", GREEN, "rule"],
    [Action.AutoModerationRuleUpdate]: ["Règle AutoMod modifiée", ORANGE, "rule"],
    [Action.AutoModerationRuleDelete]: ["Règle AutoMod supprimée", RED, "rule"],
    [Action.AutoModerationBlockMessage]: ["Message bloqué par AutoMod", RED, "user"],
    [Action.AutoModerationUserCommunicationDisabled]: ["Membre exclu temporairement par AutoMod", RED, "user"],
    [Action.AutoModerationQuarantineUser]: ["Membre mis en quarantaine par AutoMod", RED, "user"],
    [Action.OnboardingPromptCreate]: ["Question d'accueil créée", GREEN],
    [Action.OnboardingPromptUpdate]: ["Question d'accueil modifiée", ORANGE],
    [Action.OnboardingPromptDelete]: ["Question d'accueil supprimée", RED],
    [Action.OnboardingCreate]: ["Accueil des membres créé", GREEN],
    [Action.OnboardingUpdate]: ["Accueil des membres modifié", ORANGE],
    [Action.HomeSettingsCreate]: ["Guide du serveur créé", GREEN],
    [Action.HomeSettingsUpdate]: ["Guide du serveur modifié", ORANGE],
    [Action.VoiceChannelStatusCreate]: ["Statut de salon vocal modifié", BLUE, "channel"],
    [Action.VoiceChannelStatusDelete]: ["Statut de salon vocal retiré", GREY, "channel"]
};

//AutoMod already posts its alerts in its own channel, next to the block logged here
const IGNORED_ACTIONS = [Action.AutoModerationFlagToChannel];
const AUTOMOD = [Action.AutoModerationBlockMessage, Action.AutoModerationUserCommunicationDisabled, Action.AutoModerationQuarantineUser];

//kind: [label, cache of the guild where the name can be found]
const KINDS = {
    user: ["Membre"], channel: ["Salon", "channels"], thread: ["Fil", "channels"], role: ["Rôle", "roles"], invite: ["Invitation"],
    webhook: ["Webhook"], emoji: ["Émoji", "emojis"], sticker: ["Autocollant", "stickers"], event: ["Évènement", "scheduledEvents"],
    integration: ["Intégration"], rule: ["Règle", "autoModerationRules"], sound: ["Son", "soundboardSounds"]
};

//Keys of the audit log changes, an unknown one is shown as it is
const LABELS = {
    name: "Nom", topic: "Sujet", nsfw: "Réservé aux adultes", bitrate: "Débit", user_limit: "Limite de membres", type: "Type",
    rate_limit_per_user: "Mode lent", default_thread_rate_limit_per_user: "Mode lent des fils", position: "Position",
    auto_archive_duration: "Archivage après", default_auto_archive_duration: "Archivage des fils après", archived: "Archivé", locked: "Verrouillé",
    available_tags: "Tags", parent_id: "Catégorie", color: "Couleur", colors: "Couleurs", hoist: "Affiché séparément", mentionable: "Mentionnable",
    icon_hash: "Icône", unicode_emoji: "Icône", nick: "Pseudo", mute: "Micro coupé sur le serveur", deaf: "Casque coupé sur le serveur",
    communication_disabled_until: "Jusqu'au", code: "Code", channel_id: "Salon", max_uses: "Utilisations max", max_age: "Expire après",
    temporary: "Membre temporaire", uses: "Utilisations", avatar_hash: "Avatar", description: "Description", owner_id: "Propriétaire",
    splash_hash: "Image d'invitation", discovery_splash_hash: "Image de découverte", banner_hash: "Bannière", image_hash: "Image",
    afk_channel_id: "Salon AFK", afk_timeout: "Délai AFK", system_channel_id: "Salon système", rules_channel_id: "Salon des règles",
    public_updates_channel_id: "Salon des modérateurs", safety_alerts_channel_id: "Salon des alertes", widget_channel_id: "Salon du widget",
    widget_enabled: "Widget", mfa_level: "2FA obligatoire pour modérer", verification_level: "Niveau de vérification",
    explicit_content_filter: "Filtre de contenu", default_message_notifications: "Notifications", vanity_url_code: "Lien personnalisé",
    preferred_locale: "Langue", premium_progress_bar_enabled: "Barre de boost", tags: "Émoji associé", enabled: "Activé",
    scheduled_start_time: "Début", scheduled_end_time: "Fin", location: "Lieu", emoji_name: "Émoji", volume: "Volume", invitable: "Invitations permises", status: "Statut",
    title: "Titre", actions: "Actions", trigger_type: "Déclencheur", trigger_metadata: "Réglages",
    $add_keyword_filter: "Mots ajoutés", $remove_keyword_filter: "Mots retirés"
};

const VALUES = {
    type: {0: "Textuel", 2: "Vocal", 4: "Catégorie", 5: "Annonces", 10: "Fil d'annonce", 11: "Fil public", 12: "Fil privé", 13: "Conférence", 15: "Forum", 16: "Média"},
    verification_level: ["Aucun", "Faible", "Moyen", "Élevé", "Maximum"],
    explicit_content_filter: ["Désactivé", "Membres sans rôle", "Tous les membres"],
    default_message_notifications: ["Tous les messages", "Mentions seulement"],
    mfa_level: ["non", "oui"],
    status: {1: "Prévu", 2: "En cours", 3: "Terminé", 4: "Annulé"},
    trigger_type: {1: "Mots interdits", 3: "Spam", 4: "Listes de mots de Discord", 5: "Trop de mentions", 6: "Profil"}
};

const SECONDS = ["rate_limit_per_user", "default_thread_rate_limit_per_user", "max_age", "afk_timeout"];
const MINUTES = ["auto_archive_duration", "default_auto_archive_duration"];
const DATES = ["communication_disabled_until", "scheduled_start_time", "scheduled_end_time"];
const SHOWN_WHEN_EMPTY = {max_age: "jamais", max_uses: "illimitées"};
const HIDDEN = ["id", "guild_id", "application_id", "inviter_id", "flags", "privacy_level", "entity_type", "format_type", "event_type", "asset"];

const PERMISSIONS = {
    Administrator: "**Administrateur**", ManageGuild: "Gérer le serveur", ManageRoles: "Gérer les rôles / permissions", ManageChannels: "Gérer les salons",
    KickMembers: "Expulser des membres", BanMembers: "Bannir des membres", ModerateMembers: "Exclure temporairement", ViewAuditLog: "Voir les logs du serveur",
    ManageMessages: "Gérer les messages", PinMessages: "Épingler des messages", ManageThreads: "Gérer les fils", ManageWebhooks: "Gérer les webhooks",
    ManageNicknames: "Gérer les pseudos", ChangeNickname: "Changer de pseudo", ManageEvents: "Gérer les évènements", CreateEvents: "Créer des évènements",
    ManageGuildExpressions: "Gérer les émojis et sons", CreateGuildExpressions: "Créer des émojis et sons", MentionEveryone: "Mentionner @everyone et tous les rôles",
    ViewChannel: "Voir le salon", SendMessages: "Envoyer des messages", SendMessagesInThreads: "Envoyer des messages dans les fils",
    CreatePublicThreads: "Créer des fils publics", CreatePrivateThreads: "Créer des fils privés", ReadMessageHistory: "Voir les anciens messages",
    EmbedLinks: "Intégrer des liens", AttachFiles: "Joindre des fichiers", AddReactions: "Ajouter des réactions", CreateInstantInvite: "Créer une invitation",
    UseExternalEmojis: "Émojis externes", UseExternalStickers: "Autocollants externes", UseApplicationCommands: "Commandes d'application",
    UseExternalApps: "Applications externes", SendTTSMessages: "Messages TTS", SendVoiceMessages: "Messages vocaux", SendPolls: "Créer des sondages",
    BypassSlowmode: "Ignorer le mode lent", Connect: "Se connecter", Speak: "Parler", Stream: "Vidéo / partage d'écran", UseVAD: "Détection de la voix",
    PrioritySpeaker: "Voix prioritaire", MuteMembers: "Couper le micro des membres", DeafenMembers: "Mettre en sourdine des membres",
    MoveMembers: "Déplacer des membres", UseSoundboard: "Soundboard", UseExternalSounds: "Sons externes", SetVoiceChannelStatus: "Statut du salon vocal",
    UseEmbeddedActivities: "Activités", RequestToSpeak: "Demander la parole", ViewGuildInsights: "Voir les statistiques"
};

let recent = []; //Everything of the last seconds, sent or not, to match the actions with their audit log entry
let pending = []; //Not old enough to be matched
let outbox = []; //Embeds ready to be sent
let dropped = 0;
let sending = false;
const warned = new Set();
//events/messageCreate.js changes message.content to look for its keywords, this keeps what was really written
const contents = new WeakMap();

function warnOnce(key, ...text) {
    if (warned.has(key)) return;
    warned.add(key);
    console.error("Logs du serveur :", ...text);
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

function cut(text, max) {
    return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

//In a code span nothing written by a member is a mention, a link or markdown
function inline(text, max = 300) {
    return "`" + (cut(String(text ?? "").replaceAll("`", "ˋ").replace(/\s+/g, " ").trim(), max) || " ") + "`";
}

function block(text, max) {
    return "```\n" + cut(text.replace(/`(?=`)/g, "`\u200b"), max) + "\n```";
}

function time(date, style = "f") {
    return `<t:${Math.floor(new Date(date).getTime() / 1000)}:${style}>`;
}

function createdAt(id) {
    return Number(BigInt(id) >> 22n) + 1420070400000;
}

function userText(client, id, name = client.users.cache.get(id)?.username) {
    return `<@${id}> (${name ? inline(name) + " · " : ""}\`${id}\`)`;
}

function roleText(guild, id, name) {
    if (id === guild.id) return "@everyone";
    name = name ?? guild.roles.cache.get(id)?.name;
    return `<@&${id}>` + (name ? ` (${inline(name)})` : "");
}

function channelText(guild, id) {
    let name = guild.channels.cache.get(id)?.name;
    return `<#${id}>` + (name ? ` (${inline(name)})` : "");
}

function duration(seconds) {
    for (const [size, unit] of [[86400, "j"], [3600, "h"], [60, "min"]]) if (seconds >= size && seconds % size === 0) return seconds / size + " " + unit;
    return seconds + " s";
}

function permissionNames(bits) {
    let names = [];
    for (const [name, bit] of Object.entries(PermissionFlagsBits)) {
        if (!(bits & bit)) continue;
        bits &= ~bit; //Some flags have two names
        names.push(PERMISSIONS[name] ?? (name === "ManageEmojisAndStickers" ? PERMISSIONS.ManageGuildExpressions : name));
    }
    for (let i = 0n; bits >> i; i++) if (bits >> i & 1n) names.push("permission inconnue " + i);
    return names.join(", ");
}

//Overwrites have three states, going back to the default is not the same as a refusal
function overwriteLines(before, after) {
    let bits = value => BigInt(value ?? 0);
    let allowed = bits(after.allow) & ~bits(before.allow), denied = bits(after.deny) & ~bits(before.deny);
    let reset = (bits(before.allow) | bits(before.deny)) & ~(bits(after.allow) | bits(after.deny));
    return [["✅ Autorisé", allowed], ["⛔ Refusé", denied], ["➖ Par défaut", reset]]
        .filter(([, value]) => value).map(([label, value]) => `${label} : ${permissionNames(value)}`);
}

function overwriteTarget(client, guild, {id, type, role_name: name}) {
    return String(type) === "1" || type === "member" ? userText(client, id) : roleText(guild, id, name);
}

/* ------------------------------------------------------------------ *
 * Audit log
 * ------------------------------------------------------------------ */

function isEmpty(value) {
    return value == null || value === "" || value === false || value === 0 || (Array.isArray(value) && !value.length);
}

function valueText(client, key, value) {
    if (key in SHOWN_WHEN_EMPTY && value === 0) return SHOWN_WHEN_EMPTY[key];
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "aucun";
    if (VALUES[key]?.[value]) return VALUES[key][value];
    if (typeof value === "boolean") return value ? "oui" : "non";
    if (SECONDS.includes(key)) return value ? duration(value) : "aucun";
    if (MINUTES.includes(key)) return duration(value * 60);
    if (DATES.includes(key)) return time(value) + ` (${time(value, "R")})`;
    if (key === "bitrate") return value / 1000 + " kbps";
    if (key === "color") return value ? "#" + value.toString(16).padStart(6, "0") : "aucune";
    if (key === "owner_id") return userText(client, value);
    if (key === "channel_id" || key === "parent_id" || key.endsWith("_channel_id")) return `<#${value}>`;
    if (Array.isArray(value) && value.every(item => typeof item !== "object" || item?.name)) return inline(value.map(item => item.name ?? item).join(", "));
    if (typeof value === "object") return "(non détaillé)";
    return inline(value);
}

function changeLines(client, guild, entry, kind) {
    let changes = entry.changes ?? [];
    if (entry.options?.id) { //Overwrites of a channel
        let side = name => Object.fromEntries(changes.map(change => [change.key, change[name]]));
        return ["**Pour** : " + overwriteTarget(client, guild, entry.options), ...overwriteLines(side("old_value"), side("new_value"))];
    }

    let lines = [], isUpdate = !["Create", "Delete"].includes(GuildAuditLogsEntry.actionType(entry.action_type));
    for (const {key, old_value: before, new_value: after} of changes) {
        let label = `**${LABELS[key] ?? key}** : `;
        let created = before == null, deleted = after == null;

        if (HIDDEN.includes(key) || (key === "type" && kind !== "channel" && kind !== "thread")) continue;
        if (key === "colors" && changes.some(change => change.key === "color")) continue;
        if (!isUpdate && (key === "name" || key === "code")) continue; //Already in the line of the target
        if (key === "tags" && kind !== "sticker") continue;

        if (key === "$add" || key === "$remove") {
            lines.push(`**${key === "$add" ? "Ajouté" : "Retiré"}** : ` + (after ?? []).map(role => roleText(guild, role.id, role.name)).join(", "));
        } else if (key === "permissions") {
            let old = BigInt(before ?? 0), now = BigInt(after ?? 0);
            if (now & ~old) lines.push("✅ **Permissions ajoutées** : " + permissionNames(now & ~old));
            if (!deleted && old & ~now) lines.push("⛔ **Permissions retirées** : " + permissionNames(old & ~now));
        } else if (key === "permission_overwrites") {
            if (deleted) continue;
            let ids = new Map([...(before ?? []), ...after].map(overwrite => [overwrite.id, overwrite]));
            for (const [id, overwrite] of ids) {
                let find = list => list?.find(other => other.id === id) ?? {};
                let details = overwriteLines(find(before), find(after));
                if (details.length) lines.push(`**Pour** ${overwriteTarget(client, guild, overwrite)}\n${details.join("\n")}`);
            }
        } else if (key.endsWith("_hash")) {
            lines.push(label + (deleted ? "retiré" : created ? "ajouté" : "modifié"));
        } else if (!isUpdate || key === "communication_disabled_until") {
            let value = after ?? before;
            if (!isEmpty(value) || key in SHOWN_WHEN_EMPTY) lines.push(label + valueText(client, key, value));
        } else { //One side can be missing: nothing before, or nothing left
            lines.push(label + valueText(client, key, before) + " → " + valueText(client, key, after));
        }
    }
    return lines;
}

function targetText(client, guild, entry, kind) {
    let id = entry.target_id;
    let change = entry.changes?.find(({key}) => key === (kind === "invite" ? "code" : "name"));
    if (kind === "user") return userText(client, id);

    let name = change?.new_value ?? change?.old_value ?? guild[KINDS[kind][1]]?.cache.get(id)?.name;
    let deleted = change?.old_value != null && change.new_value == null;
    if (!deleted && kind === "role") return roleText(guild, id, name);
    if (!deleted && (kind === "channel" || kind === "thread")) return `<#${id}>` + (name ? ` (${inline(name)})` : "");
    return [name && inline(name), id && `\`${id}\``].filter(Boolean).join(" · ");
}

//The mute of the bot is a role, and one type covers everything done to a member
function memberTitle(entry) {
    let change = key => entry.changes?.find(change => change.key === key);
    if (entry.action_type === Action.MemberRoleUpdate) {
        let isMuted = key => change(key)?.new_value?.some(role => role.name === "Muted");
        if (isMuted("$add")) return ["Membre mute", RED];
        if (isMuted("$remove")) return ["Fin du mute", GREEN];
    } else if (entry.action_type === Action.MemberUpdate) {
        let timeout = change("communication_disabled_until");
        if (timeout) return timeout.new_value ? ["Membre exclu temporairement", RED] : ["Fin de l'exclusion temporaire", GREEN];
        if (change("nick")) return ["Pseudo modifié", ORANGE];
        if (change("mute") || change("deaf")) return ["Micro ou casque d'un membre modifié", ORANGE];
    }
    return null;
}

function onAuditLog(client, guild, entry) {
    let type = entry.action_type, options = entry.options ?? {};
    if (IGNORED_ACTIONS.includes(type)) return;
    let channel = type === Action.MessageBulkDelete ? entry.target_id : options.channel_id;
    if (channel === config.serverLogs && type >= Action.MessageDelete && type <= Action.MessageUnpin) return;

    let [title, color, kind] = ACTIONS[type] ?? [`Autre action (type ${type})`, GREY];
    [title, color] = memberTitle(entry) ?? [title, color];

    let by = [];
    if (entry.user_id && !AUTOMOD.includes(type)) by.push("**Par** : " + userText(client, entry.user_id));
    if (entry.reason) by.push("**Raison** : " + inline(entry.reason, 512));

    let lines = [...by];
    if (kind && (entry.target_id || kind === "invite")) lines.push(`**${KINDS[kind][0]}** : ${targetText(client, guild, entry, kind)}`);
    if (channel && kind !== "channel") lines.push("**Salon** : " + channelText(guild, channel));
    if (options.count > 1) lines.push("**Nombre** : " + options.count);
    if (options.members_removed) lines.push(`**Membres** : ${options.members_removed}, inactifs depuis ${options.delete_member_days} jours`);
    if (options.auto_moderation_rule_name) lines.push("**Règle** : " + inline(options.auto_moderation_rule_name));
    if (options.status) lines.push("**Statut** : " + inline(options.status, 500));
    if (options.message_id) lines.push(`https://discord.com/channels/${guild.id}/${channel}/${options.message_id}`);
    lines.push(...changeLines(client, guild, entry, kind));

    add({
        type: "audit", action: type, user: entry.target_id, executor: entry.user_id, channel, count: Number(options.count ?? 1), by,
        roles: (entry.changes ?? []).filter(({key}) => key === "$add" || key === "$remove").flatMap(change => change.new_value ?? []).map(role => role.id),
        title, color, lines
    });
}

/* ------------------------------------------------------------------ *
 * Messages, members and voice
 * ------------------------------------------------------------------ */

function cachedMessage(client, data, id = data.id) {
    return client.channels.cache.get(data.channel_id)?.messages?.cache.get(id);
}

function contentOf(message) {
    return contents.get(message) ?? message.content ?? "";
}

function files(attachments) {
    return attachments.length ? "**Fichiers** : " + cut(attachments.map(file => inline(file.name, 100)).join(", "), 250) : null;
}

function onMessageUpdate(client, guild, data) {
    let message = cachedMessage(client, data);
    let author = data.author ?? message?.author;
    if (typeof data.content !== "string" || data.channel_id === config.serverLogs || !author || author.bot || data.webhook_id) return;

    let before = message ? contentOf(message) : null, removed = [];
    if (message) {
        contents.set(message, data.content);
        if (data.attachments) removed = [...message.attachments.values()].filter(file => !data.attachments.some(({id}) => id === file.id));
        if (before === data.content && !removed.length) return;
    } else {
        //Discord also sends an update when a link gets its preview: without the old text, only the date tells them apart
        if (!data.edited_timestamp || Date.now() - new Date(data.edited_timestamp) > RECENT / 2) return;
        if (recent.some(other => other.type === "edit" && other.message === data.id && other.edited === data.edited_timestamp)) return;
    }

    let after = data.content, half = MAX_CONTENT / 2;
    if (before && before.length + after.length > MAX_CONTENT) { //Too long for both: start a little before what changed
        let start = 0;
        while (start < before.length && before[start] === after[start]) start++;
        if (start > 100) [before, after] = [before, after].map(text => "…" + text.slice(start - 100));
    }
    add({
        type: "edit", message: data.id, edited: data.edited_timestamp, title: "Message modifié", color: ORANGE,
        lines: [
            "**Auteur** : " + userText(client, author.id, author.username),
            `**Salon** : ${channelText(guild, data.channel_id)} · [aller au message](https://discord.com/channels/${guild.id}/${data.channel_id}/${data.id})`,
            removed.length ? files(removed).replace("Fichiers", "Fichiers retirés") : null,
            before === null ? "**Avant** : inconnu (message absent de la mémoire du bot)" :
                "**Avant**" + (before ? "\n" + block(before, Math.max(half, MAX_CONTENT - after.length)) : " : pas de texte"),
            "**Après**" + (after ? "\n" + block(after, Math.max(half, MAX_CONTENT - (before?.length ?? 0))) : " : pas de texte")
        ]
    });
}

function onMessageDelete(client, guild, data) {
    if (data.channel_id === config.serverLogs) return;
    let message = cachedMessage(client, data);
    let record = {type: "delete", channel: data.channel_id, user: message?.author?.id, title: "Message supprimé", color: RED};

    //Not shown, but it must count when looking for which message a moderator deleted
    if (message && (message.author?.bot || message.webhookId)) return add(record);

    let content = message ? contentOf(message) : "";
    record.lines = [
        message ? "**Auteur** : " + userText(client, message.author.id, message.author.username) : null,
        "**Salon** : " + channelText(guild, data.channel_id),
        "**Envoyé** : " + time(createdAt(data.id)),
        message ? files([...message.attachments.values()]) : null,
        message?.stickers.size ? "**Autocollants** : " + message.stickers.map(sticker => inline(sticker.name)).join(", ") : null,
        content ? block(content, MAX_CONTENT) : message ? null : "Auteur et contenu inconnus (message absent de la mémoire du bot)"
    ];
    add(record);
}

function onMessageDeleteBulk(client, guild, data) {
    if (data.channel_id === config.serverLogs) return;
    let messages = data.ids.map(id => cachedMessage(client, data, id)).filter(Boolean).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    let text = messages.map(message => `${message.author?.username} : ${cut(contentOf(message).replace(/\s+/g, " "), 200) || "(pas de texte)"}`).join("\n");
    add({
        type: "bulk", channel: data.channel_id, count: data.ids.length, title: "Messages supprimés en masse", color: RED,
        lines: [
            "**Salon** : " + channelText(guild, data.channel_id),
            `**Nombre** : ${data.ids.length}` + (messages.length < data.ids.length ? `, dont ${data.ids.length - messages.length} au contenu inconnu` : ""),
            text ? block(text, MAX_CONTENT) : null
        ]
    });
}

function onMemberAdd(client, guild, {user}) {
    let created = createdAt(user.id);
    add({
        type: "join", user: user.id, title: "Membre arrivé", color: GREEN,
        lines: [
            "**Membre** : " + userText(client, user.id, user.username),
            `**Compte créé** : ${time(created)} (${time(created, "R")})` + (Date.now() - created < 7 * 86400 * 1000 ? " ⚠️ récent" : "")
        ]
    });
}

function onMemberRemove(client, guild, {user}) {
    let member = guild.members.cache.get(user.id);
    let roles = member?.roles.cache.filter(role => role.id !== guild.id);
    add({
        type: "leave", user: user.id, title: "Membre parti", color: GREY,
        lines: [
            "**Membre** : " + userText(client, user.id, user.username),
            member?.joinedTimestamp ? `**Arrivé** : ${time(member.joinedTimestamp)} (${time(member.joinedTimestamp, "R")})` : null,
            roles?.size ? "**Rôles** : " + cut(roles.map(role => role.name).map(name => inline(name)).join(", "), 1500) : null
        ]
    });
}

//Boosts, and the roles given by Discord itself: the others are in the audit log
function onMemberUpdate(client, guild, data) {
    let member = guild.members.cache.get(data.user.id);
    if (!member || member.partial) return;
    let line = "**Membre** : " + userText(client, data.user.id, data.user.username);

    if ("premium_since" in data && Boolean(data.premium_since) !== Boolean(member.premiumSinceTimestamp)) {
        add({type: "boost", title: data.premium_since ? "Nouveau boost" : "Fin du boost", color: BLUE, lines: [line]});
    }

    let old = member.roles.cache.map(role => role.id).filter(id => id !== guild.id);
    let added = data.roles.filter(id => !old.includes(id)), removed = old.filter(id => !data.roles.includes(id));
    if (added.length || removed.length) add({type: "roles", user: data.user.id, guild, added, removed, title: "Rôles d'un membre modifiés", color: ORANGE, lines: [line]});
}

function onVoiceState(client, guild, data) {
    let before = guild.voiceStates.cache.get(data.user_id)?.channelId ?? null, after = data.channel_id ?? null;
    if (before === after) return;
    let line = "**Membre** : " + userText(client, data.user_id, data.member?.user?.username);
    if (!before) add({type: "voice", title: "Connexion en vocal", color: GREEN, lines: [line, "**Salon** : " + channelText(guild, after)]});
    else if (!after) add({type: "disconnect", title: "Déconnexion du vocal", color: GREY, lines: [line, "**Salon** : " + channelText(guild, before)]});
    else add({type: "move", channel: after, title: "Changement de salon vocal", color: BLUE, lines: [line, `**Salon** : ${channelText(guild, before)} → ${channelText(guild, after)}`]});
}

const PACKETS = {
    GUILD_AUDIT_LOG_ENTRY_CREATE: onAuditLog,
    MESSAGE_UPDATE: onMessageUpdate,
    MESSAGE_DELETE: onMessageDelete,
    MESSAGE_DELETE_BULK: onMessageDeleteBulk,
    GUILD_MEMBER_ADD: onMemberAdd,
    GUILD_MEMBER_REMOVE: onMemberRemove,
    GUILD_MEMBER_UPDATE: onMemberUpdate,
    VOICE_STATE_UPDATE: onVoiceState
};

/* ------------------------------------------------------------------ *
 * Matching the actions with the audit log
 * ------------------------------------------------------------------ */

//For these the entry does not say which message or member it is about
const MATCHES = {
    delete: [Action.MessageDelete, (event, entry) => event.channel === entry.channel && (!event.user || event.user === entry.user) && entry.count === 1],
    bulk: [Action.MessageBulkDelete, (event, entry) => event.channel === entry.channel && event.count === entry.count],
    move: [Action.MemberMove, (event, entry) => event.channel === entry.channel && entry.count === 1],
    disconnect: [Action.MemberDisconnect, (event, entry) => entry.count === 1]
};

function add(record) {
    record.at = Date.now();
    recent.push(record);
    pending.push(record);
}

function entriesAbout(record, actions, seconds = 10) {
    return recent.filter(other => other.type === "audit" && actions.includes(other.action) && other.user === record.user && Math.abs(other.at - record.at) < seconds * 1000);
}

//Returns whether the record has to be shown
function settle(client, record) {
    if (record.type === "audit") {
        if (record.used) return false; //Already told with its message or its member
        record.used = true;
        //Given to everybody who joins, right after the line of the join
        return !(record.action === Action.MemberRoleUpdate && record.executor === client.user.id && record.roles.length === 1 && record.roles[0] === config.autoRole
            && recent.some(other => other.type === "join" && other.user === record.user));
    }
    if (record.type === "leave") return !entriesAbout(record, [Action.MemberKick, Action.MemberBanAdd]).length;
    if (record.type === "join") return !entriesAbout(record, [Action.BotAdd]).length;
    if (record.type === "roles") {
        let known = entriesAbout(record, [Action.MemberRoleUpdate]).flatMap(entry => entry.roles);
        for (const [label, ids] of [["Ajouté", record.added], ["Retiré", record.removed]]) {
            let left = ids.filter(id => !known.includes(id));
            if (left.length) record.lines.push(`**${label}** : ` + left.map(id => roleText(record.guild, id)).join(", "));
        }
        return record.lines.length > 1;
    }

    if (MATCHES[record.type]) {
        let [action, same] = MATCHES[record.type];
        let entries = recent.filter(other => other.type === "audit" && other.action === action && !other.used && same(record, other));
        //Somebody is only named when no other action could be the one of the entry. Otherwise the entry is shown apart
        //A record that is not shown leaves its entry alone, or nothing would be logged at all
        if (record.lines && entries.length === 1 && recent.filter(other => other.type === record.type && same(other, entries[0])).length === 1) {
            entries[0].used = true;
            record.lines.unshift(...entries[0].by);
        }
    }
    return Boolean(record.lines);
}

/* ------------------------------------------------------------------ *
 * Sending
 * ------------------------------------------------------------------ */

function toEmbed({title, color, lines, at}) {
    let text = "";
    for (const line of lines.filter(Boolean)) {
        if (text.length + line.length > 4000) {
            text += "…";
            break;
        }
        text += line + "\n";
    }
    return {title, color, description: text.trim() || "-", timestamp: new Date(at).toISOString()};
}

function tick(client) {
    if (!client.isReady()) return;
    let now = Date.now();
    //The entries wait longer than the actions, which look for them first
    let isRipe = record => now - record.at >= HOLD + (record.type === "audit" ? 1000 : 0);
    let ripe = pending.filter(isRipe);
    pending = pending.filter(record => !isRipe(record));

    let shown = [...ripe.filter(record => record.type !== "audit"), ...ripe.filter(record => record.type === "audit")].filter(record => settle(client, record));
    for (const record of shown.sort((a, b) => a.at - b.at)) {
        if (outbox.length < MAX_WAITING) outbox.push(toEmbed(record));
        else dropped++;
    }
    recent = recent.filter(record => now - record.at < RECENT);

    let guild = client.guilds.cache.get(config.serverId);
    if (guild?.members.me && !guild.members.me.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
        warnOnce("audit", "il manque la permission de voir les logs du serveur, les actions des modérateurs ne seront pas affichées");
    }
    return send(client);
}

async function send(client) {
    if (sending) return;
    sending = true;
    try {
        while (outbox.length) {
            let channel = client.channels.cache.get(config.serverLogs);
            if (!channel) {
                outbox = [];
                return warnOnce("channel", "salon " + config.serverLogs + " introuvable");
            }

            let embeds = [], size = 0;
            while (outbox.length && embeds.length < MAX_EMBEDS) {
                size += outbox[0].title.length + outbox[0].description.length;
                if (size > MAX_CHARS) break;
                embeds.push(outbox.shift());
            }
            let missed = dropped;
            try {
                await channel.send({
                    content: missed ? `⚠️ ${missed} action(s) non affichée(s), trop d'un coup ou envoi impossible` : undefined,
                    embeds, allowedMentions: {parse: []}
                });
                dropped -= missed;
                warned.delete("send");
            } catch (error) {
                dropped += embeds.length;
                return warnOnce("send", "envoi impossible", error);
            }
        }
    } finally {
        sending = false;
    }
}

//An error in a listener stops the bot: nothing here is worth it
function safely(run) {
    return (...args) => {
        try {
            Promise.resolve(run(...args)).catch(error => console.error("Logs du serveur :", error));
        } catch (error) {
            console.error("Logs du serveur :", error);
        }
    };
}

function register(client) {
    client.on("raw", safely(packet => {
        if (packet.d?.guild_id !== config.serverId || !Object.hasOwn(PACKETS, packet.t) || !client.isReady()) return;
        let guild = client.guilds.cache.get(config.serverId);
        if (guild) return PACKETS[packet.t](client, guild, packet.d);
    }));
    //First, before events/messageCreate.js changes the content
    client.prependListener("messageCreate", safely(message => {
        if (message.guildId === config.serverId && !message.author.bot) contents.set(message, message.content);
    }));
    setInterval(safely(() => tick(client)), TICK).unref();
}

module.exports = {register};
