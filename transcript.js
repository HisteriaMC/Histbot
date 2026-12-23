const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const moment = require("moment");
moment.locale("fr");
const {JSDOM} = require("jsdom");

const FOLDER = "/transcripts"; //shared with the web container
const TEMPLATE = path.resolve(__dirname, "./commands/ticket/template/template.html");
const VUE = "https://cdn.jsdelivr.net/npm/vue@2.6.12"; //same url as in template.html
const DEFAULT_AVATAR = "https://external-preview.redd.it/4PE-nlL_PdMD5PrFNLnjurHQ1QKPnCvg368LTDnfM-M.png?auto=webp&s=ff4c3fbc1cce1a1856cff36b5d2a40a6d02cc1c3";
const IMAGES = ["jpg", "png", "jpeg", "jfif", "pjpeg", "pjp", "gif", "apng", "bmp", "ico", "svg", "tif", "tiff", "webp"];

//A link, a custom emote or a mention: the only parts of a message that become html
const TOKEN = /(https?:\/\/[\w-]+(?:\.[\w-]+)+(?:[\w.,@?^=%&:/~+#-]*[\w@?^=%&/~+#-])?)|<a?:[^:\s>]+:(\d+)>|<(@!?|@&|#)(\d+)>/g;
const EMOTE = /<a?:[^:\s>]+:\d+>/g;

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function markdown(html) {
    return html
        .replace(/\*\*([^]*?)\*\*/g, (match, inner) => `<b>${inner.replace(/\*/g, "")}</b>`)
        .replace(/__([^]*?)__/g, (match, inner) => `<under>${inner.replace(/_/g, "")}</under>`);
}

//Undefined when discord did not resolve it, the raw mention is then shown as text
function mentionName(kind, id, mentions) {
    if (kind === "#") return mentions?.channels?.get(id)?.name;
    if (kind === "@&") return mentions?.roles?.get(id)?.name;
    return mentions?.users?.get(id)?.username;
}

//The result goes through v-html, so everything a member typed is escaped here. Tokens are put
//aside behind markers meanwhile, so that neither the escaping nor the markdown touches them.
function render(content, mentions) {
    if (!content) return "";

    let emotes = content.match(EMOTE) || [];
    let alt = emotes.length < 5 && content.replace(EMOTE, "") === "" ? "bigEmote" : "smallEmote";

    let tokens = [];
    let keep = html => "\uE000" + (tokens.push(html) - 1) + "\uE001";

    let text = content.replace(/[\uE000\uE001]/g, "").replace(TOKEN, (match, link, emote, kind, id) => {
        if (link) return keep(`<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`);
        if (emote) return keep(` <img src="https://cdn.discordapp.com/emojis/${emote}" alt="${alt}"> `);

        let name = mentionName(kind, id, mentions);
        return name ? keep(`<strong>${kind[0]}${escapeHtml(name)}</strong>`) : match;
    });

    return markdown(escapeHtml(text))
        .replace(/\n/g, "<br>")
        .replace(/\uE000(\d+)\uE001/g, (match, index) => tokens[index]);
}

function renderEmbed(embed) {
    if (!embed) return "";

    let fields = embed.fields || [];
    let content = fields.map(field => ({title: render(field.name), text: render(field.value)}));
    if (!fields.length && embed.description) content = [{title: "", text: render(embed.description)}];
    return {title: render(embed.title), content: content};
}

function readableSize(size) {
    if (size > 1000000) return Math.round(size / 1000000 * 100) / 100 + " MB";
    if (size > 1000) return Math.round(size / 1000 * 100) / 100 + " KB";
    return size + " B";
}

function splitAttachments(attachments) {
    let files = [], images = [];
    attachments.forEach(attachment => {
        let extension = attachment.name.split(".").pop().toLowerCase();
        if (IMAGES.includes(extension)) images.push(attachment.url);
        else files.push({name: attachment.name, size: readableSize(attachment.size), link: attachment.url});
    });
    return {files, images};
}

function renderMessage(msg) {
    let isCode = msg.content.startsWith("```");
    let {files, images} = splitAttachments(msg.attachments);

    return {
        img: msg.author.avatarURL() ?? DEFAULT_AVATAR,
        pseudo: msg.author.username,
        date: moment.utc(msg.createdAt).format("LLL"),
        text: isCode ? "" : render(msg.content, msg.mentions),
        images: images,
        files: files,
        embed: renderEmbed(msg.embeds[0]),
        code: isCode ? escapeHtml(msg.content.replace(/```/g, "")).replace(/\n/g, "<br>") : ""
    };
}

//Only our own script and vue may run, whatever ends up in the page.
//Vue compiles the template of the page in the browser, which needs unsafe-eval.
function contentSecurityPolicy(script) {
    let hash = crypto.createHash("sha256").update(script, "utf8").digest("base64");
    return `default-src 'none'; script-src 'sha256-${hash}' 'unsafe-eval' ${VUE}; style-src 'self'; `
        + "font-src 'self'; img-src 'self' https:; base-uri 'none'; form-action 'none'";
}

function renderPage(header, messages) {
    let document = new JSDOM(fs.readFileSync(TEMPLATE, "utf8")).window.document;

    //Without any "<" the data can not close the script tag
    let data = JSON.stringify({header, messages}).replace(/</g, "\\u003c");
    let script = document.createElement("script");
    script.append("new Vue({el: '#app', data: " + data + "});");
    document.body.appendChild(script);

    let policy = document.createElement("meta");
    policy.setAttribute("http-equiv", "Content-Security-Policy");
    policy.setAttribute("content", contentSecurityPolicy(script.textContent));
    document.head.querySelector("meta[charset]").after(policy);

    return document.documentElement.outerHTML;
}

async function fetchMessages(channel) {
    let messages = [], batch;
    do {
        batch = await channel.messages.fetch({limit: 100, before: messages.at(-1)?.id});
        messages.push(...batch.values());
    } while (batch.size === 100);
    return messages.reverse();
}

function file(id) {
    return path.join(FOLDER, id + ".html");
}

//Writes the transcript of a ticket and returns its id. The link is the only thing protecting
//it, so the id has to be impossible to guess.
async function create(channel, guild, client) {
    let topic = channel.topic || "";
    let userId = topic.match(/<@!?(\d+)>/)?.[1];
    let user = userId ? await client.users.fetch(userId).catch(() => null) : null;
    if (user) topic = topic.replace(/<@!?\d+>/, "@" + user.username);

    let page = renderPage({
        servername: guild.name,
        channelname: "#" + channel.name,
        channeldescription: topic,
        serverimg: guild.iconURL({extension: "png"})
    }, (await fetchMessages(channel)).map(renderMessage));

    let id = crypto.randomBytes(16).toString("hex");
    await fs.promises.writeFile(file(id), page);
    return id;
}

async function remove(id) {
    await fs.promises.rm(file(id), {force: true});
}

module.exports = {create, remove, render, renderMessage, renderPage, contentSecurityPolicy};
