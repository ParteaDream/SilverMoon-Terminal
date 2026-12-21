import { useCallback, useState } from 'react'

/**
 * 材料勾选（哪些来源要单独算体力）
 *
 * 状态必须放在页面层：勾选框在材料表里，而「计算所选」按钮在左列的体力与时间卡里，
 * 两者在宽屏下分处两列。收在这里是为了三个页面（角色 / 武器 / 组合）用同一份实现。
 */
export default function useTrainCalcSelection() {
  const [selected, setSelected] = useState(() => new Set())

  const toggle = useCallback(sourceKey => {
    if (!sourceKey) return
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(sourceKey)) next.delete(sourceKey)
      else next.add(sourceKey)
      return next
    })
  }, [])

  const clear = useCallback(() => setSelected(new Set()), [])

  return { selected, toggle, clear }
}
