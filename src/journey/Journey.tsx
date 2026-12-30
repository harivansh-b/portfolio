import { useEffect, useRef, useState } from 'react'
import { JourneyScene } from './JourneyScene'
import { detectDevice } from './Quality'
import type { TargetKind } from './Interaction'
import { bootStage, fontsReady, onBooted } from '../boot'
import { projects, skills, achievements, leadership, cp } from '../data/profile'
import stats from '../data/profile-stats.json'
import { brandIcon } from '../components/TechIcon'

const PLANET = { github: '#7d8aa5', leetcode: '#ffa116', codeforces: '#3b82f6', codechef: '#a0714f', atcoder: '#22b8cf', geeksforgeeks: '#2f8d46', hackerrank: '#00c46a' } as Record<string, string>

/* "Used in TinyLink, MedChain +3", worked out from each project's tech list. */
function usedIn(skill: string) {
  const names = projects.filter(p => p.tech.includes(skill)).map(p => p.name)
  return names.length ? `Used in ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : 'Part of my tech stack'
}

/* The graphics chip's name, or null without WebGL. The probe context is released at once: phones allow only a few. */
function probeGpu() {
  try {
    const c = document.createElement('canvas'), gl = c.getContext('webgl2')
    if (!gl) return null
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  } catch { return null }
}

export default function Journey({ light, reducedMotion, paused, onAction, sceneRef }: { light: boolean; reducedMotion: boolean; paused: boolean; onAction: (kind: TargetKind, index: number) => void; sceneRef: React.MutableRefObject<JourneyScene | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const latest = useRef({ light, paused, onAction })
  latest.current = { light, paused, onAction }
  const [gpu] = useState(probeGpu)
  const supported = gpu !== null

  useEffect(() => {
    if (!supported || !canvasRef.current) { bootStage('ready'); return }
    let scene: JourneyScene | null = null, cancelled = false, offBoot = () => {}
    /* The labels and decals inside the scene are painted with the web fonts, so those come first. */
    fontsReady().then(async () => {
      bootStage('engine')
      await new Promise(r => setTimeout(r, 30)) // let the launch screen paint before the heavy work
      if (cancelled || !canvasRef.current) return
      const device = detectDevice(gpu ?? '')
      scene = new JourneyScene(canvasRef.current, {
        projects: projects.map(p => ({ name: p.name, featured: p.featured })),
        skills: skills.map(name => { const icon = brandIcon(name); return { name, icon, ring: icon?.color ?? '#6fa8dc', uses: usedIn(name) } }),
        profiles: cp.map(p => ({ name: p.name, ring: PLANET[p.id], icon: p.icon ? brandIcon(p.icon) : null, src: p.logoSrc, hint: `${stats[p.id as keyof typeof stats].value} ${stats[p.id as keyof typeof stats].label.toLowerCase()}` })),
        achievements: achievements.map(a => a.short), crew: leadership.map(l => l.org),
        light: latest.current.light, reducedMotion, low: device.low, quality: device.level, tip: tipRef.current, onAction: (kind, index) => latest.current.onAction(kind, index),
      })
      sceneRef.current = scene
      if (import.meta.env.DEV) Object.assign(window, { __scene: scene })
      scene.setTheme(latest.current.light); scene.setPaused(latest.current.paused)
      bootStage('scene')
      if (!await scene.prepare()) return
      bootStage('ready')
      offBoot = onBooted(() => scene?.playIntro())
    }).catch(() => bootStage('ready'))
    return () => { cancelled = true; offBoot(); scene?.dispose(); sceneRef.current = null }
    // The scene is created once; theme changes are animated through setTheme below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, reducedMotion])

  useEffect(() => { sceneRef.current?.setTheme(light) }, [light])
  useEffect(() => { sceneRef.current?.setPaused(paused) }, [paused])

  return (
    <>
      <div className={'scene-layer' + (supported ? '' : ' scene-fallback')} aria-hidden="true">{supported && <canvas ref={canvasRef} />}</div>
      <div className="scene-tip" ref={tipRef} aria-hidden="true"><b /><small /></div>
    </>
  )
}
