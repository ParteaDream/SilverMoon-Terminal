import { useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useData, useQueryOne } from '../lib/DataProvider'
import { Empty, Loading, PageHeader } from '../components/ui'
import MarkdownView from '../components/MarkdownView'
import { buildDataTableSheets } from '@shared/utils/tableExport.mjs'

export default function GameDataDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { ready } = useData()
  const { data: row, loading } = useQueryOne('SELECT * FROM game_data WHERE id = ?', [Number(id)])
  const tables = useMemo(() => buildDataTableSheets(row?.tables), [row?.tables])

  if (!ready || loading) return <Loading progress={0.7} />
  if (!row) return <><PageHeader title="数据" back onBack={() => navigate(-1)} /><Empty title="没有找到这篇机制" /></>

  return (
    <div className="screen">
      <PageHeader title={row.title_zh} subtitle={row.category} back onBack={() => navigate(-1)} />
      <article className="glass card article-body">
        <MarkdownView content={row.content || ''} />
      </article>

      {tables.length ? (
        <section className="game-tables">
          {tables.map((table, index) => (
            <div className="game-table-block" key={`${table.name}-${index}`}>
              <div className="game-table-title">
                <span>{table.name}</span>
                <em>{table.rows.length - 1} 行</em>
              </div>
              <div className="game-table-scroll" data-no-swipe>
                <table className="game-data-table">
                  <thead>
                    <tr>
                      {table.rows[0].map((cell, ci) => (
                        <th key={ci} scope="col">{cell}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.slice(1).map((cells, ri) => (
                      <tr key={ri}>
                        {cells.map((cell, ci) => (
                          <td key={ci}>{String(cell ?? '') || '—'}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}
