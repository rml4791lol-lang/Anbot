const { getDefaultConfig } = require('expo/metro-config')
const watched = require('./metro.watched.js')

const config = getDefaultConfig(__dirname)
// link/: the shared link layer; ds-bot/: the team's themes and characters are imported straight
// from src/client so the app keeps the desktop look, the IM platform names from src/shared, and
// the feature modules the app borrows (avatars, memory-tidy) from src/features.
config.watchFolders = watched
module.exports = config
