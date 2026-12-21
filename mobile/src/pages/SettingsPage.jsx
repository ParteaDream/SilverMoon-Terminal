import { Link } from 'react-router-dom'
import { useData } from '../lib/DataProvider'
import { Glass, PageHeader } from '../components/ui'

const SECTIONS = [
  { to: '/library', label: '资料总览', desc: '所有信息板块的入口' },
  { to: '/terminal', label: '终端', desc: '生日日历、智慧宫、祈愿捕捉站' },
  { to: '/versions', label: '版本速览', desc: '按版本查看新增内容' },
  { to: '/data', label: '游戏机制', desc: '公式、反应与机制文章' },
]

export default function SettingsPage() {
  const { imageMeta } = useData()
  const images = Object.keys(imageMeta || {}).length

  return (
    <div className="screen settings-screen">
      <PageHeader title="设置" subtitle="Settings" />
      <section className="settings-profile glass">
        <div className="settings-moon">✦</div>
        <div>
          <h1>SilverMoon Mobile</h1>
          <p className="muted small">信息查询版 · iOS 27 液态玻璃</p>
        </div>
        <span className="badge gold">3.0</span>
      </section>

      <section>
        <h2 className="section-title">资料</h2>
        <div className="stack-sm">
          {SECTIONS.map(item => (
            <Link key={item.to} to={item.to} className="settings-row glass">
              <div><strong>{item.label}</strong><p className="muted tiny">{item.desc}</p></div>
              <span className="chevron">›</span>
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="section-title">离线数据</h2>
        <div className="glass card">
          <div className="kv-row"><span>角色数据库</span><strong>约 17 MB</strong></div>
          <div className="kv-row"><span>WebP 图片</span><strong>{images.toLocaleString()} 张</strong></div>
          <div className="kv-row"><span>祈愿记录</span><strong>本地只读</strong></div>
          <div className="kv-row"><span>任务档案</span><strong>按章节懒加载</strong></div>
        </div>
        <p className="muted tiny mt-2">所有数据都随 App 打包，不需要联网即可查询。</p>
      </section>

      <section>
        <h2 className="section-title">关于</h2>
        <div className="stack-sm">
          <Link to="/settings/about" className="settings-row glass"><div><strong>关于这个版本</strong><p className="muted tiny">移动端裁剪说明与数据来源</p></div><span className="chevron">›</span></Link>
        </div>
      </section>

      <p className="settings-footer">SilverMoon Terminal · 非官方粉丝作品，游戏数据版权归米哈游所有。</p>
    </div>
  )
}
