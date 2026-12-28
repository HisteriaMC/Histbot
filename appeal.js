const crypto = require("node:crypto");
const http = require("node:http");
const net = require("node:net");
const {escapeMarkdown, RESTJSONErrorCodes} = require("discord.js");
const config = require("./config.json");
const hidden = require("./hidden.json");
const page = require("./appeal/page");
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

//Appeals of the sanctions of the main server. They all go to the staff webhook, `appealWebhook` in hidden.json.
//Mutes come from a modal (sanctions.js), bans from the web page served here behind the nginx of histeria.fr:
//with the link received in DM the appeal is verified, without it anyone can pretend to be the banned user.

const {MIN_TEXT, MAX_TEXT, PATH} = page;
const MAX_BODY = 16 * 1024; //MAX_TEXT characters take up to 9 bytes each once encoded
const UNVERIFIED_DELAY = 7 * 24 * 3600;
const WEBHOOK_TIMEOUT = 8000;
const ORIGIN = new URL(config.appeal.url).origin;

const UNVERIFIED_MAX = 3; //For each banned user during this delay, from different people

//[requests, seconds]. The first three are for each IP, the others for everyone: they protect Discord
const LIMITS = {
    page: [60, 60],
    post: [10, 600],
    lookup: [5, 3600],
    allLookups: [600, 3600],
    unverified: [20, 3600],
    verified: [60, 3600]
};
const MAX_COUNTERS = 10000;

function query(connection, sql, params = []) {
    return new Promise((resolve, reject) => {
        connection.query(sql, params, (err, results) => err ? reject(err) : resolve(results));
    });
}

function now() {
    return Math.floor(Date.now() / 1000);
}

/* ------------------------------------------------------------------ *
 * Sending an appeal
 * ------------------------------------------------------------------ */

function enabled() {
    return Boolean(hidden.appealWebhook);
}

function checkText(text) {
    text = (text ?? "").replaceAll("\r\n", "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();
    if (text.replace(/[\s\p{C}]/gu, "").length < MIN_TEXT) return {text, error: `Expliquez votre situation en au moins ${MIN_TEXT} caractères.`};
    if (text.length > MAX_TEXT) return {text, error: `Votre texte est trop long : ${text.length} caractères, le maximum est ${MAX_TEXT}.`};
    return {text};
}

function field(name, value, inline = true) {
    return {name, value: value.length > 1024 ? value.slice(0, 1020).replace(/[\uD800-\uDBFF\\]$/, "") + "…" : value, inline};
}

//sanction: a row of the table, or only what is known of a ban made by hand
async function send(sanction, user, text, verified) {
    let date = (seconds, unknown) => seconds ? `<t:${seconds}:f>` : unknown;
    let response = await fetch(webhookUrl(), {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT),
        body: JSON.stringify({
            allowed_mentions: {parse: []},
            embeds: [{
                title: `Appel de ${sanction.type}` + (verified ? "" : " (identité non vérifiée)"),
                color: verified ? config.color : 0xF0A020,
                //In a code block nothing is interpreted: no hidden link, no fake title
                description: "```\n" + text.replaceAll("`", "'") + "\n```",
                fields: [
                    field("Membre", `<@${user.id}> **${escapeMarkdown(user.username)}**\n\`${user.id}\``),
                    field("Identité", verified ? "✅ Vérifiée" : "⚠️ **Non vérifiée** : envoyé sans le lien reçu en DM, ce n'est peut-être pas le membre banni"),
                    field("Raison", escapeMarkdown(sanction.reason || "Aucune raison fournie"), false),
                    field("Modérateur", sanction.moderator ? `<@${sanction.moderator}>` : "Inconnu, voir le journal d'audit"),
                    field("Depuis", date(sanction.created_at, "Inconnu")),
                    field("Fin", sanction.id ? date(sanction.expire, "Définitif") : "Inconnue")
                ],
                timestamp: new Date().toISOString()
            }]
        })
    }).catch(error => {
        throw new Error("webhook injoignable (" + (error.code ?? error.name) + ")"); //The original message contains its secret URL
    });
    if (!response.ok) throw new Error("le webhook a répondu " + response.status);
}

function webhookUrl() {
    let url = new URL(hidden.appealWebhook);
    url.searchParams.set("wait", "true"); //Otherwise Discord answers before knowing if the message is accepted
    return url;
}

//Returns false if there already was an appeal. Reserved before the sending so that two simultaneous requests
//can't both pass, and given back if it fails
async function appealSanction(client, sanction, user, text) {
    let at = now();
    let claim = await query(client.mysqldiscord, "UPDATE `sanction` SET `appealed_at` = ? WHERE `id` = ? AND `active` = 1 AND `appealed_at` IS NULL", [at, sanction.id]);
    if (!claim.affectedRows) return false;

    try {
        if (!allow("verified")) throw new Error("trop d'appels en une heure");
        await send(sanction, user, text, true);
    } catch (error) {
        await query(client.mysqldiscord, "UPDATE `sanction` SET `appealed_at` = NULL WHERE `id` = ? AND `appealed_at` = ?", [sanction.id, at])
            .catch(error => console.error("Appel de la sanction " + sanction.id + " à rouvrir : " + error.message));
        throw error;
    }
    await confirm(client, "UPDATE `sanction` SET `appeal_sent` = 1 WHERE `id` = ?", [sanction.id]);
    return true;
}

//Already sent: an error here must not make the member send it again
async function confirm(client, sql, params) {
    await query(client.mysqldiscord, sql, params).catch(error => console.error("Confirmation d'un appel : " + error.message));
}

//Same without the link. Counted apart: someone else may have sent it, the real one keeps their verified appeal.
//Several people can write for the same user, or a stranger could take the place of the banned member
async function appealBan(client, ban, text, ip) {
    let at = now();
    let sender = crypto.createHmac("sha256", hidden.appealWebhook).update(ip).digest("hex").slice(0, 16); //Not the address itself
    await query(client.mysqldiscord, "DELETE FROM `unverifiedAppeal` WHERE `sent_at` <= ?", [at - UNVERIFIED_DELAY]);
    let claim = await query(client.mysqldiscord, "INSERT IGNORE INTO `unverifiedAppeal` (`user`, `sender`, `sent_at`) " +
        "SELECT ?, ?, ? FROM DUAL WHERE (SELECT COUNT(*) FROM `unverifiedAppeal` WHERE `user` = ?) < ?", [ban.user.id, sender, at, ban.user.id, UNVERIFIED_MAX]);
    if (!claim.affectedRows) return false;

    try {
        if (!allow("unverified")) throw new Error("trop d'appels non vérifiés en une heure");
        let rows = await query(client.mysqldiscord, "SELECT * FROM `sanction` WHERE `guild` = ? AND `user` = ? AND `type` = 'ban' AND `active` = 1",
            [config.serverId, ban.user.id]);
        await send(rows[0] ?? {type: "ban", reason: ban.reason}, ban.user, text, false);
    } catch (error) {
        await query(client.mysqldiscord, "DELETE FROM `unverifiedAppeal` WHERE `user` = ? AND `sender` = ?", [ban.user.id, sender])
            .catch(error => console.error("Appel de " + ban.user.id + " à rouvrir : " + error.message));
        throw error;
    }
    await confirm(client, "UPDATE `unverifiedAppeal` SET `sent` = 1 WHERE `user` = ? AND `sender` = ?", [ban.user.id, sender]);
    return true;
}

/* ------------------------------------------------------------------ *
 * Anti-spam
 * ------------------------------------------------------------------ */

let ipCounters = new Map();
let globalCounters = new Map(); //Apart: the visitors must not be able to push them out

function allow(limit, key = "") {
    let [max, seconds] = LIMITS[limit];
    let counters = key ? ipCounters : globalCounters;
    key = limit + " " + key;
    let counter = counters.get(key);
    if (!counter || counter.end <= Date.now()) {
        counters.delete(key); //To put it back at the end: the oldest one is dropped when there are too many
        if (counters.size >= MAX_COUNTERS) counters.delete(counters.keys().next().value);
        counters.set(key, counter = {count: 0, end: Date.now() + seconds * 1000});
    }
    return ++counter.count <= max;
}

function clientIp(req) {
    let ip = (req.socket.remoteAddress ?? "").replace(/^::ffff:/i, "");
    let real = req.headers["x-real-ip"];
    if (ip === config.appeal.proxy && net.isIP(real)) ip = real.replace(/^::ffff:(?=\d+\.)/i, "");
    if (!net.isIPv6(ip)) return ip;

    //One subscriber has a whole /64
    let [start, end] = ip.split("%")[0].split("::").map(part => part.split(":").filter(Boolean));
    let groups = end ? [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end] : start;
    return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":") + "::/64";
}

//Another site must not make its visitors send appeals. The browsers send "Origin: null" here because of our
//Referrer-Policy, Sec-Fetch-Site is the one that tells
function fromAnotherSite(req) {
    let origin = req.headers.origin;
    let site = req.headers["sec-fetch-site"];
    return Boolean((origin && origin !== "null" && origin !== ORIGIN) || (site && site !== "same-origin"));
}

/* ------------------------------------------------------------------ *
 * Web page
 * ------------------------------------------------------------------ */

function reply(req, res, status, html, headers = {}) {
    res.writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": Buffer.byteLength(html),
        "Content-Security-Policy": `default-src 'none'; style-src '${page.STYLE_HASH}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer", //The link is personal
        "Cache-Control": "no-store",
        ...headers
    });
    res.end(req.method === "HEAD" ? undefined : html);
}

//Resolves with null if it is too big. The rest is still read, or the client would never see the answer
function readBody(req) {
    return new Promise(resolve => {
        let chunks = [];
        let size = 0;
        req.on("data", chunk => {
            size += chunk.length;
            if (size <= MAX_BODY) return chunks.push(chunk);
            chunks = [];
            resolve(null);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString()));
        req.on("close", () => resolve("")); //Aborted, nobody reads the answer
    });
}

async function findBan(client, token) {
    if (!/^[0-9a-f]{32}$/.test(token)) return null;
    let rows = await query(client.mysqldiscord, "SELECT * FROM `sanction` WHERE `token` = ? AND `type` = 'ban' AND `guild` = ? AND `active` = 1", [token, config.serverId]);
    return rows[0] ?? null;
}

//Returns null if this user is not banned
async function fetchBan(client, user) {
    let guild = client.guilds.cache.get(config.serverId);
    if (!guild) throw new Error("serveur principal introuvable");
    try {
        return await guild.bans.fetch({user, force: true, cache: false});
    } catch (error) {
        if ([RESTJSONErrorCodes.UnknownBan, RESTJSONErrorCodes.UnknownUser, RESTJSONErrorCodes.InvalidFormBodyOrContentType].includes(error.code)) return null;
        throw error;
    }
}

async function handle(client, req, res) {
    let [path, search] = req.url.split("?");
    if (path !== PATH && path !== PATH + "/") return reply(req, res, 404, page.message("Page introuvable", "Cette page n'existe pas."));
    if (!["GET", "HEAD", "POST"].includes(req.method)) {
        return reply(req, res, 405, page.message("Méthode refusée", "Cette page ne répond pas à ce type de requête."), {Allow: "GET, HEAD, POST", Connection: "close"});
    }

    let ip = clientIp(req);
    if (!allow("page", ip)) {
        return reply(req, res, 429, page.message("Trop de requêtes", "Attendez une minute avant de recharger la page."), {"Retry-After": LIMITS.page[1], Connection: "close"});
    }
    if (req.method === "POST") return handlePost(client, req, res, ip);

    let token = new URLSearchParams(search).get("s");
    if (token === null) return reply(req, res, 200, page.form({}));
    let sanction = await findBan(client, token);
    if (!sanction) return reply(req, res, 404, page.expired());
    if (sanction.appealed_at) return reply(req, res, 200, page.already(true));
    return reply(req, res, 200, page.form({sanction}));
}

async function handlePost(client, req, res, ip) {
    if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(req.headers["content-type"] ?? "")) {
        return reply(req, res, 415, page.message("Format refusé", "Utilisez le formulaire de la page."), {Connection: "close"});
    }
    if (fromAnotherSite(req)) {
        return reply(req, res, 403, page.message("Envoi refusé", "Le formulaire doit être envoyé depuis cette page."), {Connection: "close"});
    }
    let body = req.headers["content-length"] > MAX_BODY ? null : await readBody(req);
    if (body === null) {
        req.resume();
        return reply(req, res, 413, page.message("Message trop long", `Votre texte ne doit pas dépasser ${MAX_TEXT} caractères.`), {Connection: "close"});
    }

    let fields = new URLSearchParams(body);
    let token = fields.get("s");
    let sanction = null;
    if (token !== null) {
        sanction = await findBan(client, token);
        if (!sanction) return reply(req, res, 404, page.expired());
        if (sanction.appealed_at) return reply(req, res, 200, page.already(true));
    }

    let user = (fields.get("user") ?? "").trim();
    let {text, error} = checkText(fields.get("text"));
    //Whatever goes wrong, what was typed is still there
    let refuse = (status, errors, headers) => reply(req, res, status, page.form({sanction, user, text, errors}), headers);

    if (!allow("post", ip)) return refuse(429, {form: "Trop d'essais, réessayez dans 10 minutes."}, {"Retry-After": LIMITS.post[1]});
    if (fields.get(page.HONEYPOT)) return refuse(400, {form: "Le champ caché doit rester vide, videz-le ou rechargez la page."});

    let errors = {};
    if (error) errors.text = error;
    if (!sanction && !/^\d{17,20}$/.test(user)) errors.user = "Un identifiant Discord est un nombre de 17 à 20 chiffres.";
    if (errors.text || errors.user) return refuse(400, errors);

    try {
        let sent;
        if (sanction) {
            let member = await client.users.fetch(sanction.user).catch(() => ({id: sanction.user, username: "Pseudo inconnu"}));
            sent = await appealSanction(client, sanction, member, text);
        } else {
            if (!allow("lookup", ip)) return refuse(429, {form: "Trop d'essais, réessayez dans une heure."}, {"Retry-After": LIMITS.lookup[1]});
            if (!allow("allLookups")) throw new Error("trop de vérifications en une heure");
            let ban = await fetchBan(client, user);
            if (!ban) return refuse(400, {user: "Ce compte n'est pas banni du serveur Discord Histeria."});
            sent = await appealBan(client, ban, text, ip);
        }
        return reply(req, res, 200, sent ? page.sent() : page.already(sanction !== null));
    } catch (error) {
        console.error("Appel non envoyé : " + error.message);
        return refuse(503, {form: "L'envoi a échoué, réessayez dans quelques minutes."});
    }
}

let server = null;

function pageOpen() {
    return server?.listening ?? false;
}

async function start(client) {
    if (!enabled()) return console.warn("Appels désactivés : il manque appealWebhook dans hidden.json");
    await query(client.mysqldiscord,
        "CREATE TABLE IF NOT EXISTS `unverifiedAppeal` (" +
        "`user` VARCHAR(20) NOT NULL, " +
        "`sender` CHAR(16) NOT NULL, " +
        "`sent_at` INT NOT NULL, " +
        "`sent` TINYINT NOT NULL DEFAULT 0, " +
        "PRIMARY KEY (`user`, `sender`)) DEFAULT CHARSET=utf8mb4");
    //The bot stopped while sending them: nobody knows if they arrived, better twice than never
    await query(client.mysqldiscord, "UPDATE `sanction` SET `appealed_at` = NULL WHERE `appealed_at` IS NOT NULL AND `appeal_sent` = 0");
    await query(client.mysqldiscord, "DELETE FROM `unverifiedAppeal` WHERE `sent` = 0");

    server = http.createServer({requestTimeout: 10000, headersTimeout: 5000, connectionsCheckingInterval: 5000, maxHeaderSize: 8192}, (req, res) => {
        res.on("error", () => {}); //The client left
        handle(client, req, res).catch(error => {
            console.error("Page d'appel : " + error.message);
            if (res.headersSent) return res.destroy();
            reply(req, res, 500, page.message("Erreur", "Une erreur est survenue, réessayez dans quelques minutes."), {Connection: "close"});
        });
    });
    server.maxConnections = 200;
    //Port taken, address missing: the bot goes on without the page
    server.on("error", error => console.error("Page d'appel : " + error.message));
    server.listen(config.appeal.port, config.appeal.host, () => console.log(`Page d'appel sur ${config.appeal.host}:${config.appeal.port}`));
}

module.exports = {MIN_TEXT, MAX_TEXT, start, enabled, pageOpen, checkText, appealSanction};
