import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { loadDatabase, query } from './db'

const DataContext = createContext(null)

function baseUrl(path) {
  return new URL(path, document.baseURI).href
}

export function DataProvider({ children }) {
  const [state, setState] = useState({ ready: false, error: '', progress: 0 })
  const [imageMeta, setImageMeta] = useState(null)
  const [imageHdMeta, setImageHdMeta] = useState(null)

  useEffect(() => {
    let alive = true
    async function boot() {
      try {
        const [, meta, hdMeta] = await Promise.all([
          loadDatabase(progress => {
            if (alive) setState(current => ({ ...current, progress }))
          }),
          fetch(baseUrl('data/images.json'), { cache: 'no-store' })
            .then(response => (response.ok ? response.json() : {}))
            .catch(() => ({})),
          fetch(baseUrl('data/images-hd.json'), { cache: 'no-store' })
            .then(response => (response.ok ? response.json() : {}))
            .catch(() => ({})),
        ])
        if (!alive) return
        setImageMeta(meta)
        setImageHdMeta(hdMeta)
        setState({ ready: true, error: '', progress: 1 })
        document.getElementById('boot')?.remove()
      } catch (error) {
        if (!alive) return
        setState({ ready: false, error: error?.message || String(error), progress: 0 })
      }
    }
    boot()
    return () => { alive = false }
  }, [])

  const value = useMemo(
    () => ({ ...state, imageMeta, imageHdMeta, query }),
    [state, imageMeta, imageHdMeta],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export function useData() {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used inside DataProvider')
  return ctx
}

export function useQuery(sql, params = [], options = {}) {
  const { ready } = useData()
  const enabled = options.enabled !== false
  // Depend on the serialized params, never on the array identity: callers pass
  // inline arrays such as [Number(id)] and a new array on every render would
  // otherwise re-create `run` forever (Loading → empty → data loop).
  const key = `${sql}::${JSON.stringify(params)}`
  const paramsRef = useRef(params)
  paramsRef.current = params
  const [state, setState] = useState(() => ({ data: options.initialData ?? null, loading: Boolean(enabled && ready), error: '', loaded: false }))
  const seq = useRef(0)

  const run = useCallback(() => {
    if (!ready || !enabled) return
    const id = ++seq.current
    setState(current => ({ ...current, loading: true, error: '' }))
    try {
      const rows = query(sql, paramsRef.current)
      if (id === seq.current) setState({ data: rows, loading: false, error: '', loaded: true })
    } catch (error) {
      if (id === seq.current) setState({ data: null, loading: false, error: error?.message || String(error), loaded: true })
    }
  }, [ready, enabled, key])

  useEffect(() => {
    run()
  }, [run])

  return { ...state, loading: state.loading || (ready && enabled && !state.loaded), reload: run }
}

export function useQueryOne(sql, params = []) {
  const result = useQuery(sql, params)
  return { ...result, data: Array.isArray(result.data) ? result.data[0] || null : result.data }
}
