const {execFile} = require("child_process");

//Runs reboot, resetminage, updateserver or deploy on the game server and resolves to what it printed.
//The key of the bot only opens /usr/local/sbin/histbot-gate over there, which checks the
//arguments and refuses anything else.
function gameServer(...command) {
    return new Promise(resolve => {
        execFile("ssh", ["-o", "BatchMode=yes", "root@192.168.1.100", "--", command.join(" ")], {maxBuffer: 10 * 1024 * 1024}, (error, stdout, stderr) => {
            resolve(stdout || (error ? stderr || error.message : ""));
        });
    });
}

module.exports = {gameServer};
