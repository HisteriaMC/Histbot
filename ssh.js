const {execFile} = require("child_process");

//Resolves to what the command printed, or to the reason it could not run.
//There is no local shell, but the remote one still interprets the command: anything typed on
//discord has to go through isName or isPath before being put in it.
function ssh(target, command) {
    return new Promise(resolve => {
        execFile("ssh", ["-o", "BatchMode=yes", ...target, "--", command], {maxBuffer: 10 * 1024 * 1024}, (error, stdout, stderr) => {
            resolve(stdout || (error ? stderr || error.message : ""));
        });
    });
}

function isName(text) {
    return /^\w[\w.-]*$/.test(text);
}

function isPath(text) {
    return text.split("/").every(isName);
}

module.exports = {ssh, isName, isPath};
