const Discord = require('discord.js');
/*const { REST } = require('@discordjs/rest');
const { Routes } = require('discord-api-types/v9');
const { SlashCommandBuilder } = require('@discordjs/builders');*/
const { Client } = require('discord.js');
//jsdom brings another version of undici, which takes over the requests of discord.js and refuses its files.
//With an agent from its own version, discord.js no longer depends on the shared one.
const { Agent } = require('module').createRequire(require.resolve('discord.js'))('undici');
const client = new Client({ intents: 38607, rest: { agent: new Agent() } }); //38734 https://discord-intents-calculator.vercel.app/
const fs = require('fs');
const mysql = require('mysql2');
const config = require("./config.json");
const hidden = require("./hidden.json");
const xpmanager = require("./xpmanager");
const serverlogs = require("./serverlogs");
const path = require("path");

//let commandstoregister = [];
client.commands = new Discord.Collection();
client.mysqldiscord = mysql.createConnection({
    host: hidden.mysql.host,
    port: hidden.mysql.port,
    user: hidden.mysql.user,
    database: hidden.mysql.schema,
    password: hidden.mysql.password
});
client.mysqlingame = mysql.createConnection({
    host: hidden.mysql.host,
    port: hidden.mysql.port,
    user: hidden.mysql.user,
    database: 'v6',
    password: hidden.mysql.password
});
client.tags = new Discord.Collection();
client.autorespond = new Discord.Collection();
client.staffList = [];
client.xpapi = new xpmanager.xpmanager(client);

async function start() {
    loadtags();
    loadautorespond();
    loadstafflist();

    fs.readdir(path.resolve(__dirname, './events/'), (error, f) => {
        if (error) {
            return console.error(error);
        }

        f.forEach((f) => {
            let events = require(`./events/${f}`);
            let event = f.split('.')[0];
            client.on(event, events.bind(null, client));
        });
        console.log(`${f.length} events chargés`);
    });

    serverlogs.register(client);

    await client.login(hidden.token).catch(error => console.log("Erreur de connexion : " + error));
    await loadcommands();

    refreshrank()
    setInterval(refreshrank, 60 * 60 * 1000); // 1 hour
    setInterval(everyday, (24 - new Date().getHours()) * 60 * 60 * 1000); // 1 day
}
function getDirectories(path) {
    return fs.readdirSync(path).filter(function (file) {
        return fs.statSync(path+'/'+file).isDirectory();
    });
}
async function loadcommands() {
    let f = fs.readdirSync(path.resolve(__dirname, './commands/'));
    let commands = f.filter(f => f.split('.').pop() === 'js');
    let total = 0;

    commands.forEach((f) => { //useless (commandes à la racine)
        let cmd = require(`./commands/${f}`);
        loadcommand(cmd);
    });

    let directories = getDirectories(path.resolve(__dirname, './commands/'));

    for (const direct of directories) {
        let filedirect = fs.readdirSync(path.resolve(__dirname, './commands/' + direct));
        let commandsdirect = filedirect.filter(filedirect => filedirect.split('.').pop() === 'js');
        commandsdirect.forEach((f) => {
            let cmd = require(`./commands/${direct}/${f}`);
            loadcommand(cmd);
            /*let conf = cmd.config;
            if(conf.category !== "hidden"){
                let slashcmd = new SlashCommandBuilder()
                    .setName(conf.name)
                    .setDescription(conf.description);
                if (conf.needed_args) {
                    for (let i = 1; conf.needed_args >= i; i++) {
                        slashcmd = slashcmd.addStringOption(option => option.setName("arg_" + i).setDescription("Un argument obligatoire").setRequired(true));
                    }
                }
                commandstoregister.push(slashcmd.toJSON());
            }*/
            total++;
        });
    }
    /*const rest = new REST({version: '9'}).setToken(hidden.token);

    await (async () => {
        try {
            console.log('Started refreshing application (/) commands.');

            await rest.put(
                Routes.applicationGuildCommands(client.user.id, "589373751359963146"),
                {body: commandstoregister},
            );

            console.log('Successfully reloaded application (/) commands.');
        } catch (error) {
            console.error(error);
        }
    })();*/
    console.log(total+" commandes chargés");
}
function loadcommand(commande)
{
    client.commands.set(commande.config.name, commande);
    if (commande.config.alias) {
        commande.config.alias.forEach((ali) => {
            client.commands.set(ali, commande);
        });
    }
}
function loadtags()
{
    client.mysqldiscord.query('SELECT * FROM `tags`;', function(err, results) {
        if(!results) return;
        results.forEach(row => {
            client.tags.set(row["tag"], row["content"]);
        });
    });
}
function loadautorespond()
{
    client.mysqldiscord.query('SELECT * FROM `autorespond`;', function(err, results) {
        if(!results) return;
        results.forEach(row => {
            if(row["server"] === config.serverId) client.autorespond.set(row["autorespond"], row["content"]);
        });
    });
}
function loadstafflist() {
    //Fetch every staff that should not be shown in /truelist
    client.mysqlingame.query(
        "SELECT * FROM ranks WHERE `rank` IN ('Fondateur', 'Cofonda', 'Developpeur', 'Administrateur', 'Super-Moderateur', 'Moderateur');", [],
        function (err, results) {
            if (!results) return;
            results.forEach(row => {
                client.staffList.push(row["player"])
            })
        });
}
function refreshrank()
{
    client.commands.get("refreshrank").update(client);
}

//This is probably not his place but this was the easiest way to do it
function everyday()
{
    client.mysqlingame.query(`DELETE FROM skins WHERE hash NOT IN (SELECT DISTINCT hash FROM player_skins)`); //cleanup unused skins
}

process.stdin.resume();
client.log = async function log(message, platform = "all") {
    let channelid;
    switch (platform) {
        case "gen": case "general": channelid = config.logs; break;
        case "staff": channelid = config.logsStaff; break;
        default: case "all": channelid = config.logsStaff;break;
    }

    let channel = client.channels.cache.get(channelid);
    if (!channel) {
        channel = await client.channels.resolve(channelid);
        if (!channel) return console.log("Pas de salon de log trouvé pour " + platform + " avec pour ID " + channelid);
    }
    let d = new Date();
    channel.send(`**${d.getHours()}:${d.getMinutes()}:${d.getSeconds()}** ${message}`);
}

async function exitHandler(options, exitCode) {
    console.log(`Bot down pour ${exitCode}`)
    await client.log(`Bot down pour ${exitCode}`)
    if (options.cleanup) {
        await client.xpapi.save();
        return;
    }
    if (options.exit) process.exit();
}

process.on('exit', exitHandler.bind(null,{cleanup:true}));
process.on('SIGINT', exitHandler.bind(null, {exit:true}));//Ctrl+C
process.on('SIGUSR1', exitHandler.bind(null, {exit:true})); //KILL PID
process.on('SIGUSR2', exitHandler.bind(null, {exit:true}));
process.on('uncaughtException', function (exception) {
    console.log(exception)
    exitHandler({exit: true}, exception.message+"\n"+exception.stack);
}); //ERreur non log

//A promise nobody caught (message already deleted, closed DMs...) must not stop the bot, any
//member of any server can cause one. Losing mysql still does: restarting is how it reconnects.
process.on('unhandledRejection', function (error) {
    console.error(error);
    if (error?.fatal) exitHandler({exit: true}, error.message);
});
start();