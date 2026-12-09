// The diagnostics store is shared with the shell: client/api.js and
// client/overlay-boundary.js note failures too. It lives in src/client/diagnostics.js;
// this file keeps the feedback module's public surface unchanged.
export * from '../../../client/diagnostics.js'
