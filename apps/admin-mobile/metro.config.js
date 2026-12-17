const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
// Do NOT add the monorepo root to watchFolders —
// the root node_modules doesn't exist and Metro will crash.
module.exports = config;
