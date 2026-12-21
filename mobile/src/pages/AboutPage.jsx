import { useNavigate } from 'react-router-dom'
import { PageHeader } from '../components/ui'

export default function AboutPage() {
  const navigate = useNavigate()
  return (
    <div className="screen about-screen">
      <PageHeader title="关于" subtitle="About" back onBack={() => navigate(-1)} />
      <section className="about-hero glass">
        <div className="about-moon">☾</div>
        <h1>SilverMoon Terminal</h1>
        <p className="muted">把提瓦特的资料装进口袋。</p>
        <span className="badge">Mobile · Query Edition</span>
      </section>
      <article className="glass card about-body">
        <h2>这个版本保留了什么</h2>
        <p>角色、武器、圣遗物、材料、食物、书籍、任务、祈愿、挑战、敌情、游戏机制、站点与版本速览，全部查询功能；终端保留生日日历、智慧宫、祈愿捕捉站、希穆兰卡与全局搜索。</p>
        <h2>去掉了什么</h2>
        <p>计算器、备忘录、银行、AI、资源库、阅览器等与桌面操作强相关或与查询无关的模块；桌面端的窗口拖拽、Dock 与键盘快捷键也不在移动版中。</p>
        <h2>数据与图片</h2>
        <p>数据来自随仓库维护的基线数据库与本地图包，构建时只抽取查询实际引用的图片并转为 WebP，因此离线可用，也不会把整份图包塞进 App。</p>
        <h2>版权</h2>
        <p>非官方粉丝作品。原神及其角色、图片、文本版权归米哈游所有；本项目仅用于资料整理与学习交流。</p>
      </article>
    </div>
  )
}
