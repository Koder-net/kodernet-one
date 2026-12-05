'use client'

import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'kn-theme'
const listeners = new Set<() => void>()

function read(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  // Follow the system setting until the user picks a theme.
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const onSystem = (): void => {
    if (localStorage.getItem(KEY)) return
    document.documentElement.classList.toggle('dark', mq.matches)
    listeners.forEach((l) => l())
  }
  mq.addEventListener('change', onSystem)
  return () => {
    listeners.delete(fn)
    mq.removeEventListener('change', onSystem)
  }
}

export function setTheme(t: Theme): void {
  document.documentElement.classList.toggle('dark', t === 'dark')
  try {
    localStorage.setItem(KEY, t)
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  listeners.forEach((l) => l())
}

/** The theme on <html>. The server renders light; the head script has already set the real one. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => 'light')
}
