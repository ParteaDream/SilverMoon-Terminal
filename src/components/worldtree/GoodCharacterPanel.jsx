import { useMemo, useState } from 'react'
import { Search, Sparkles, Swords, Users } from 'lucide-react'
import { useLazyImage } from '../../hooks/useLazyImage'
import { goodCharacterRowKey } from '../../utils/worldtreeKeys.mjs'

const ELEM = { Pyro: '火', Hydro: '水', Anemo: '风', Electro: '雷', Dendro: '草', Cryo: '冰', Geo: '岩' }

function CharacterArt({ filename, name }) {
  const { ref, src } = useLazyImage(filename, 160)
  return (
    <div ref={ref} className="w-full aspect-square bg-surface-800/60 flex items-center justify-center overflow-hidden">
      {src ? <img src={src} alt="" className="w-full h-full object-cover" draggable={false} /> : <span className="text-2xl font-bold text-surface-600">{name?.[0] || '?'}</span>}
    </div>
  )
}

export default function GoodCharacterPanel({ good, onImportGood }) {
  const [search, setSearch] = useState('')
  const characters = good?.characters || []
  const weaponsByOwner = useMemo(() => {
    const map = new Map()
    for (const weapon of good?.weapons || []) {
      if (weapon.location) map.set(weapon.location, weapon)
    }
    return map
  }, [good])
  const artifactsByOwner = useMemo(() => {
    const map = new Map()
    for (const artifact of good?.artifacts || []) {
      if (artifact.location) map.set(artifact.location, (map.get(artifact.location) || 0) + 1)
    }
    return map
  }, [good])
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return characters.filter((char) => !needle || `${char.name || ''} ${char.nameEn || ''} ${char.key}`.toLowerCase().includes(needle))
      .sort((a, b) => (b.level || 0) - (a.level || 0))
  }, [characters, search])

  if (!good) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
        <Users className="w-8 h-8 text-surface-600" />
        <div className="text-[11px] text-surface-300">还没有 GOOD 角色数据</div>
        <button onClick={onImportGood} className="mt-1 px-2.5 py-1 rounded bg-green-600 hover:bg-green-500 text-white text-[10px]">导入 GOOD 数据</button>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-800/60 border border-surface-700/40">
          <Search className="w-3 h-3 text-surface-500" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索角色"
            className="w-32 bg-transparent text-[10px] text-surface-200 placeholder:text-surface-600 focus:outline-none" />
        </div>
        <span className="text-[8px] text-surface-500">GOOD 角色 {characters.length} 个 · 天赋/等级/命座来自快照</span>
      </div>

      <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {!filtered.length && <div className="col-span-full text-center text-[9px] text-surface-600 py-8">没有角色</div>}
        {filtered.map((char, index) => {
          const weapon = weaponsByOwner.get(char.key)
          const artCount = artifactsByOwner.get(char.key) || 0
          return (
            <div key={goodCharacterRowKey(char, index)} className="rounded-lg border border-surface-700/40 bg-surface-800/30 overflow-hidden">
              <CharacterArt filename={char.cardArt} name={char.name} />
              <div className="p-1.5">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] font-medium text-surface-100 truncate">{char.name || char.key}</span>
                  {char.element && <span className="px-1 py-0 rounded bg-surface-800 text-[7px] text-surface-400">{ELEM[char.element] || char.element}</span>}
                  <span className="ml-auto text-[8px] text-amber-300">Lv.{char.level}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[8px] text-surface-400">
                  <span>C{char.constellation || 0}</span>
                  <span>突破 {char.ascension || 0}</span>
                  <span className="text-green-300">A{char.talent?.auto ?? 1} E{char.talent?.skill ?? 1} Q{char.talent?.burst ?? 1}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[8px] text-surface-500">
                  <Swords className="w-2.5 h-2.5" />
                  <span className="truncate">{weapon ? `${weapon.name} 精${weapon.refinement} Lv.${weapon.level}` : '未装备武器'}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[8px] text-surface-600">
                  <Sparkles className="w-2.5 h-2.5" />{artCount} 件圣遗物
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
