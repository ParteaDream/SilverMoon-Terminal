import { createContext, useContext } from 'react'

/**
 * 世界树「小程序窗口」内的全窗视图宿主。
 *
 * 圣遗物分配建议、实战分析以及它们的编辑器不应该 portal 到 document.body
 * 再用 fixed 覆盖整个软件；它们应当占据世界树窗口的内容区。
 * host 是 WorldTree 根节点内的 absolute inset-0 容器，embedded 表示当前
 * 弹层是否已经拿到这个宿主（拿不到时回退 body/fixed，保证独立预览不炸）。
 */
const WorldTreeOverlayContext = createContext({ host: null, embedded: false })

export function WorldTreeOverlayProvider({ host = null, children }) {
  return (
    <WorldTreeOverlayContext.Provider value={{ host, embedded: Boolean(host) }}>
      {children}
    </WorldTreeOverlayContext.Provider>
  )
}

export function useWorldTreeOverlayHost() {
  return useContext(WorldTreeOverlayContext)
}
