import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { trapDialogFocus } from '../src/client/overlay-hooks.js'

// jsdom comes from the harness that test/harness-resolve.mjs found, like the dsh packages.
const plugin = fileURLToPath(new URL('..', import.meta.url))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(plugin, 'dev', 'harness'), 'package.json'))('jsdom')

test('trapDialogFocus keeps Tab inside the dialog and restores its trigger on close', () => {
  const dom = new JSDOM('<!doctype html><body><button id="trigger">Open</button><div id="layer"><button id="close">Close</button><button id="next">Next</button></div></body>')
  const { document } = dom.window
  const trigger = document.getElementById('trigger')
  const layer = document.getElementById('layer')
  trigger.focus()
  const release = trapDialogFocus(layer)
  assert.equal(document.activeElement.id, 'close')

  const tab = (shiftKey = false) => {
    const event = new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
    document.getElementById('next').dispatchEvent(event)
    return event
  }
  document.getElementById('next').focus()
  assert.equal(tab().defaultPrevented, true)
  assert.equal(document.activeElement.id, 'close')
  document.getElementById('close').focus()
  assert.equal(tab(true).defaultPrevented, true)
  assert.equal(document.activeElement.id, 'next')

  release()
  assert.equal(document.activeElement.id, 'trigger')
})
