/**
 * Dark mode: a dark variant of the lilac theme (the `data-theme='dark'` block in styles/tokens.css). The choice is
 * per browser, like the other view preferences: 'system' (the default) follows the device's `prefers-color-scheme:
 * dark`, and 'dark' or 'light' override it. Storage that is missing or refuses to write only means the choice lasts
 * for this session. The stored text never reaches the DOM: <html> only ever gets the literal `data-theme="dark"`, or
 * no attribute (light), which is what the canvas engine and the presenter window read.
 */
import { useSyncExternalStore } from 'react'
import { safeGetItem, safeRemoveItem, safeSetItem } from './storage'

export type ThemePreference = 'system' | 'dark' | 'light'
export type EffectiveTheme = 'dark' | 'light'

export interface ThemeSnapshot {
  preference: ThemePreference
  effective: EffectiveTheme
}

export const THEME_KEY = 'doory.ui.theme.v1'
export const THEME_QUERY = '(prefers-color-scheme: dark)'
const PREFS = ['system', 'dark', 'light'] as const

function isPreference(value: string | null): value is ThemePreference {
  return PREFS.some((pref) => pref === value)
}

/** The stored choice; anything missing, unreadable or unknown counts as 'system'. */
export function readThemePreference(): ThemePreference {
  const stored = safeGetItem(THEME_KEY)
  return isPreference(stored) ? stored : 'system'
}

export function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(THEME_QUERY).matches
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): EffectiveTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light'
  return preference
}

const listeners = new Set<() => void>()
let snapshot: ThemeSnapshot | null = null
/** A choice storage refused to keep: it holds for this session instead, until another tab makes a choice. */
let unsaved: ThemePreference | null = null

function current(): ThemeSnapshot {
  const preference = unsaved ?? readThemePreference()
  return { preference, effective: resolveTheme(preference, systemPrefersDark()) }
}

/** Puts the current choice on <html> (only when it changes, so theme observers don't fire for nothing). */
export function applyTheme(root: HTMLElement = document.documentElement): void {
  const next = current()
  if (next.effective === 'dark') {
    if (root.dataset.theme !== 'dark') root.dataset.theme = 'dark'
  } else if (root.dataset.theme !== undefined) {
    delete root.dataset.theme
  }
  if (snapshot && snapshot.preference === next.preference && snapshot.effective === next.effective) return
  snapshot = next
  for (const listener of listeners) listener()
}

export function setThemePreference(preference: ThemePreference): void {
  if (preference === 'system') safeRemoveItem(THEME_KEY)
  unsaved = (preference === 'system' || safeSetItem(THEME_KEY, preference)) ? null : preference
  applyTheme()
}

/** Shows a choice for this session only, leaving the stored one alone (the dev harness's `?theme=`). */
export function setSessionTheme(preference: ThemePreference): void {
  unsaved = preference
  applyTheme()
}

/**
 * Flips what is shown. Landing on what the device asks for stores 'system' again, so someone on a shared link (who
 * can't reach Settings) can still get back to following their device.
 */
export function toggleTheme(): void {
  const systemDark = systemPrefersDark()
  const dark = current().effective !== 'dark'
  setThemePreference(dark === systemDark ? 'system' : dark ? 'dark' : 'light')
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getThemeSnapshot(): ThemeSnapshot {
  snapshot ??= current()
  return snapshot
}

let dispose: (() => void) | null = null

/**
 * Applies the choice once, then follows the device setting and other tabs (the presenter window included). Safe to
 * call again: later calls return the first call's disposer.
 */
export function initTheme(): () => void {
  if (dispose) return dispose
  applyTheme()
  const update = (): void => applyTheme()
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== THEME_KEY && event.key !== null) return
    unsaved = null // the other tab's choice wins, so this tab keeps following the others
    update()
  }
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia(THEME_QUERY) : null
  if (mq?.addEventListener) mq.addEventListener('change', update)
  else mq?.addListener?.(update) // Safari before 14
  window.addEventListener('storage', onStorage)
  let done = false
  const off = (): void => {
    if (done) return
    done = true
    if (mq?.removeEventListener) mq.removeEventListener('change', update)
    else mq?.removeListener?.(update)
    window.removeEventListener('storage', onStorage)
    if (dispose === off) dispose = null
  }
  dispose = off
  return off
}

export function useTheme(): ThemeSnapshot {
  return useSyncExternalStore(subscribeTheme, getThemeSnapshot)
}
