const privatevoice = require("../privatevoice");

module.exports = (client, oldState, newState) => {
    privatevoice.onVoiceState(client, oldState, newState).catch(error => console.error("Vocal privé :", error));
};
