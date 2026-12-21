import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useData, useQuery } from '../lib/DataProvider'
import { Empty, Img, Loading, PageHeader } from '../components/ui'
import { parseJson, versionSort } from '../lib/format'

export default function VersionsPage() {
  const { ready } = useData()
  const { data } = useQuery(
    `SELECT v.version, v.images, v.has_meta,
       (SELECT COUNT(*) FROM version_additions a WHERE a.version = v.version) AS additions,
       (SELECT group_concat(t.tag, '|') FROM version_tags t WHERE t.version = v.version) AS tags,
       (SELECT c.splash_art FROM version_additions a2
          JOIN characters c ON a2.item_type = 'character' AND c.id = a2.item_id
         WHERE a2.version = v.version AND c.splash_art IS NOT NULL
         ORDER BY a2.sort_order, a2.id LIMIT 1) AS preview_art
     FROM (
       SELECT version, images, 1 AS has_meta FROM version_meta
       UNION ALL
       SELECT DISTINCT version, NULL, 0 FROM version_additions
     ) v GROUP BY v.version ORDER BY v.version DESC`,
    [], { enabled: ready },
  )

  const versions = useMemo(() => (data || [])
    .map(row => ({ ...row, image: parseJson(row.images, []).find(Boolean) || row.preview_art, preview: !Number(row.has_meta), tagList: (row.tags || '').split('|').filter(Boolean) }))
    .sort((a, b) => versionSort(a.version, b.version)), [data])

  if (!ready) return <Loading progress={0.6} />

  return (
    <div className="screen">
      <PageHeader title="版本" subtitle="Version Timeline" right={<span className="topbar-count">{versions.length}</span>} />
      <p className="page-lead">按版本查看角色、武器、圣遗物与祈愿卡池；测试服版本会单独标注。</p>
      {!versions.length ? <Empty title="暂无版本数据" /> : null}
      <div className="version-timeline">
        {versions.map((row, index) => (
          <Link key={row.version} to={`/versions/${row.version}`} className="version-card glass">
            <div className="version-art">
              <Img name={row.image} alt={`版本 ${row.version}`} rounded={0} />
              <span className="version-watermark">{row.version}</span>
            </div>
            <div className="version-body">
              <div className="row-between">
                <strong>版本 {row.version}</strong>
                <span className="muted tiny">{row.additions} 项新增</span>
              </div>
              <div className="row wrap mt-1">
                {row.tagList.slice(0, 2).map(tag => <span key={tag} className="version-tag">{tag}</span>)}
                {row.preview ? <span className="badge test">测试服</span> : index === 0 ? <span className="badge gold">最新</span> : null}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
