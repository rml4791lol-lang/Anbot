// The environment names this build reads, and the name each one may still arrive
// under. These are pointers from the renamed build back to the spellings released
// with 0.0.7: an installation, a container, a CI job or a systemd unit set up before
// the rename keeps working. Nothing else in the tree names them, so 0.0.8 can drop
// this table and the release notes say the old spellings are gone.
export const LEGACY_ENV = Object.freeze({
  ANBOT_HOME: 'DS_BOT_HOME', // legacy
  ANBOT_WORKSPACE: 'DS_BOT_WORKSPACE', // legacy
  ANBOT_SHELL_DATA: 'DS_BOT_SHELL_DATA', // legacy
  ANBOT_UPDATE_URL: 'DS_BOT_UPDATE_URL', // legacy
  ANBOT_API_TOKEN: 'DS_BOT_API_TOKEN', // legacy
  ANBOT_API_ENDPOINT: 'DS_BOT_API_ENDPOINT', // legacy
  ANBOT_SECRETS_PASSPHRASE: 'DS_BOT_SECRETS_PASSPHRASE', // legacy
  ANBOT_SECRETS_PASSPHRASE_FILE: 'DS_BOT_SECRETS_PASSPHRASE_FILE', // legacy
  ANBOT_PLUGIN_REGISTRY: 'DS_BOT_PLUGIN_REGISTRY', // legacy
  ANBOT_MCP_TOKEN: 'DSBOT_MCP_TOKEN', // legacy
  ANBOT_MCP_URL: 'DSBOT_MCP_URL', // legacy
  ANBOT_LINK_DATA: 'DSBOT_LINK_DATA', // legacy
  ANBOT_LINK_WEB_DIR: 'DSBOT_LINK_WEB_DIR', // legacy
  ANBOT_LINK_TRUST_PROXY: 'DSBOT_LINK_TRUST_PROXY', // legacy
  ANBOT_LINK_MAX_SOCKETS: 'DSBOT_LINK_MAX_SOCKETS', // legacy
  ANBOT_LINK_MAX_SOCKETS_PER_ADDRESS: 'DSBOT_LINK_MAX_SOCKETS_PER_ADDRESS', // legacy
  ANBOT_LINK_MAX_LINKS: 'DSBOT_LINK_MAX_LINKS', // legacy
  ANBOT_LINK_MAX_NEW_DEVICES_PER_HOUR: 'DSBOT_LINK_MAX_NEW_DEVICES_PER_HOUR', // legacy
  ANBOT_LINK_MAX_MB_PER_HOUR: 'DSBOT_LINK_MAX_MB_PER_HOUR', // legacy
  ANBOT_LINK_MAX_PUSHES_PER_HOUR: 'DSBOT_LINK_MAX_PUSHES_PER_HOUR', // legacy
  ANBOT_LINK_DEVICE_TTL_DAYS: 'DSBOT_LINK_DEVICE_TTL_DAYS', // legacy
  ANBOT_LINK_FCM_SERVICE_ACCOUNT: 'DSBOT_LINK_FCM_SERVICE_ACCOUNT', // legacy
  ANBOT_LINK_FCM_PROJECT_ID: 'DSBOT_LINK_FCM_PROJECT_ID', // legacy
  ANBOT_LINK_FCM_ALLOWED_HOSTS: 'DSBOT_LINK_FCM_ALLOWED_HOSTS', // legacy
})

/** The name this build reads; undefined when it has no earlier spelling. */
export const legacyNameOf = name => LEGACY_ENV[name]

/** A value from the environment: the current name first, else the earlier one. */
export function envValue(name, env = process.env) {
  const current = env[name]
  if (current !== undefined) return current
  const legacy = LEGACY_ENV[name]
  return legacy === undefined ? undefined : env[legacy]
}

/** The first non-empty value of the given names, each read with its earlier spelling. */
export function envValueTrimmed(name, env = process.env) {
  const value = envValue(name, env)
  return typeof value === 'string' ? value.trim() || undefined : undefined
}
