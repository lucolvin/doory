import { act, renderHook } from '@testing-library/react'
import {
  THEME_KEY,
  getThemeSnapshot,
  initTheme,
  readThemePreference,
  resolveTheme,
  setThemePreference,
  setSessionTheme,
  subscribeTheme,
  toggleTheme,
  useTheme,
} from './theme'

const root = document.documentElement
let disposers: (() => void)[] = []

/** A matchMedia whose `prefers-color-scheme: dark` answer the test controls, and whose 'change' listeners it can fire. */
function stubSystem(dark: boolean) {
  const state = { dark, listeners: new Set<() => void>() }
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('prefers-color-scheme') && state.dark
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => state.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => state.listeners.delete(listener),
  }))
  return {
    listeners: state.listeners,
    set(next: boolean) {
      state.dark = next
      for (const listener of state.listeners) listener()
    },
  }
}

function init(): void {
  disposers.push(initTheme())
}

afterEach(() => {
  for (const off of disposers) off()
  disposers = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  setThemePreference('system')
})

describe('readThemePreference', () => {
  it("is 'system' when nothing is stored", () => {
    expect(readThemePreference()).toBe('system')
  })

  it("treats unknown values as 'system'", () => {
    for (const value of ['more', '"><script>', 'DARK', '']) {
      localStorage.setItem(THEME_KEY, value)
      expect(readThemePreference()).toBe('system')
    }
  })

  it("is 'system' when storage throws", () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readThemePreference()).toBe('system')
  })
})

describe('resolveTheme', () => {
  it('follows the device only for system', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('light', true)).toBe('light')
  })
})

describe('setThemePreference', () => {
  it("sets data-theme='dark' and removes it for light, never writing 'light' to the DOM", () => {
    setThemePreference('dark')
    expect(root.dataset.theme).toBe('dark')
    expect(localStorage.getItem(THEME_KEY)).toBe('dark')
    setThemePreference('light')
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
  })

  it("removes the stored key for 'system'", () => {
    setThemePreference('dark')
    setThemePreference('system')
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
    expect(root.hasAttribute('data-theme')).toBe(false)
  })

  it('still applies for the session when storage refuses to write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(() => setThemePreference('dark')).not.toThrow()
    expect(root.dataset.theme).toBe('dark')
    expect(getThemeSnapshot().preference).toBe('dark')
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it('can hold a choice for the session without storing it', () => {
    localStorage.setItem(THEME_KEY, 'light')
    setSessionTheme('dark')
    expect(root.dataset.theme).toBe('dark')
    expect(getThemeSnapshot().preference).toBe('dark')
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
  })

  it('notifies subscribers only when something changes', () => {
    const listener = vi.fn()
    const off = subscribeTheme(listener)
    getThemeSnapshot()
    setThemePreference('dark')
    setThemePreference('dark')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(getThemeSnapshot()).toEqual({ preference: 'dark', effective: 'dark' })
    off()
  })
})

describe('the device setting', () => {
  it("re-applies when prefers-color-scheme changes under 'system'", () => {
    const system = stubSystem(false)
    init()
    expect(root.hasAttribute('data-theme')).toBe(false)
    system.set(true)
    expect(root.dataset.theme).toBe('dark')
    expect(getThemeSnapshot()).toEqual({ preference: 'system', effective: 'dark' })
    system.set(false)
    expect(root.hasAttribute('data-theme')).toBe(false)
  })

  it('does not throw without matchMedia and resolves to light', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(() => init()).not.toThrow()
    expect(getThemeSnapshot().effective).toBe('light')
  })
})

describe('toggleTheme', () => {
  it('goes back to system when the choice matches the device (device asks for dark)', () => {
    stubSystem(true)
    init()
    expect(root.dataset.theme).toBe('dark')
    toggleTheme()
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
    expect(root.hasAttribute('data-theme')).toBe(false)
    toggleTheme()
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
    expect(root.dataset.theme).toBe('dark')
  })

  it('goes back to system when the choice matches the device (device asks for light)', () => {
    stubSystem(false)
    init()
    toggleTheme()
    expect(localStorage.getItem(THEME_KEY)).toBe('dark')
    expect(root.dataset.theme).toBe('dark')
    toggleTheme()
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
    expect(root.hasAttribute('data-theme')).toBe(false)
  })
})

describe('other tabs', () => {
  const fire = (key: string | null, newValue: string | null): void => {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  }

  it('applies a choice made in another tab and notifies subscribers', () => {
    init()
    const listener = vi.fn()
    const off = subscribeTheme(listener)
    localStorage.setItem(THEME_KEY, 'dark')
    fire(THEME_KEY, 'dark')
    expect(root.dataset.theme).toBe('dark')
    expect(listener).toHaveBeenCalled()
    off()
  })

  it('lets another tab override a choice this tab could not store', () => {
    init()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota')
    })
    setThemePreference('dark')
    localStorage.setItem(THEME_KEY, 'light')
    fire(THEME_KEY, 'light')
    expect(getThemeSnapshot().preference).toBe('light')
    expect(root.hasAttribute('data-theme')).toBe(false)
  })

  it("resolves an invalid value as 'system' and ignores other keys", () => {
    init()
    localStorage.setItem(THEME_KEY, '"><script>')
    fire(THEME_KEY, '"><script>')
    expect(getThemeSnapshot().preference).toBe('system')
    expect(root.hasAttribute('data-theme')).toBe(false)
    localStorage.setItem(THEME_KEY, 'dark')
    fire('doory.something.else', 'x')
    expect(root.hasAttribute('data-theme')).toBe(false)
  })

  it('attaches one listener however often it is started, and the disposer removes it', () => {
    const system = stubSystem(false)
    const add = vi.spyOn(window, 'addEventListener')
    const off = initTheme()
    expect(initTheme()).toBe(off)
    expect(add.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(1)
    expect(system.listeners.size).toBe(1)
    off()
    expect(system.listeners.size).toBe(0)
    localStorage.setItem(THEME_KEY, 'dark')
    fire(THEME_KEY, 'dark')
    expect(root.hasAttribute('data-theme')).toBe(false)
  })
})

describe('disposers', () => {
  it('only remove their own listeners, once', () => {
    const system = stubSystem(false)
    const first = initTheme()
    first()
    const second = initTheme()
    first()
    expect(system.listeners.size).toBe(1)
    expect(initTheme()).toBe(second)
    second()
    expect(system.listeners.size).toBe(0)
  })
})

describe('useTheme', () => {
  it('returns a stable snapshot and updates on change', () => {
    const { result, rerender } = renderHook(() => useTheme())
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    expect(first).toEqual({ preference: 'system', effective: 'light' })
    act(() => setThemePreference('dark'))
    expect(result.current).toEqual({ preference: 'dark', effective: 'dark' })
  })
})
