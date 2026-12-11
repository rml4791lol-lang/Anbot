// The folders outside the app that Metro has to read. metro.config.js watches them, and
// plugins/metro-watches.test.js checks that every import leaving the app lands in one of them.
const path = require('node:path')

module.exports = [
  path.resolve(__dirname, '../link'),
  path.resolve(__dirname, '../ds-bot/src/client'),
  path.resolve(__dirname, '../ds-bot/src/shared'),
  path.resolve(__dirname, '../ds-bot/src/features'),
]
