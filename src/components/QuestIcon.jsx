import { useEffect, useState } from 'react'
import { BookOpenText } from 'lucide-react'
import { questIconUrl, questIconRemoteUrl, rewardIconUrl, rewardIconRemoteUrl } from '../utils/questMeta.mjs'

/**
 * 旅记章节图标：内置图优先，失败时请求远程一次，再失败则回退到通用图标。
 * 尺寸与外框由 className 控制，组件只负责图片本身。
 */
export function QuestIcon({ icon, className = 'h-8 w-8 object-contain', fallbackSize = 16 }) {
  const [src, setSrc] = useState(() => questIconUrl(icon) || '')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setSrc(questIconUrl(icon) || '')
    setFailed(false)
  }, [icon])

  if (!src || failed) return <BookOpenText size={fallbackSize} className="text-surface-400" />
  return (
    <img
      src={src}
      alt=""
      className={className}
      loading="lazy"
      onError={() => {
        const remote = questIconRemoteUrl(icon)
        if (remote && src !== remote) setSrc(remote)
        else setFailed(true)
      }}
    />
  )
}

export default QuestIcon

/**
 * 旅记奖励图标：内置图优先，失败时请求远程一次，再失败回退到菱形符号。
 */
export function QuestRewardIcon({ icon, className = 'h-5 w-5 object-contain' }) {
  const [src, setSrc] = useState(() => rewardIconUrl(icon) || '')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setSrc(rewardIconUrl(icon) || '')
    setFailed(false)
  }, [icon])

  if (!src || failed) return <span className="text-[13px] leading-none text-amber-200/80">◆</span>
  return (
    <img
      src={src}
      alt=""
      className={className}
      loading="lazy"
      onError={() => {
        const remote = rewardIconRemoteUrl(icon)
        if (remote && src !== remote) setSrc(remote)
        else setFailed(true)
      }}
    />
  )
}
