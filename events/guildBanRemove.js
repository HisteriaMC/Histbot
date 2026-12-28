const sanctions = require("../sanctions");

module.exports = (client, ban) => {
    sanctions.onBanRemove(client, ban).catch(error => console.error("Sanctions :", error));
};
