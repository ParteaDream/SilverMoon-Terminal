import { useEffect } from 'react'
import { useRef } from 'react'
import { HashRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom'
import { DataProvider, useData } from './lib/DataProvider'
import TabBar from './components/TabBar'
import SwipeBack from './components/SwipeBack'
import { ErrorState } from './components/ui'
import HomePage from './pages/HomePage'
import LibraryPage from './pages/LibraryPage'
import CharactersPage from './pages/CharactersPage'
import CharacterDetailPage from './pages/CharacterDetailPage'
import WeaponsPage from './pages/WeaponsPage'
import WeaponDetailPage from './pages/WeaponDetailPage'
import ArtifactsPage from './pages/ArtifactsPage'
import ArtifactDetailPage from './pages/ArtifactDetailPage'
import MaterialsPage from './pages/MaterialsPage'
import MaterialDetailPage from './pages/MaterialDetailPage'
import FoodsPage from './pages/FoodsPage'
import FoodDetailPage from './pages/FoodDetailPage'
import BooksPage from './pages/BooksPage'
import BookDetailPage from './pages/BookDetailPage'
import BookReaderPage from './pages/BookReaderPage'
import QuestsPage from './pages/QuestsPage'
import QuestDetailPage from './pages/QuestDetailPage'
import WishesPage from './pages/WishesPage'
import WishDetailPage from './pages/WishDetailPage'
import ChallengesPage from './pages/ChallengesPage'
import ChallengeDetailPage from './pages/ChallengeDetailPage'
import EnemiesPage from './pages/EnemiesPage'
import EnemyDetailPage from './pages/EnemyDetailPage'
import GameDataPage from './pages/GameDataPage'
import GameDataDetailPage from './pages/GameDataDetailPage'
import WebsitesPage from './pages/WebsitesPage'
import VersionsPage from './pages/VersionsPage'
import VersionDetailPage from './pages/VersionDetailPage'
import TerminalPage from './pages/TerminalPage'
import BirthdayPage from './pages/BirthdayPage'
import WiseHallPage from './pages/WiseHallPage'
import WishViewerPage from './pages/WishViewerPage'
import SimulankaPage from './pages/SimulankaPage'
import SearchPage from './pages/SearchPage'
import SettingsPage from './pages/SettingsPage'
import AboutPage from './pages/AboutPage'
import NotFoundPage from './pages/NotFoundPage'

function ScrollToTop() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const initialRef = useRef(true)

  useEffect(() => {
    const isInitial = initialRef.current
    initialRef.current = false
    const storageKey = `silvermoon.scroll.${location.key}`
    let restoreTimer = 0
    let attempts = 0

    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

    const saveCurrent = () => {
      try { sessionStorage.setItem(storageKey, String(window.scrollY)) } catch (_) { /* private mode */ }
    }
    const onKeyDown = event => {
      if (event.key === 'Enter' || event.key === ' ') saveCurrent()
    }

    // Capture before a link/tab/swipe leaves this history entry. A cleanup
    // effect would read 0 after the browser has already clamped the new page,
    // which was why positions were lost.
    document.addEventListener('click', saveCurrent, true)
    document.addEventListener('touchstart', saveCurrent, { capture: true, passive: true })
    document.addEventListener('pointerdown', saveCurrent, { capture: true, passive: true })
    document.addEventListener('keydown', onKeyDown, true)

    const restore = () => {
      const saved = Number(sessionStorage.getItem(storageKey) || 0)
      if (!saved) return
      window.scrollTo(0, saved)
      if (Math.abs(window.scrollY - saved) > 2 && attempts < 30) {
        attempts += 1
        restoreTimer = window.setTimeout(restore, 80)
      }
    }

    if (!isInitial && navigationType === 'POP') {
      requestAnimationFrame(restore)
    } else {
      window.scrollTo(0, 0)
      try { sessionStorage.setItem(storageKey, '0') } catch (_) { /* private mode */ }
    }

    return () => {
      window.clearTimeout(restoreTimer)
      document.removeEventListener('click', saveCurrent, true)
      document.removeEventListener('touchstart', saveCurrent, true)
      document.removeEventListener('pointerdown', saveCurrent, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [location.key, navigationType])

  return null
}

function Shell() {
  const { ready, error } = useData()
  const location = useLocation()
  const navigationType = useNavigationType()
  const immersive = location.pathname.startsWith('/terminal/simulanka') || /^\/books\/[^/]+\/read\/[^/]+/.test(location.pathname)

  if (error) {
    return (
      <div className="app">
        <div className="app-bg"><span className="grain" /></div>
        <main className="app-main"><ErrorState message={error} /></main>
      </div>
    )
  }

  return (
    <div className="app">
      <div className="app-bg"><span className="grain" /></div>
      <main className={`app-main ${ready ? '' : 'app-booting'} ${navigationType === 'POP' ? 'nav-back' : 'nav-forward'}`} key={location.pathname}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/characters" element={<CharactersPage />} />
          <Route path="/characters/:id" element={<CharacterDetailPage />} />
          <Route path="/weapons" element={<WeaponsPage />} />
          <Route path="/weapons/:id" element={<WeaponDetailPage />} />
          <Route path="/artifacts" element={<ArtifactsPage />} />
          <Route path="/artifacts/:id" element={<ArtifactDetailPage />} />
          <Route path="/materials" element={<MaterialsPage />} />
          <Route path="/materials/:id" element={<MaterialDetailPage />} />
          <Route path="/foods" element={<FoodsPage />} />
          <Route path="/foods/:id" element={<FoodDetailPage />} />
          <Route path="/books" element={<BooksPage />} />
          <Route path="/books/:id" element={<BookDetailPage />} />
          <Route path="/books/:id/read/:volumeId" element={<BookReaderPage />} />
          <Route path="/quests" element={<QuestsPage />} />
          <Route path="/quests/:id" element={<QuestDetailPage />} />
          <Route path="/wishes" element={<WishesPage />} />
          <Route path="/wishes/:id" element={<WishDetailPage />} />
          <Route path="/challenges" element={<ChallengesPage />} />
          <Route path="/challenges/:id" element={<ChallengeDetailPage />} />
          <Route path="/enemies" element={<EnemiesPage />} />
          <Route path="/enemies/:id" element={<EnemyDetailPage />} />
          <Route path="/data" element={<GameDataPage />} />
          <Route path="/data/:id" element={<GameDataDetailPage />} />
          <Route path="/websites" element={<WebsitesPage />} />
          <Route path="/versions" element={<VersionsPage />} />
          <Route path="/versions/:version" element={<VersionDetailPage />} />
          <Route path="/terminal" element={<TerminalPage />} />
          <Route path="/terminal/birthday" element={<BirthdayPage />} />
          <Route path="/terminal/wisehall" element={<WiseHallPage />} />
          <Route path="/terminal/wish" element={<WishViewerPage />} />
          <Route path="/terminal/simulanka" element={<SimulankaPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/about" element={<AboutPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      {immersive ? null : <TabBar />}
    </div>
  )
}

export default function App() {
  useEffect(() => {
    const editable = target => target?.closest?.('input, textarea, select, [contenteditable="true"]')
    const stop = event => {
      if (editable(event.target)) return
      event.preventDefault()
    }
    document.addEventListener('contextmenu', stop, { capture: true })
    document.addEventListener('selectstart', stop, { capture: true })
    document.addEventListener('dragstart', stop, { capture: true })
    return () => {
      document.removeEventListener('contextmenu', stop, true)
      document.removeEventListener('selectstart', stop, true)
      document.removeEventListener('dragstart', stop, true)
    }
  }, [])

  return (
    <DataProvider>
      <HashRouter>
        <ScrollToTop />
        <SwipeBack />
        <Shell />
      </HashRouter>
    </DataProvider>
  )
}
