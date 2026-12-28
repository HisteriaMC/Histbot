const {AuditLogEvent: Action, GuildAuditLogsEntry, PermissionFlagsBits} = require("discord.js");
const config = require("./config.json");

//Every action of the main server, in the config.serverLogs channel, or config.moderationLogs for the sanctions. Everything comes from the raw gateway packets:
//they arrive before discord.js changes its cache, so what is about to change or disappear can still be read there,
//and they exist for uncached messages and members too, without partials.
//Admin actions come from the audit log (who and why), the packets only cover what it doesn't.

const TICK = 2000;
const HOLD = 3000; //An action and its audit log entry come separately, in any order: time to match them
const RECENT = 30 * 1000;
const MAX_WAITING = 500;
const MAX_EMBEDS = 10, MAX_CHARS = 6000; //Discord limits, per message
const MAX_CONTENT = 3300; //The rest of the embed is for the other information
const MAX_FIELD = 1024, MAX_DESCRIPTION = 4000, MAX_EMBED = 5800;

const GREEN = 0x57F287, RED = 0xED4245, ORANGE = 0xE67E22, BLUE = 0x3498DB, GREY = 0x95A5A6;

//[title, colour, kind of target, sentence]. The @ of a sentence is the member it is about, without it the staff did it
const ACTIONS = {
    [Action.GuildUpdate]: ["serveur modifié", ORANGE, null, "a modifié le serveur"],
    [Action.ChannelCreate]: ["salon créé", GREEN, "channel", "a créé un salon"],
    [Action.ChannelUpdate]: ["salon modifié", ORANGE, "channel", "a modifié un salon"],
    [Action.ChannelDelete]: ["salon supprimé", RED, "channel", "a supprimé un salon"],
    [Action.ChannelOverwriteCreate]: ["permissions de salon ajoutées", ORANGE, "channel", "a ajouté des permissions à un salon"],
    [Action.ChannelOverwriteUpdate]: ["permissions de salon modifiées", ORANGE, "channel", "a modifié les permissions d'un salon"],
    [Action.ChannelOverwriteDelete]: ["permissions de salon retirées", ORANGE, "channel", "a retiré des permissions d'un salon"],
    [Action.MemberKick]: ["membre expulsé", RED, "user", "@ a été expulsé"],
    [Action.MemberPrune]: ["membres inactifs expulsés", RED, null, "a expulsé les membres inactifs"],
    [Action.MemberBanAdd]: ["membre banni", RED, "user", "@ a été banni"],
    [Action.MemberBanRemove]: ["membre débanni", GREEN, "user", "@ a été débanni"],
    [Action.MemberUpdate]: ["membre modifié", ORANGE, "user", "@ a été modifié"],
    [Action.MemberRoleUpdate]: ["rôles modifiés", ORANGE, "user", "Les rôles de @ ont été modifiés"],
    [Action.MemberMove]: ["membre déplacé en vocal", BLUE, null, "a déplacé quelqu'un en vocal"],
    [Action.MemberDisconnect]: ["membre déconnecté du vocal", ORANGE, null, "a déconnecté quelqu'un du vocal"],
    [Action.BotAdd]: ["bot ajouté", ORANGE, "user", "Le bot @ a été ajouté"],
    [Action.RoleCreate]: ["rôle créé", GREEN, "role", "a créé un rôle"],
    [Action.RoleUpdate]: ["rôle modifié", ORANGE, "role", "a modifié un rôle"],
    [Action.RoleDelete]: ["rôle supprimé", RED, "role", "a supprimé un rôle"],
    [Action.InviteCreate]: ["invitation créée", GREEN, "invite", "a créé une invitation"],
    [Action.InviteUpdate]: ["invitation modifiée", ORANGE, "invite", "a modifié une invitation"],
    [Action.InviteDelete]: ["invitation supprimée", RED, "invite", "a supprimé une invitation"],
    [Action.WebhookCreate]: ["webhook créé", GREEN, "webhook", "a créé un webhook"],
    [Action.WebhookUpdate]: ["webhook modifié", ORANGE, "webhook", "a modifié un webhook"],
    [Action.WebhookDelete]: ["webhook supprimé", RED, "webhook", "a supprimé un webhook"],
    [Action.EmojiCreate]: ["émoji ajouté", GREEN, "emoji", "a ajouté un émoji"],
    [Action.EmojiUpdate]: ["émoji modifié", ORANGE, "emoji", "a modifié un émoji"],
    [Action.EmojiDelete]: ["émoji supprimé", RED, "emoji", "a supprimé un émoji"],
    [Action.MessageDelete]: ["message supprimé par un modérateur", RED, "user", "Un message de @ a été supprimé"],
    [Action.MessageBulkDelete]: ["messages supprimés en masse", RED, null, "a supprimé des messages en masse"],
    [Action.MessagePin]: ["message épinglé", BLUE, "user", "Un message de @ a été épinglé"],
    [Action.MessageUnpin]: ["message désépinglé", BLUE, "user", "Un message de @ a été désépinglé"],
    [Action.IntegrationCreate]: ["intégration ajoutée", ORANGE, "integration", "a ajouté une intégration"],
    [Action.IntegrationUpdate]: ["intégration modifiée", ORANGE, "integration", "a modifié une intégration"],
    [Action.IntegrationDelete]: ["intégration supprimée", RED, "integration", "a supprimé une intégration"],
    [Action.StageInstanceCreate]: ["conférence commencée", GREEN, null, "a commencé une conférence"],
    [Action.StageInstanceUpdate]: ["conférence modifiée", ORANGE, null, "a modifié une conférence"],
    [Action.StageInstanceDelete]: ["conférence terminée", GREY, null, "a terminé une conférence"],
    [Action.StickerCreate]: ["autocollant ajouté", GREEN, "sticker", "a ajouté un autocollant"],
    [Action.StickerUpdate]: ["autocollant modifié", ORANGE, "sticker", "a modifié un autocollant"],
    [Action.StickerDelete]: ["autocollant supprimé", RED, "sticker", "a supprimé un autocollant"],
    [Action.GuildScheduledEventCreate]: ["évènement créé", GREEN, "event", "a créé un évènement"],
    [Action.GuildScheduledEventUpdate]: ["évènement modifié", ORANGE, "event", "a modifié un évènement"],
    [Action.GuildScheduledEventDelete]: ["évènement supprimé", RED, "event", "a supprimé un évènement"],
    [Action.ThreadCreate]: ["fil créé", GREEN, "thread", "a créé un fil"],
    [Action.ThreadUpdate]: ["fil modifié", ORANGE, "thread", "a modifié un fil"],
    [Action.ThreadDelete]: ["fil supprimé", RED, "thread", "a supprimé un fil"],
    [Action.ApplicationCommandPermissionUpdate]: ["permissions d'une commande modifiées", ORANGE, null, "a modifié les permissions d'une commande"],
    [Action.SoundboardSoundCreate]: ["son ajouté", GREEN, "sound", "a ajouté un son"],
    [Action.SoundboardSoundUpdate]: ["son modifié", ORANGE, "sound", "a modifié un son"],
    [Action.SoundboardSoundDelete]: ["son supprimé", RED, "sound", "a supprimé un son"],
    [Action.AutoModerationRuleCreate]: ["règle AutoMod créée", GREEN, "rule", "a créé une règle AutoMod"],
    [Action.AutoModerationRuleUpdate]: ["règle AutoMod modifiée", ORANGE, "rule", "a modifié une règle AutoMod"],
    [Action.AutoModerationRuleDelete]: ["règle AutoMod supprimée", RED, "rule", "a supprimé une règle AutoMod"],
    [Action.AutoModerationBlockMessage]: ["message bloqué par AutoMod", RED, "user", "Un message de @ a été bloqué par AutoMod"],
    [Action.AutoModerationUserCommunicationDisabled]: ["membre exclu temporairement par AutoMod", RED, "user", "@ a été exclu temporairement par AutoMod"],
    [Action.AutoModerationQuarantineUser]: ["membre mis en quarantaine par AutoMod", RED, "user", "@ a été mis en quarantaine par AutoMod"],
    [Action.OnboardingPromptCreate]: ["question d'accueil créée", GREEN, null, "a créé une question d'accueil"],
    [Action.OnboardingPromptUpdate]: ["question d'accueil modifiée", ORANGE, null, "a modifié une question d'accueil"],
    [Action.OnboardingPromptDelete]: ["question d'accueil supprimée", RED, null, "a supprimé une question d'accueil"],
    [Action.OnboardingCreate]: ["accueil des membres créé", GREEN, null, "a créé l'accueil des membres"],
    [Action.OnboardingUpdate]: ["accueil des membres modifié", ORANGE, null, "a modifié l'accueil des membres"],
    [Action.HomeSettingsCreate]: ["guide du serveur créé", GREEN, null, "a créé le guide du serveur"],
    [Action.HomeSettingsUpdate]: ["guide du serveur modifié", ORANGE, null, "a modifié le guide du serveur"],
    [Action.VoiceChannelStatusCreate]: ["statut de salon vocal modifié", BLUE, "channel", "a modifié le statut d'un salon vocal"],
    [Action.VoiceChannelStatusDelete]: ["statut de salon vocal retiré", GREY, "channel", "a retiré le statut d'un salon vocal"]
};

//Tickets, private voice rooms... The bots change channels all the time
const IGNORED_FROM_BOTS = [
    Action.ChannelCreate, Action.ChannelUpdate, Action.ChannelDelete, Action.ChannelOverwriteCreate, Action.ChannelOverwriteUpdate,
    Action.ChannelOverwriteDelete, Action.ThreadCreate, Action.ThreadUpdate, Action.ThreadDelete,
    Action.VoiceChannelStatusCreate, Action.VoiceChannelStatusDelete
];

//Shown in the other channel, with the mutes and the timeouts
const MODERATION = [
    Action.MemberKick, Action.MemberPrune, Action.MemberBanAdd, Action.MemberBanRemove,
    Action.AutoModerationUserCommunicationDisabled, Action.AutoModerationQuarantineUser
];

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
    Administrator: "Administrateur", ManageGuild: "Gérer le serveur", ManageRoles: "Gérer les rôles / permissions", ManageChannels: "Gérer les salons",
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
let outbox = []; //Embeds ready to be sent, with their size and channel
let dropped = 0;
let sending = false;
const warned = new Set();
//events/messageCreate.js changes message.content to look for its keywords, this keeps what was really written
const contents = new WeakMap();

function isLogChannel(id) {
    return id === config.serverLogs || id === config.moderationLogs;
}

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

//raw: the user as sent by Discord, more recent than the cache
function person(client, id, raw) {
    let user = client.users.cache.get(id);
    return {
        id, name: raw?.username ?? user?.username ?? id,
        avatar: raw?.avatar ? client.rest.cdn.avatar(id, raw.avatar, {size: 128}) :
            user?.displayAvatarURL({size: 128}) ?? client.rest.cdn.defaultAvatar(Number(BigInt(id) >> 22n) % 6)
    };
}

//Mention and name: the mention of something deleted shows nothing
function named(mention, name) {
    return name ? `${mention} | ${inline(name)}` : mention;
}

function roleText(guild, id, name) {
    return id === guild.id ? "@everyone" : named(`<@&${id}>`, name ?? guild.roles.cache.get(id)?.name);
}

function channelText(guild, id) {
    return named(`<#${id}>`, guild.channels.cache.get(id)?.name);
}

function rolesSection(guild, label, roles) {
    return [roles.length > 1 ? `Rôles ${label}s` : `Rôle ${label}`, roles.map(role => roleText(guild, role.id, role.name)).join("\n")];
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
function overwriteSections(before, after) {
    let bits = value => BigInt(value ?? 0);
    let allowed = bits(after.allow) & ~bits(before.allow), denied = bits(after.deny) & ~bits(before.deny);
    let reset = (bits(before.allow) | bits(before.deny)) & ~(bits(after.allow) | bits(after.deny));
    return [["Autorisé", allowed], ["Refusé", denied], ["Remis par défaut", reset]]
        .filter(([, value]) => value).map(([label, value]) => [label, permissionNames(value)]);
}

function overwriteTarget(guild, {id, type, role_name: name}) {
    return String(type) === "1" || type === "member" ? `<@${id}>` : roleText(guild, id, name);
}

/* ------------------------------------------------------------------ *
 * Audit log
 * ------------------------------------------------------------------ */

function isEmpty(value) {
    return value == null || value === "" || value === false || value === 0 || (Array.isArray(value) && !value.length);
}

function valueText(key, value) {
    if (key in SHOWN_WHEN_EMPTY && value === 0) return SHOWN_WHEN_EMPTY[key];
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "aucun";
    if (VALUES[key]?.[value]) return VALUES[key][value];
    if (typeof value === "boolean") return value ? "oui" : "non";
    if (SECONDS.includes(key)) return value ? duration(value) : "aucun";
    if (MINUTES.includes(key)) return duration(value * 60);
    if (DATES.includes(key)) return time(value) + ` (${time(value, "R")})`;
    if (key === "bitrate") return value / 1000 + " kbps";
    if (key === "color") return value ? "#" + value.toString(16).padStart(6, "0") : "aucune";
    if (key === "owner_id") return `<@${value}>`;
    if (key === "channel_id" || key === "parent_id" || key.endsWith("_channel_id")) return `<#${value}>`;
    if (Array.isArray(value) && value.every(item => typeof item !== "object" || item?.name)) return inline(value.map(item => item.name ?? item).join(", "));
    if (typeof value === "object") return "(non détaillé)";
    return inline(value);
}

function changeSections(guild, entry, kind) {
    let changes = entry.changes ?? [];
    if (entry.options?.id) { //Overwrites of a channel
        let side = name => Object.fromEntries(changes.map(change => [change.key, change[name]]));
        return [["Pour", overwriteTarget(guild, entry.options)], ...overwriteSections(side("old_value"), side("new_value"))];
    }

    let sections = [], details = [], isUpdate = !["Create", "Delete"].includes(GuildAuditLogsEntry.actionType(entry.action_type));
    for (const {key, old_value: before, new_value: after} of changes) {
        let label = LABELS[key] ?? key;
        let created = before == null, deleted = after == null;

        if (HIDDEN.includes(key) || (key === "type" && kind !== "channel" && kind !== "thread")) continue;
        if (key === "colors" && changes.some(change => change.key === "color")) continue;
        if (!isUpdate && (key === "name" || key === "code")) continue; //Already with the target
        if (key === "tags" && kind !== "sticker") continue;

        if (key === "$add" || key === "$remove") {
            sections.push(rolesSection(guild, key === "$add" ? "ajouté" : "retiré", after ?? []));
        } else if (key === "permissions") {
            let old = BigInt(before ?? 0), now = BigInt(after ?? 0);
            if (now & ~old) sections.push(["Permissions ajoutées", permissionNames(now & ~old)]);
            if (!deleted && old & ~now) sections.push(["Permissions retirées", permissionNames(old & ~now)]);
        } else if (key === "permission_overwrites") {
            if (deleted) continue;
            let ids = new Map([...(before ?? []), ...after].map(overwrite => [overwrite.id, overwrite]));
            for (const [id, overwrite] of ids) {
                let find = list => list?.find(other => other.id === id) ?? {};
                let lines = overwriteSections(find(before), find(after)).map(([label, value]) => `${label} : ${value}`);
                if (lines.length) sections.push(["Permissions", [overwriteTarget(guild, overwrite), ...lines].join("\n")]);
            }
        } else if (key.endsWith("_hash")) {
            details.push([label, deleted ? "retiré" : created ? "ajouté" : "modifié"]);
        } else if (!isUpdate || key === "communication_disabled_until") {
            let value = after ?? before;
            if (!isEmpty(value) || key in SHOWN_WHEN_EMPTY) details.push([label, valueText(key, value)]);
        } else { //One side can be missing: nothing before, or nothing left
            details.push([label, valueText(key, before) + " → " + valueText(key, after)]);
        }
    }
    if (details.length > 1) return [[isUpdate ? "Modifications" : "Détails", details.map(([label, value]) => `${label} : ${value}`).join("\n")], ...sections];
    return [...details, ...sections];
}

function targetText(guild, entry, kind) {
    let id = entry.target_id;
    let change = entry.changes?.find(({key}) => key === (kind === "invite" ? "code" : "name"));
    let name = change?.new_value ?? change?.old_value ?? guild[KINDS[kind][1]]?.cache.get(id)?.name;
    let deleted = change?.old_value != null && change.new_value == null;
    if (!deleted && kind === "role") return roleText(guild, id, name);
    if (!deleted && (kind === "channel" || kind === "thread")) return named(`<#${id}>`, name);
    return name ? inline(name) : null; //The id is at the bottom
}

function roleChange(added, removed) {
    let some = (roles, one, many) => roles.length > 1 ? many : one;
    if (!removed.length) return ["rôle ajouté", GREEN, some(added, "Un rôle a été ajouté à @", "Des rôles ont été ajoutés à @")];
    if (!added.length) return ["rôle retiré", RED, some(removed, "Un rôle a été retiré à @", "Des rôles ont été retirés à @")];
    return ["rôles modifiés", ORANGE, "Les rôles de @ ont été modifiés"];
}

//The mute of the bot is a role, and one type covers everything done to a member
//Returns [title, colour, sentence, whether it is a sanction]
function memberAction(entry) {
    let change = key => entry.changes?.find(change => change.key === key);
    if (entry.action_type === Action.MemberRoleUpdate) {
        let [added, removed] = ["$add", "$remove"].map(key => change(key)?.new_value ?? []);
        if (added.some(role => role.name === "Muted")) return ["membre mute", RED, "@ a été mute", true];
        if (removed.some(role => role.name === "Muted")) return ["mute retiré", GREEN, "Le mute de @ a été retiré", true];
        return roleChange(added, removed);
    }
    if (entry.action_type === Action.MemberUpdate) {
        let timeout = change("communication_disabled_until");
        if (timeout?.new_value) return ["membre exclu temporairement", RED, "@ a été exclu temporairement", true];
        if (timeout) return ["exclusion temporaire levée", GREEN, "L'exclusion temporaire de @ a été levée", true];
        if (change("nick")) return ["pseudo modifié", ORANGE, "Le pseudo de @ a été modifié"];
        if (change("mute") || change("deaf")) return ["micro ou casque modifié", ORANGE, "Le micro ou le casque de @ a été modifié"];
    }
    return null;
}

function onAuditLog(client, guild, entry) {
    let type = entry.action_type, options = entry.options ?? {};
    if (IGNORED_ACTIONS.includes(type)) return;
    let channel = type === Action.MessageBulkDelete ? entry.target_id : options.channel_id;
    if (isLogChannel(channel) && type >= Action.MessageDelete && type <= Action.MessageUnpin) return;

    let [title, color, kind, text] = ACTIONS[type] ?? [`autre action (type ${type})`, GREY, null, "a fait une action inconnue"];
    let isModeration;
    [title, color, text, isModeration] = memberAction(entry) ?? [title, color, text, MODERATION.includes(type)];
    let staff = AUTOMOD.includes(type) ? null : entry.user_id, user = kind === "user" ? entry.target_id : null;
    //Their name, avatar and whether they are a bot will be known when the record is shown
    for (const id of [staff, user]) if (id && !client.users.cache.has(id)) client.users.fetch(id).catch(() => {});

    let sections = [], reason = entry.reason;
    //Written by auditReason of sanctions.js: the one who used the command matters more than the bot
    let command = staff === client.user.id && reason?.match(/^Bot Histeria(?: #\d+)? \| Par (\S+) \| (?:(définitif|[\d jhmin]+) \| )?([\s\S]*)$/);
    if (command) {
        reason = command[3];
        sections.push(["Modérateur", inline(command[1])], ["Durée", command[2]]);
    }
    if (kind && kind !== "user") sections.push([KINDS[kind][0], targetText(guild, entry, kind)]);
    if (channel && kind !== "channel") sections.push(["Salon", channelText(guild, channel)]);
    if (options.count > 1) sections.push(["Nombre", String(options.count)]);
    if (options.members_removed) sections.push(["Membres", `${options.members_removed}, inactifs depuis ${options.delete_member_days} jours`]);
    if (options.auto_moderation_rule_name) sections.push(["Règle", inline(options.auto_moderation_rule_name)]);
    if (options.status) sections.push(["Statut", inline(options.status, 500)]);
    if (options.message_id) sections.push(["Message", `[aller au message](https://discord.com/channels/${guild.id}/${channel}/${options.message_id})`]);

    add({
        type: "audit", action: type, user: entry.target_id, channel, count: Number(options.count ?? 1),
        roles: (entry.changes ?? []).filter(({key}) => key === "$add" || key === "$remove").flatMap(change => change.new_value ?? []).map(role => role.id),
        isModeration, title, color, text, about: user, staff, reason, sections: [...sections, ...changeSections(guild, entry, kind)],
        ids: [["utilisateur", user], ["staff", staff], [kind && kind !== "user" && KINDS[kind][0].toLowerCase(), entry.target_id], ["salon", kind !== "channel" && channel]]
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
    return attachments.length ? cut(attachments.map(file => inline(file.name, 100)).join(", "), 250) : null;
}

function onMessageUpdate(client, guild, data) {
    let message = cachedMessage(client, data);
    let author = data.author ?? message?.author;
    if (typeof data.content !== "string" || isLogChannel(data.channel_id) || !author || author.bot || data.webhook_id) return;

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
        type: "edit", message: data.id, edited: data.edited_timestamp, title: "message modifié", color: ORANGE,
        about: author.id, raw: author,
        text: `@ a modifié [un message](https://discord.com/channels/${guild.id}/${data.channel_id}/${data.id}) dans <#${data.channel_id}>`,
        sections: [
            ["Fichiers retirés", files(removed)],
            ["Avant", before === null ? "Inconnu, message absent de la mémoire du bot" : before ? block(before, Math.max(half, MAX_CONTENT - after.length)) : "Pas de texte"],
            ["Après", after ? block(after, Math.max(half, MAX_CONTENT - (before?.length ?? 0))) : "Pas de texte"]
        ],
        ids: [["utilisateur", author.id], ["salon", data.channel_id], ["message", data.id]]
    });
}

function onMessageDelete(client, guild, data) {
    if (isLogChannel(data.channel_id)) return;
    let message = cachedMessage(client, data);
    let author = message?.author;
    let record = {type: "delete", channel: data.channel_id, user: author?.id, title: "message supprimé", color: RED};

    //Not shown, but it must count when looking for which message a moderator deleted
    if (message && (author?.bot || message.webhookId)) return add(record);

    let content = message ? contentOf(message) : "";
    add({
        ...record, about: author?.id, text: `Un message ${author ? "de @ " : ""}a été supprimé dans <#${data.channel_id}>`,
        sections: [
            ["Message", content ? block(content, MAX_CONTENT) : message ? null : "Auteur et contenu inconnus, message absent de la mémoire du bot"],
            ["Fichiers", message && files([...message.attachments.values()])],
            ["Autocollants", message?.stickers.map(sticker => inline(sticker.name)).join(", ")],
            ["Envoyé", time(createdAt(data.id))]
        ],
        ids: [["utilisateur", author?.id], ["salon", data.channel_id], ["message", data.id]]
    });
}

function onMessageDeleteBulk(client, guild, data) {
    if (isLogChannel(data.channel_id)) return;
    let messages = data.ids.map(id => cachedMessage(client, data, id)).filter(Boolean).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    let text = messages.map(message => `${message.author?.username} : ${cut(contentOf(message).replace(/\s+/g, " "), 200) || "(pas de texte)"}`).join("\n");
    add({
        type: "bulk", channel: data.channel_id, count: data.ids.length, title: "messages supprimés en masse", color: RED,
        text: `Des messages ont été supprimés en masse dans <#${data.channel_id}>`,
        sections: [
            ["Nombre", data.ids.length + (messages.length < data.ids.length ? `, dont ${data.ids.length - messages.length} au contenu inconnu` : "")],
            ["Messages", text && block(text, MAX_CONTENT)]
        ],
        ids: [["salon", data.channel_id]]
    });
}

function onMemberAdd(client, guild, {user}) {
    let created = createdAt(user.id), recent = Date.now() - created < 7 * 86400 * 1000;
    add({
        type: "join", user: user.id, title: "membre arrivé" + (recent ? ", compte récent" : ""), color: recent ? ORANGE : GREEN,
        about: user.id, raw: user, text: "@ a rejoint le serveur",
        sections: [["Compte créé", `${time(created)} (${time(created, "R")})`]], ids: [["utilisateur", user.id]]
    });
}

function onMemberRemove(client, guild, {user}) {
    let member = guild.members.cache.get(user.id);
    let roles = member?.roles.cache.filter(role => role.id !== guild.id);
    add({
        type: "leave", user: user.id, title: "membre parti", color: GREY, about: user.id, raw: user, text: "@ a quitté le serveur",
        sections: [
            ["Arrivé", member?.joinedTimestamp && `${time(member.joinedTimestamp)} (${time(member.joinedTimestamp, "R")})`],
            ["Rôles", roles?.size && cut(roles.map(role => role.name).map(name => inline(name)).join(", "), MAX_FIELD)]
        ],
        ids: [["utilisateur", user.id]]
    });
}

//Boosts, and the roles given by Discord itself: the others are in the audit log
function onMemberUpdate(client, guild, data) {
    let member = guild.members.cache.get(data.user.id);
    if (!member || member.partial) return;
    let about = () => ({about: data.user.id, raw: data.user, sections: [], ids: [["utilisateur", data.user.id]]}); //Each record changes its own arrays

    if ("premium_since" in data && Boolean(data.premium_since) !== Boolean(member.premiumSinceTimestamp)) {
        add({
            ...about(), type: "boost", title: data.premium_since ? "nouveau boost" : "fin du boost", color: BLUE,
            text: data.premium_since ? "@ booste le serveur" : "@ ne booste plus le serveur"
        });
    }

    let old = member.roles.cache.map(role => role.id).filter(id => id !== guild.id);
    let added = data.roles.filter(id => !old.includes(id)), removed = old.filter(id => !data.roles.includes(id));
    if (added.length || removed.length) add({...about(), type: "roles", user: data.user.id, guild, added, removed});
}

function onVoiceState(client, guild, data) {
    let before = guild.voiceStates.cache.get(data.user_id)?.channelId ?? null, after = data.channel_id ?? null;
    if (before === after) return;
    let show = (type, title, color, text, forced, channel, value) => add({
        type, channel, title, color, about: data.user_id, raw: data.member?.user, text, forced,
        sections: [["Salon vocal", value]], ids: [["utilisateur", data.user_id], ["salon", channel]]
    });
    if (!before) show("voice", "salon vocal rejoint", GREEN, "@ a rejoint un salon vocal", null, after, channelText(guild, after));
    else if (!after) show("disconnect", "salon vocal quitté", GREY, "@ a quitté un salon vocal", "@ a été déconnecté d'un salon vocal", before, channelText(guild, before));
    else show("move", "salon vocal changé", BLUE, "@ a changé de salon vocal", "@ a été déplacé dans un autre salon vocal", after, `${channelText(guild, before)}\n${channelText(guild, after)}`);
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
        if (IGNORED_FROM_BOTS.includes(record.action) && client.users.cache.get(record.staff)?.bot) return false;
        //Given to everybody who joins, right after the line of the join
        return !(record.action === Action.MemberRoleUpdate && record.staff === client.user.id && record.roles.length === 1 && record.roles[0] === config.autoRole
            && recent.some(other => other.type === "join" && other.user === record.user));
    }
    if (record.type === "leave") return !entriesAbout(record, [Action.MemberKick, Action.MemberBanAdd]).length;
    if (record.type === "join") return !entriesAbout(record, [Action.BotAdd]).length;
    if (record.type === "roles") {
        let known = entriesAbout(record, [Action.MemberRoleUpdate]).flatMap(entry => entry.roles);
        let [added, removed] = [record.added, record.removed].map(ids => ids.filter(id => !known.includes(id)).map(id => ({id})));
        if (added.length) record.sections.push(rolesSection(record.guild, "ajouté", added));
        if (removed.length) record.sections.push(rolesSection(record.guild, "retiré", removed));
        [record.title, record.color, record.text] = roleChange(added, removed);
        return record.sections.length > 0;
    }

    if (MATCHES[record.type]) {
        let [action, same] = MATCHES[record.type];
        let entries = recent.filter(other => other.type === "audit" && other.action === action && !other.used && same(record, other));
        //Somebody is only named when no other action could be the one of the entry. Otherwise the entry is shown apart
        //A record that is not shown leaves its entry alone, or nothing would be logged at all
        if (record.text && entries.length === 1 && recent.filter(other => other.type === record.type && same(other, entries[0])).length === 1) {
            entries[0].used = true;
            record.staff = entries[0].staff;
            record.reason = entries[0].reason;
            record.text = record.forced ?? record.text;
            record.ids.push(["staff", record.staff]);
        }
    }
    return Boolean(record.text);
}

/* ------------------------------------------------------------------ *
 * Sending
 * ------------------------------------------------------------------ */

function sentence({text, title, about, staff}) {
    if (/^[A-Z@]/.test(text)) return text.replace("@", `<@${about}>`) + (staff ? ` par <@${staff}>` : "");
    return staff ? `<@${staff}> ${text}` : title[0].toUpperCase() + title.slice(1);
}

function channelOf(client, record) {
    if (record.isModeration) {
        if (client.channels.cache.has(config.moderationLogs)) return config.moderationLogs;
        warnOnce("moderation", "salon " + config.moderationLogs + " introuvable, les sanctions vont dans l'autre");
    }
    return config.serverLogs;
}

//Separates the embed from its footer, and gives the same width to all of them
function bar(color) {
    return {url: `https://singlecolorimage.com/get/${color.toString(16).padStart(6, "0")}/3763x40`};
}

//Returns the embed and its size, as Discord counts it
function toEmbed(client, record) {
    let {title, color, about, raw, staff, reason, sections, ids, at} = record;
    let who = about ? person(client, about, raw) : staff ? person(client, staff) : null;
    let embed = {
        color, author: {name: who ? `${who.name} | ${title}` : title[0].toUpperCase() + title.slice(1), icon_url: who?.avatar},
        description: sentence(record), thumbnail: who ? {url: who.avatar} : undefined, fields: [], image: bar(color),
        footer: {text: ids.filter(([label, id]) => label && id).map(([label, id]) => `ID ${label} : ${id}`).join(" | ")},
        timestamp: new Date(at).toISOString()
    };

    let size = embed.author.name.length + embed.description.length + embed.footer.text.length;
    for (let [label, value] of [["Raison", reason && inline(reason, 512)], ...sections]) {
        if (!value) continue;
        let isLong = value.length > MAX_FIELD && embed.description.length + label.length + value.length < MAX_DESCRIPTION;
        if (!isLong) value = cut(value, MAX_FIELD);
        if (size + label.length + value.length + 10 > MAX_EMBED || embed.fields.length === 20) break;
        size += label.length + value.length + 10;
        if (isLong) embed.description += `\n\n**${label}**\n${value}`; //Too long for a field
        else embed.fields.push({name: label, value});
    }
    return {embed, size, channel: channelOf(client, record)};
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
        if (outbox.length < MAX_WAITING) outbox.push(toEmbed(client, record));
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
            let id = outbox[0].channel, channel = client.channels.cache.get(id);
            if (!channel) {
                outbox = outbox.filter(item => item.channel !== id);
                warnOnce("channel", "salon " + id + " introuvable");
                continue;
            }

            let embeds = [], size = 0;
            for (const item of outbox.filter(item => item.channel === id).slice(0, MAX_EMBEDS)) {
                size += item.size;
                if (size > MAX_CHARS) break;
                embeds.push(item.embed);
            }
            outbox = outbox.filter(item => !embeds.includes(item.embed));
            let missed = dropped;
            try {
                await channel.send({
                    content: missed ? `${missed} action(s) non affichée(s), trop d'un coup ou envoi impossible` : undefined,
                    embeds, allowedMentions: {parse: []}
                });
                dropped -= missed;
                warned.delete("send");
            } catch (error) {
                dropped += embeds.length;
                return warnOnce("send", "envoi impossible dans " + id, error);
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
