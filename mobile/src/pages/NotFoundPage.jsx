import { Link } from 'react-router-dom'

export default function NotFoundPage() {
  return (
    <div className="screen notfound">
      <div className="notfound-moon">☾</div>
      <h1>页面走丢了</h1>
      <p className="muted">这条路由不在移动版的查询范围内。</p>
      <Link to="/" className="load-more glass">回到首页</Link>
    </div>
  )
}
