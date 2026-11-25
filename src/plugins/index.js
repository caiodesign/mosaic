// Every plugin the app knows. Each one decides from the page address whether it runs, so adding a site means adding a plugin here.
module.exports = [require('./ro-dps'), require('./ro-anti-idle')];
