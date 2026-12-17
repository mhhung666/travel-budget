const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Expo's development bundle also imports .env files via require.context.
// Honor the CLI opt-out there so a saved API URL cannot override a local fixture.
if (process.env.EXPO_NO_DOTENV === '1') {
  config.resolver.blockList = [...config.resolver.blockList, /(^|[/\\])\.env(?:\.[^/\\]+)?$/];
}

module.exports = config;
