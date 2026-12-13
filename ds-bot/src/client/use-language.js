// The active interface language, read through a subscription: a tab body Anbot registers
// keeps whatever it drew when DSH last had a reason to render it, so a component that reads
// `t()` itself must subscribe to the locale to re-render at the new language in place.
//
// Kept out of client/i18n.js because the host imports that module for DICTIONARY and has
// no React runtime.
import { useSyncExternalStore } from 'react'
import { language, subscribeLanguage } from './i18n.js'

export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, language)
}
