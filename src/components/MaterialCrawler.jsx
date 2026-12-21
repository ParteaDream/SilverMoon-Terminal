import { useCallback, useRef, useState } from 'react'
import { useDb } from '../context/DbContext'
import { saveMaterialData } from '../utils/materialCrawlSave.mjs'

/**
 * 背包「材料爬虫」——只爬当前打开的一条材料。
 *
 * 与 FoodCrawler 的批量队列不同：用户在背包里点开某条材料后点爬虫，目标明确，
 * 不需要勾选。进度面板仍复用 DevToolbar 里的通用 CrawlerPanel，所以任务列表
 * 只有一条，但暂停 / 继续 / 停止与其它爬虫保持一致。
 */
export function useMaterialCrawler({ onSaved } = {}) {
  const { query, crawlMaterial, downloadMaterialImage } = useDb()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('材料爬虫')
  const [tasks, setTasks] = useState([])
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [current, setCurrent] = useState(null)
  const [summary, setSummary] = useState(null)
  const runningRef = useRef(false)
  const pausedRef = useRef(false)
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  const pause = useCallback(() => { pausedRef.current = true; setPaused(true) }, [])
  const resume = useCallback(() => { pausedRef.current = false; setPaused(false) }, [])
  const stop = useCallback(() => {
    runningRef.current = false
    pausedRef.current = false
    setPaused(false)
  }, [])

  const waitWhilePaused = useCallback(async () => {
    while (pausedRef.current && runningRef.current) {
      await new Promise(r => setTimeout(r, 200))
    }
  }, [])

  const start = useCallback(async (material, opts = {}) => {
    if (runningRef.current) return
    const id = material && material.id != null ? Number(material.id) : null
    if (!Number.isInteger(id) || id <= 0) return
    const name = (material && material.name) || `#${id}`

    setTitle(opts.title || `材料爬虫 · ${name}`)
    setTasks([{ id, name, status: 'pending', message: '' }])
    setSummary(null)
    setOpen(true)
    setRunning(true)
    setCurrent({ id, name })
    runningRef.current = true
    pausedRef.current = false
    setPaused(false)

    let done = 0
    let failed = 0
    let savedId = null
    try {
      setTasks(prev => prev.map(t => ({ ...t, status: 'running', message: '爬取中…' })))
      await waitWhilePaused()
      if (!runningRef.current) return

      let res
      try {
        res = await crawlMaterial(id, name, { auxSources: opts.auxSources })
      } catch (e) {
        res = { success: false, error: e.message }
      }
      if (!res || !res.success) throw new Error((res && res.error) || '爬取失败')

      const data = res.data || {}
      await waitWhilePaused()
      if (!runningRef.current) return

      // 图片是可选步骤：下载失败不阻断文字更新，保留库里原来的图
      let imageName = ''
      let imageWarning = ''
      if (data.icon) {
        try {
          const dl = await downloadMaterialImage(data.icon)
          if (dl && dl.success && dl.filename) imageName = dl.filename
          else imageWarning = `图片下载失败${dl && dl.error ? `：${dl.error}` : ''}`
        } catch (e) {
          imageWarning = `图片下载失败：${e.message || '未知错误'}`
        }
      } else {
        imageWarning = '数据源没有图标'
      }

      await waitWhilePaused()
      if (!runningRef.current) return

      const out = await saveMaterialData(query, data, { materialId: id, imageName })
      savedId = out.materialId
      done++
      const notes = []
      if (!out.updated) notes.push('没有需要更新的内容')
      if (out.skipped.length > 0) notes.push(out.skipped.join('；'))
      if (imageWarning) notes.push(imageWarning)
      setTasks(prev => prev.map(t => ({
        ...t,
        status: 'done',
        message: notes.length > 0 ? notes.join(' · ') : '已更新文字与图片',
      })))
    } catch (e) {
      failed++
      setTasks(prev => prev.map(t => ({
        ...t,
        status: 'error',
        message: e.message || '写库失败',
      })))
    } finally {
      const stopped = !savedId && failed === 0
      if (stopped) {
        setTasks(prev => prev.map(t => (
          t.status === 'running' || t.status === 'pending'
            ? { ...t, status: 'done', message: '已停止' }
            : t
        )))
      }
      setRunning(false)
      runningRef.current = false
      setPaused(false)
      pausedRef.current = false
      setCurrent(null)
      setSummary({ done, failed })
      if (savedId != null) {
        window.dispatchEvent(new CustomEvent('material-data-changed', { detail: { id: savedId } }))
        if (onSavedRef.current) {
          try { await onSavedRef.current(savedId) } catch (_) {}
        }
      }
    }
  }, [query, crawlMaterial, downloadMaterialImage, waitWhilePaused])

  return { open, setOpen, title, tasks, running, paused, current, summary, start, pause, resume, stop }
}
