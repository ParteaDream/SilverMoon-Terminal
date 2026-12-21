/**
 * useTrainCalcState.js — 单个计算实体的状态（读取即恢复 / 修改即保存）
 *
 * 需求：「任何角色或武器计算页的输入值、进度条的调整都要即时保存，
 *       以后任何时候打开该页面都能完全复原」。
 *
 * 用法：
 *   const [state, update] = useTrainCalcState(`char_${char.id}`, DEFAULT_STATE)
 *   update({ owned: {...} })          // 合并式更新
 *   update(prev => ({ ...prev, x }))  // 函数式更新
 *
 * 说明：
 *   · 状态在挂载时从 trainCalcStore 的缓存同步读取（调用方需先 await loadAllStates）；
 *   · 每次 update 都会写回 store 并 debounce 落盘，因此切换实体/关闭窗口都不会丢；
 *   · 切换实体请用 <Comp key={entityKey} /> 触发重新挂载，本 hook 不做 key 变更处理。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getState, saveState, flushStates } from '../utils/trainCalcStore'

export default function useTrainCalcState(entityKey, defaults) {
  const [state, setState] = useState(() => {
    const saved = entityKey ? getState(entityKey) : null
    return saved ? { ...defaults, ...saved } : { ...defaults }
  })
  const keyRef = useRef(entityKey)
  keyRef.current = entityKey

  const update = useCallback(patch => {
    setState(prev => {
      const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
      if (keyRef.current) saveState(keyRef.current, next)
      return next
    })
  }, [])

  // 卸载时立即落盘，保证「关掉窗口再打开」也不丢
  useEffect(() => () => { flushStates() }, [])

  return [state, update]
}
