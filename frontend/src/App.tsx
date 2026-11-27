import { AnimatePresence } from 'framer-motion'
import { useCallback, useEffect, useState } from 'react'
import { Hud, Narration, TopBar, type LiveConfig } from './components/Chrome'
import { ArtifactDock, HumanModal, Intro, ShipCard, Timeline } from './components/Overlays'
import { ShaderBackground } from './components/ShaderBackground'
import { Stage } from './components/Stage'
import { WireLog } from './components/WireLog'
import { camera, clearFx, overview } from './lib/fx'
import { api, connectLive, disconnectLive, loadBundledReplay, probeLive } from './lib/live'
import { player, usePlayer } from './lib/store'

export default function App() {
  const [intro, setIntro] = useState(true)
  const [director, setDirector] = useState(true)
  const [cfg, setCfg] = useState<LiveConfig>({
    prompt: 'Add a dark-mode toggle to our app',
    brain: 'mock',
    qaFailOnce: true,
    askHuman: true,
  })
  const mode = usePlayer((p) => p.mode)

  useEffect(() => {
    loadBundledReplay().then((r) => player.load(r))
    probeLive()
    const id = setInterval(probeLive, 8000)
    return () => clearInterval(id)
  }, [])

  const endIntro = useCallback(() => {
    setIntro(false)
    setTimeout(() => player.get().mode === 'replay' && player.play(), 900)
  }, [])

  const onMode = async (m: 'replay' | 'live') => {
    clearFx()
    overview()
    if (m === 'live') {
      connectLive()
    } else {
      disconnectLive()
      player.load(await loadBundledReplay())
    }
  }

  const onRun = () => {
    if (mode === 'replay') {
      const { cursor, total, playing } = player.get()
      if (!playing && cursor >= total) {
        clearFx()
        player.seek(0)
      }
      player.toggle()
    } else {
      clearFx()
      api.run(cfg).catch(() => {})
    }
  }

  useEffect(() => {
    camera.director = director
    if (!director) overview()
  }, [director])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return
      if (e.code === 'Space') {
        e.preventDefault()
        player.toggle()
      }
      if (e.key === 'd') setDirector((d) => !d)
      if (e.key === 'ArrowRight') player.seek(player.get().cursor + 1)
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])

  return (
    <div className="app">
      <ShaderBackground />
      <TopBar cfg={cfg} setCfg={setCfg} onRun={onRun} onMode={onMode} />
      <main className="main">
        <section className="stage-wrap">
          <Stage />
          <Hud />
          <Narration />
          <ArtifactDock />
          <ShipCard />
          <button className={`director ${director ? 'on' : ''}`} onClick={() => setDirector(!director)} title="Auto camera (D)">
            🎥 Director {director ? 'on' : 'off'}
          </button>
        </section>
        <WireLog />
      </main>
      <Timeline />
      <HumanModal />
      <AnimatePresence>{intro && <Intro onDone={endIntro} />}</AnimatePresence>
    </div>
  )
}
