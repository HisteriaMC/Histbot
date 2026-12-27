const {ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle} = require("discord.js");
const config = require("./config.json");

//The survey opened by the sondage command. Everything is in the database, so it goes on and closes on time
//whatever happens to the bot. The answers are saved as they are given, only those that were sent are counted.

const HOUR = 3600;
const GRACE = 900; //Whoever started before the end has some time left to finish
const CHECK_INTERVAL = 60 * 1000;

//The keys are stored: add new ones, never rename one. A Discord message holds 5 rows: 4 menus and the button
const CHOICES = {
    played: {
        text: "Combien de temps as-tu joué à la V8 ?",
        options: {hour: "Moins d'une heure", days: "Quelques jours", weeks: "Quelques semaines", month: "Plus d'un mois", never: "Je n'y ai pas joué"}
    },
    left: {
        text: "Pourquoi as-tu arrêté ? (2 choix max)",
        max: 2,
        options: {
            playing: "Je joue encore", lost: "Je ne savais pas quoi faire", behind: "Trop dur de rattraper les autres",
            empty: "Pas assez de joueurs", friends: "Mes amis sont partis", pvp: "Le PvP ou la triche", lag: "Le lag ou les bugs",
            finished: "Plus rien à faire", time: "Plus le temps", other: "Autre chose"
        }
    },
    liked: {
        text: "Qu'as-tu préféré ? (2 choix max)",
        max: 2,
        options: {
            pvp: "Le PvP", faction: "Les factions et le pillage", mining: "Le minage", jobs: "Les métiers", boss: "Les boss",
            events: "Les évènements", trade: "Le commerce", nothing: "Rien de tout ça"
        }
    },
    economy: {
        text: "Gagner de l'argent, c'était :",
        options: {slow: "Trop lent", good: "Bien comme ça", easy: "Trop facile", unfair: "Injuste", unknown: "Je ne sais pas"}
    }
};

//Optional second part. Discord refuses a label over 45 characters and more than 5 fields
const TEXTS = {
    blocked: "Au début, qu'est-ce qui t'a bloqué ?",
    faction: "Tu as rejoint une faction ? Sinon, pourquoi ?",
    change: "Si on ne changeait qu'une chose, laquelle ?",
    back: "Qu'est-ce qui te ferait revenir ?",
    name: "Ton pseudo en jeu" //Only asked when the account is not linked
};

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
        "CREATE TABLE IF NOT EXISTS `survey` (" +
        "`id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY, " +
        "`channel` VARCHAR(20) NOT NULL, " +
        "`message` VARCHAR(20) NULL, " +
        "`gift` VARCHAR(50) NULL, " +
        "`opened_at` INT NOT NULL, " +
        "`closes_at` INT NOT NULL, " +
        "`closed` TINYINT NOT NULL DEFAULT 0) DEFAULT CHARSET=utf8mb4"
    ).then(() => query(client.mysqldiscord,
        "CREATE TABLE IF NOT EXISTS `surveyAnswer` (" +
        "`survey` INT NOT NULL, " +
        "`user` VARCHAR(20) NOT NULL, " +
        "`question` VARCHAR(20) NOT NULL, " +
        "`answer` TEXT NOT NULL, " +
        "PRIMARY KEY (`survey`, `user`, `question`)) DEFAULT CHARSET=utf8mb4"
    ));
}

async function current(client) {
    let rows = await query(client.mysqldiscord, "SELECT * FROM `survey` WHERE `closed` = 0 AND `closes_at` > ? ORDER BY `id` DESC LIMIT 1", [now()]);
    return rows[0] ?? null;
}

async function get(client, id) {
    let rows = await query(client.mysqldiscord, "SELECT * FROM `survey` WHERE `id` = ?", [id]);
    return rows[0] ?? null;
}

async function last(client) {
    let rows = await query(client.mysqldiscord, "SELECT * FROM `survey` ORDER BY `id` DESC LIMIT 1");
    return rows[0] ?? null;
}

function save(client, survey, user, question, answer) {
    return query(client.mysqldiscord,
        "INSERT INTO `surveyAnswer` (`survey`, `user`, `question`, `answer`) VALUES (?, ?, ?, ?) " +
        "ON DUPLICATE KEY UPDATE `answer` = VALUES(`answer`)", [survey.id, user, question, answer]);
}

async function answersOf(client, survey, user) {
    let rows = await query(client.mysqldiscord, "SELECT `question`, `answer` FROM `surveyAnswer` WHERE `survey` = ? AND `user` = ?", [survey.id, user]);
    return Object.fromEntries(rows.map(row => [row.question, row.answer]));
}

/* ------------------------------------------------------------------ *
 * Opening and closing
 * ------------------------------------------------------------------ */

function announcement(survey) {
    return {
        embeds: [{
            title: "Aide-nous à préparer la prochaine version",
            color: config.color,
            description: "Que tu joues encore ou que tu aies arrêté, ton avis compte. **4 questions, 1 minute**, puis une suite facultative si tu veux en dire plus." +
                (survey.gift ? "\n\n🎁 Un **code cadeau** à utiliser en jeu t'attend à la fin." : "") +
                "\n\nTes réponses ne sont lues que par l'équipe." +
                `\n\nJusqu'au <t:${survey.closes_at}:f> (<t:${survey.closes_at}:R>)`
        }],
        components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`survey:start:${survey.id}`).setLabel("Répondre").setStyle(ButtonStyle.Primary))]
    };
}

async function open(client, channel, seconds, gift = null) {
    let survey = {channel: channel.id, gift: gift, opened_at: now(), closes_at: now() + seconds};
    let result = await query(client.mysqldiscord, "INSERT INTO `survey` (`channel`, `gift`, `opened_at`, `closes_at`) VALUES (?, ?, ?, ?)",
        [survey.channel, survey.gift, survey.opened_at, survey.closes_at]);
    survey.id = result.insertId;

    try {
        let message = await channel.send(announcement(survey));
        await query(client.mysqldiscord, "UPDATE `survey` SET `message` = ? WHERE `id` = ?", [message.id, survey.id]);
    } catch (error) {
        await query(client.mysqldiscord, "DELETE FROM `survey` WHERE `id` = ?", [survey.id]);
        throw error;
    }
    return survey;
}

async function close(client, survey) {
    await query(client.mysqldiscord, "UPDATE `survey` SET `closed` = 1, `closes_at` = LEAST(`closes_at`, ?) WHERE `id` = ?", [now(), survey.id]);

    //The message may have been deleted, the survey is closed anyway
    try {
        let channel = await client.channels.fetch(survey.channel);
        let message = await channel.messages.fetch(survey.message);
        await message.edit({
            embeds: [{title: "Sondage terminé", color: config.color, description: "Merci à tous ceux qui ont répondu !"}],
            components: []
        });
    } catch (error) {
        console.error("Message du sondage " + survey.id + " : " + error);
    }
}

async function closeExpired(client) {
    let rows = await query(client.mysqldiscord, "SELECT * FROM `survey` WHERE `closed` = 0 AND `closes_at` <= ?", [now()]);
    for (const survey of rows) {
        await close(client, survey);
        let {sent} = await results(client, survey);
        await client.log(`Le sondage est terminé, ${sent.length} réponse(s). Pour les lire : \`${config.prefix}sondage resultats\``, "staff");
    }
}

let timer = null;

//ready can fire again after a reconnection
async function start(client) {
    if (timer) return;
    timer = setInterval(() => closeExpired(client).catch(error => console.error("Fin du sondage : " + error)), CHECK_INTERVAL);
    await ensureTables(client);
    await closeExpired(client);
}

/* ------------------------------------------------------------------ *
 * Answering
 * ------------------------------------------------------------------ */

function questions(survey, answers) {
    let rows = Object.entries(CHOICES).map(([question, {text, max, options}]) => {
        let chosen = (answers[question] ?? "").split(",");
        return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`survey:pick:${survey.id}:${question}`)
            .setPlaceholder(text)
            .setMinValues(1)
            .setMaxValues(max ?? 1)
            .addOptions(Object.entries(options).map(([value, label]) => ({value, label, default: chosen.includes(value)}))));
    });
    rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`survey:send:${survey.id}`).setLabel("Envoyer").setStyle(ButtonStyle.Success)));
    return rows;
}

function questionsText(missing = []) {
    //A menu hides its question once answered
    return Object.entries(CHOICES).map(([question, {text}], i) => `${missing.includes(question) ? "❗ " : ""}**${i + 1}.** ${text}`).join("\n");
}

async function isLinked(client, user) {
    let rows = await query(client.mysqlingame, "SELECT `player` FROM `discord_link` WHERE `discord` = ?", [user]);
    return rows.length > 0;
}

function textsModal(survey, answers, linked) {
    let modal = new ModalBuilder().setCustomId(`survey:text:${survey.id}`).setTitle("Dis-nous en plus (tout est facultatif)");
    for (const [question, label] of Object.entries(TEXTS)) {
        if (question === "name" && linked) continue;
        let input = new TextInputBuilder().setCustomId(question).setLabel(label).setRequired(false)
            .setStyle(question === "name" ? TextInputStyle.Short : TextInputStyle.Paragraph)
            .setMaxLength(question === "name" ? 20 : 1000);
        if (answers[question]) input.setValue(answers[question]);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
    }
    return modal;
}

async function onInteraction(client, interaction) {
    let [, action, id, question] = interaction.customId.split(":");
    let survey = await get(client, id);
    let end = survey ? survey.closes_at + (action === "start" ? 0 : GRACE) : 0;
    if (end <= now()) return interaction.reply({content: "Ce sondage est terminé, merci quand même !", flags: MessageFlags.Ephemeral});

    let user = interaction.user.id;
    switch (action) {
        case "start": {
            let answers = await answersOf(client, survey, user);
            return interaction.reply({content: questionsText(), components: questions(survey, answers), flags: MessageFlags.Ephemeral});
        }

        case "pick": {
            if (!Object.hasOwn(CHOICES, question)) return;
            await save(client, survey, user, question, interaction.values.join(","));
            return interaction.deferUpdate();
        }

        case "send": {
            let answers = await answersOf(client, survey, user);
            let missing = Object.keys(CHOICES).filter(name => !answers[name]);
            if (missing.length) {
                return interaction.update({
                    content: "Il reste une question sans réponse (❗).\n\n" + questionsText(missing),
                    components: questions(survey, answers)
                });
            }
            await save(client, survey, user, "sent", String(now()));
            return interaction.update({
                content: "**Merci, c'est enregistré !**" +
                    (survey.gift ? `\n🎁 Ton cadeau, à taper en jeu : \`/gift ${survey.gift}\`` : "") +
                    "\n\nTu as encore 2 minutes ? Quelques questions ouvertes nous aideraient beaucoup. Réponds seulement à celles que tu veux.",
                components: [new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`survey:more:${survey.id}`).setLabel("Continuer (facultatif)").setStyle(ButtonStyle.Primary))]
            });
        }

        case "more":
            return interaction.showModal(textsModal(survey, await answersOf(client, survey, user), await isLinked(client, user)));

        case "text": {
            for (const [name, field] of interaction.fields.fields) {
                if (Object.hasOwn(TEXTS, name) && field.value.trim() !== "") await save(client, survey, user, name, field.value.trim());
            }
            return interaction.reply({content: "Merci beaucoup, tout sera lu !", flags: MessageFlags.Ephemeral});
        }
    }
}

/* ------------------------------------------------------------------ *
 * Results
 * ------------------------------------------------------------------ */

async function results(client, survey) {
    let rows = await query(client.mysqldiscord, "SELECT `user`, `question`, `answer` FROM `surveyAnswer` WHERE `survey` = ?", [survey.id]);
    let users = new Map();
    for (const row of rows) {
        if (!users.has(row.user)) users.set(row.user, {user: row.user});
        users.get(row.user)[row.question] = row.answer;
    }
    let all = [...users.values()];
    return {sent: all.filter(answers => answers.sent), started: all.length};
}

function countChoices(sent, question) {
    return Object.entries(CHOICES[question].options)
        .map(([value, label]) => ({label, count: sent.filter(answers => (answers[question] ?? "").split(",").includes(value)).length}))
        .filter(choice => choice.count > 0)
        .sort((a, b) => b.count - a.count);
}

//Opened in a spreadsheet: a text that starts like a formula must stay a text
function cell(text) {
    text = String(text ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
}

function toCsv(sent, players) {
    let lines = [["discord", "pseudo", "date", ...Object.values(CHOICES).map(({text}) => text), ...Object.values(TEXTS)]];
    for (const answers of sent) {
        lines.push([
            answers.user, players.get(answers.user) ?? "", new Date(answers.sent * 1000).toISOString(),
            ...Object.entries(CHOICES).map(([question, {options}]) => (answers[question] ?? "").split(",").map(value => options[value] ?? value).join(", ")),
            ...Object.keys(TEXTS).map(question => answers[question] ?? "")
        ]);
    }
    return "\ufeff" + lines.map(line => line.map(cell).join(";")).join("\r\n");
}

async function resultsMessage(client, survey) {
    let {sent, started} = await results(client, survey);
    let embed = {
        title: "Résultats du sondage",
        color: config.color,
        description: `**${sent.length}** réponses envoyées, ${started - sent.length} commencées sans être envoyées.\n` +
            `Ouvert <t:${survey.opened_at}:f>, ${survey.closes_at > now() ? "se termine" : "terminé"} <t:${survey.closes_at}:f>`,
        fields: sent.length ? Object.entries(CHOICES).map(([question, {text}]) => ({
            name: text,
            value: countChoices(sent, question).map(({label, count}) => `${label} : **${Math.round(count / sent.length * 100)} %** (${count})`).join("\n") || "-"
        })) : []
    };
    if (!sent.length) return {embeds: [embed]};

    let links = await query(client.mysqlingame, "SELECT `discord`, `player` FROM `discord_link` WHERE `discord` IN (?)", [sent.map(answers => answers.user)]);
    let csv = toCsv(sent, new Map(links.map(row => [row.discord, row.player])));
    return {embeds: [embed], files: [new AttachmentBuilder(Buffer.from(csv), {name: `sondage-${survey.id}.csv`})]};
}

module.exports = {HOUR, CHOICES, TEXTS, start, open, close, closeExpired, current, last, onInteraction, resultsMessage};
