// Assemble the desktop UI prototype: the real client modules of the Anbot plugin, bundled with
// React by esbuild, in one HTML file that opens from file://.
//   node build.mjs                 build desktop-prototype.html
//   ANBOT_PLUGIN=<ds-bot dir>      another checkout of the plugin
//   ANBOT_DESK=<parts dir>         another publishing desk prototype's parts
//   ANBOT_OUT=<file name>          write another HTML (each one generates into .build/<file name>/,
//                                  so several builds can run at once)
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { patchSidebar } from './src/patches/sidebar.mjs'
import { portDesk } from './src/patches/desk.mjs'
import { sheetsModule } from './src/patches/sheets.mjs'

const here = dirname(fileURLToPath(import.meta.url))
// The plugin this prototype was built from (2026-12-04) carries the first version of the dex page
// (dex-view.js, dex-model.js, dex-demo.js, marks/personas.js) and the column's row for it, which
// are not on main yet: point ANBOT_PLUGIN at a checkout that has them to rebuild.
const plugin = process.env.ANBOT_PLUGIN ?? join(here, '..', '..', '..', 'ds-bot')
const client = join(plugin, 'src', 'client')
if (!existsSync(join(client, 'dex-view.js'))) {
  throw new Error('desktop prototype: this build needs the plugin with the first version of the dex page (dex-view.js), which is not on main yet; see README.md')
}
const { build } = createRequire(join(plugin, 'package.json'))('esbuild')

// Everything generated is written to .build and bundled from there, so the prototype always
// carries the real code as its base: the column is the plugin's own sidebar.js with the pyramid
// patch applied, the sheets are the ones the plugin's own entry installs, and the publishing
// desk is the desk prototype's own page without what tied it to its own window.
const outName = process.env.ANBOT_OUT ?? 'desktop-prototype.html'
const gen = join(here, '.build', outName === 'desktop-prototype.html' ? '' : outName.replace(/\.html$/u, ''))
mkdirSync(gen, { recursive: true })
writeFileSync(join(gen, 'proto-sidebar.js'), patchSidebar(readFileSync(join(client, 'sidebar.js'), 'utf8')))
writeFileSync(join(gen, 'proto-sheets.js'), sheetsModule(readFileSync(join(client, 'index.js'), 'utf8')))

const deskDir = process.env.ANBOT_DESK ?? join(here, 'desk-parts')
const part = name => readFileSync(join(deskDir, name), 'utf8')
const desk = portDesk({ css: part('01-pub.css'), body: part('02-body.html'), app: part('04-app.html'), shell: part('00-shell.html') })
writeFileSync(join(gen, 'desk-app.js'), desk.script)
writeFileSync(join(gen, 'desk.css'), desk.styles)
writeFileSync(join(gen, 'desk-body.html'), desk.markup)

const result = await build({
  entryPoints: [join(here, 'src', 'entry.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  write: false,
  charset: 'utf8',
  // Readable names, compact layout: the file stays small enough to open and to diff.
  minifyWhitespace: true,
  minifySyntax: true,
  minifyIdentifiers: false,
  legalComments: 'inline',
  // Paths in the output are relative to the plugin, so the file is the same wherever this
  // folder is built from.
  absWorkingDir: plugin,
  nodePaths: [join(plugin, 'node_modules')],
  loader: { '.css': 'text', '.html': 'text' },
  alias: {
    '@client': client,
    '@proto-sidebar': join(gen, 'proto-sidebar.js'),
    '@proto-sheets': join(gen, 'proto-sheets.js'),
    '@proto-desk': join(gen, 'desk-app.js'),
    '@proto-desk-css': join(gen, 'desk.css'),
    '@proto-desk-body': join(gen, 'desk-body.html'),
    '@proto': join(here, 'src'),
    '@deepseek-ai/dsh-client-ui-primitives': join(here, 'src', 'stubs', 'primitives.js'),
    // The shell seeds only `react`; the plugin points the JSX runtime at its own shim.
    'react/jsx-runtime': join(client, 'jsx-runtime.js'),
    'react/jsx-dev-runtime': join(client, 'jsx-runtime.js'),
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'prototype-host', setup(build) {
      // The two asset modules are read through Node: they are the largest files of the client, and
      // esbuild's own read of them came back without their first lines on this machine.
      build.onLoad({ filter: /marks\/(anbot-assets|personas)\.js$/ }, args => ({ contents: readFileSync(args.path, 'utf8'), loader: 'js' }))
      // The pages' calls to the Host go to the stand-in, never to a network.
      build.onResolve({ filter: /(^|\/)api\.js$/ }, args => (args.importer.startsWith(client) ? { path: join(here, 'src', 'stubs', 'api.js') } : undefined))
    },
  }],
  logLevel: 'warning',
})
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')
const head = readFileSync(join(here, 'parts', '00-head.html'), 'utf8')
const body = readFileSync(join(here, 'parts', '01-body.html'), 'utf8')
const out = join(here, outName)
writeFileSync(out, `${head}${body.replace('/*BUNDLE*/', () => js)}`)
console.log(`${out}: ${Math.round(readFileSync(out).byteLength / 1024)} KB (bundle ${Math.round(js.length / 1024)} KB)`)
