import { useEffect, useState } from 'react'

const PREFIX = 'silvermoon.ui.'

/**
 * Keep lightweight list filters alive across detail navigation.
 * Uses sessionStorage so a fresh app launch always starts clean.
 */
export function usePersistedState(key, initial) {
  const storageKey = `${PREFIX}${key}`
  const [value, setValue] = useState(() => {
    try {
      const raw = sessionStorage.getItem(storageKey)
      if (raw != null) return JSON.parse(raw)
    } catch (_) { /* storage can be unavailable in private mode */ }
    return initial
  })

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(value))
    } catch (_) { /* ignore quota / private mode */ }
  }, [storageKey, value])

  return [value, setValue]
}
