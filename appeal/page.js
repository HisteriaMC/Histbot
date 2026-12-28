const crypto = require("node:crypto");
const config = require("../config.json");

//HTML of the appeal page. Everything that comes from someone goes through escape()

const MIN_TEXT = 20;
const MAX_TEXT = 1500;
const HONEYPOT = "subject";
const PATH = new URL(config.appeal.url).pathname;

const STYLE = `
:root {
    color-scheme: light dark;
    --background: #f4f6f9; --card: #fff; --text: #16202c; --soft: #56616f; --border: #8692a1; --line: #dde2e9;
    --link: #1763b8; --error: #b3261e; --error-background: #fdeceb;
}
@media (prefers-color-scheme: dark) {
    :root {
        --background: #10151c; --card: #19212b; --text: #e8edf3; --soft: #a3afbd; --border: #6d7b8b; --line: #2c3744;
        --link: #7db8ff; --error: #ff9d96; --error-background: #3a1f20;
    }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 1.5rem 1rem; background: var(--background); color: var(--text); font: 1rem/1.55 system-ui, sans-serif; }
main { max-width: 38rem; margin: 0 auto; padding: 1.5rem; background: var(--card); border-top: 4px solid #4B9EFE; border-radius: 8px; }
.site { margin: 0; color: var(--soft); font-weight: 600; }
h1 { margin: 0 0 1rem; font-size: 1.6rem; line-height: 1.25; }
a { color: var(--link); }
dl { margin: 0 0 1.5rem; padding: .25rem 0; border: solid var(--line); border-width: 1px 0; }
dl div { padding: .4rem 0; }
dt { color: var(--soft); font-size: .9rem; }
dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
label { display: block; margin-top: 1.25rem; font-weight: 600; }
.help { margin: .15rem 0 .4rem; color: var(--soft); font-size: .9rem; }
input, textarea { width: 100%; padding: .65rem .75rem; border: 1px solid var(--border); border-radius: 6px; background: var(--background); color: var(--text); font: inherit; }
textarea { min-height: 11rem; resize: vertical; }
[aria-invalid] { border: 2px solid var(--error); }
.error { margin: .15rem 0 .4rem; color: var(--error); font-weight: 600; }
p.error[role] { margin: 0 0 1rem; padding: .65rem .75rem; border-radius: 6px; background: var(--error-background); }
button { width: 100%; margin-top: 1.5rem; padding: .75rem 1.25rem; border: 0; border-radius: 6px; background: #4B9EFE; color: #0b1826; font: inherit; font-weight: 700; cursor: pointer; }
button:hover { background: #6eb1fe; }
:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.extra { position: absolute; left: -999rem; }
@media (min-width: 40rem) { body { padding-top: 4rem; } main { padding: 2rem; } button { width: auto; } }
`;
const STYLE_HASH = "sha256-" + crypto.createHash("sha256").update(STYLE).digest("base64");

const DATE = new Intl.DateTimeFormat("fr-FR", {dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris"});

function escape(text) {
    return String(text).replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
}

function layout(title, content) {
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escape(title)} - Histeria</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="site">Histeria</p>
${content}
</main>
</body>
</html>`;
}

//html is trusted, only call it with a constant
function message(title, html) {
    return layout(title, `<h1>${escape(title)}</h1>\n<p>${html}</p>`);
}

function date(seconds) {
    return `${DATE.format(seconds * 1000)} (heure de Paris)`;
}

function details(sanction) {
    return `<dl>
<div><dt>Raison</dt><dd>${escape(sanction.reason)}</dd></div>
<div><dt>Banni le</dt><dd>${date(sanction.created_at)}</dd></div>
<div><dt>Fin</dt><dd>${sanction.expire ? date(sanction.expire) : "Définitif"}</dd></div>
</dl>`;
}

//One field with its help and its error, both read by the screen readers
function control(name, label, help, error, render) {
    let attributes = `id="${name}" name="${name}" required ` +
        (error ? `aria-invalid="true" aria-describedby="${name}-help ${name}-error"` : `aria-describedby="${name}-help"`);
    return `<label for="${name}">${label}</label>
<p class="help" id="${name}-help">${help}</p>
${error ? `<p class="error" id="${name}-error">${escape(error)}</p>\n` : ""}${render(attributes)}`;
}

//With the sanction when the link is the one received in DM, otherwise the Discord ID is asked
function form({sanction = null, user = "", text = "", errors = {}}) {
    let failed = Object.keys(errors).length > 0;
    let title = "Faire appel d'un bannissement";
    return layout((failed ? "Erreur : " : "") + title, `<h1>${title}</h1>
${failed ? `<p class="error" role="alert">${escape(errors.form ?? "Le formulaire contient une erreur, rien n'a été envoyé.")}</p>\n` : ""}${sanction
        ? details(sanction)
        : "<p>Ce formulaire concerne le serveur Discord Histeria. Si vous avez reçu un lien en message privé lors du bannissement, utilisez-le plutôt : il prouve que ce compte est bien le vôtre.</p>"}
<form method="post" action="${escape(PATH)}">
${sanction ? `<input type="hidden" name="s" value="${escape(sanction.token)}">` : control("user", "Votre identifiant Discord",
        "Un nombre de 17 à 20 chiffres. Dans Discord : Paramètres, Avancés, activez le mode développeur, puis « Copier l'identifiant » sur votre profil.",
        errors.user, attributes => `<input ${attributes} value="${escape(user)}" inputmode="numeric" pattern="\\s*[0-9]{17,20}\\s*" maxlength="30" autocomplete="off">`)}
${control("text", "Pourquoi faut-il revoir la sanction ?",
        `De ${MIN_TEXT} à ${MAX_TEXT} caractères. Vous ne pouvez envoyer qu'un seul appel, donnez tous les détails utiles.`,
        errors.text, attributes => `<textarea ${attributes} minlength="${MIN_TEXT}" maxlength="${MAX_TEXT}">\n${escape(text)}</textarea>`)}
<div class="extra" aria-hidden="true"><label for="${HONEYPOT}">Laissez ce champ vide</label><input id="${HONEYPOT}" name="${HONEYPOT}" tabindex="-1" autocomplete="off"></div>
<button type="submit">Envoyer l'appel</button>
</form>`);
}

function expired() {
    return message("Lien expiré", "Ce lien n'est plus valable : la sanction est terminée ou a été remplacée. " +
        `Si vous êtes toujours banni, utilisez le <a href="${escape(PATH)}">formulaire sans lien</a>.`);
}

function sent() {
    return message("Appel envoyé", "L'équipe a reçu votre appel et va l'étudier. Si la sanction est levée, vous pourrez de nouveau rejoindre le serveur.");
}

function already(verified) {
    return message("Appel déjà envoyé", "Un appel a déjà été envoyé pour ce bannissement, l'équipe l'a reçu. Il est inutile d'en envoyer un autre." +
        (verified ? "" : " S'il ne vient pas de vous, utilisez le lien reçu en message privé ou réessayez dans quelques jours."));
}

module.exports = {MIN_TEXT, MAX_TEXT, HONEYPOT, PATH, STYLE_HASH, message, form, expired, sent, already};
