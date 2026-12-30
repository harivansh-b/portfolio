/* Launch-screen controller. Its markup and CSS live in index.html so it paints before any JavaScript arrives;
   this module moves the rocket along the route as real loading milestones complete, then hands over to the page. */

const STAGES = {
  app: [.3, 'Systems online'],
  fonts: [.45, 'Star charts loaded'],
  engine: [.62, 'Fuelling the rocket'],
  scene: [.82, 'Assembling the solar system'],
  ready: [1, 'Ignition'],
} as const

/* Never hold the page hostage: on a very slow device or connection it opens without waiting for the 3D scene. */
const MAX_WAIT = 7000

let target = .14, shown = .04, finished = false, raf = 0, last = 0
const waiting: (() => void)[] = []
const el = <T extends Element>(sel: string) => document.querySelector<T>(sel)

function draw() {
  const path = el<SVGPathElement>('#boot-path'), done = el<SVGPathElement>('#boot-done'), ship = el<SVGGElement>('#boot-ship'), pct = el('#boot-pct')
  if (!path || !done || !ship) return
  const len = path.getTotalLength(), at = len * shown
  const p = path.getPointAtLength(at), a = path.getPointAtLength(Math.max(0, at - 1)), b = path.getPointAtLength(Math.min(len, at + 1))
  done.style.strokeDasharray = `${at} ${len}`
  ship.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI})`)
  if (pct) pct.textContent = String(Math.round(shown * 100)).padStart(3, '0')
}

function tick(now: number) {
  const dt = Math.min((now - last) / 1000, .05); last = now
  /* ease towards the milestone, plus a slow creep in between so it never looks frozen */
  shown = Math.min(1, shown + Math.max(0, target - shown) * (1 - Math.exp(-dt * 7)) + (shown < target + .06 ? dt * .015 : 0))
  if (target >= 1 && shown > .99) { shown = 1; draw(); finish(); return }
  draw()
  raf = requestAnimationFrame(tick)
}

function finish() {
  if (finished) return
  finished = true
  cancelAnimationFrame(raf); clearTimeout(timer)
  document.documentElement.classList.add('booted')
  waiting.splice(0).forEach(cb => cb())
  const root = el<HTMLElement>('#boot')
  if (!root) return
  root.classList.add('leaving')
  setTimeout(() => root.remove(), 1000)
}

export function bootStage(stage: keyof typeof STAGES) {
  const [value, text] = STAGES[stage]
  if (value <= target) return
  target = value
  const status = el('#boot-status')
  if (status) status.textContent = text
}

/** Runs when the launch screen starts to leave, or straight away if it already has. Returns an unsubscribe. */
export function onBooted(cb: () => void) {
  if (finished) { cb(); return () => {} }
  waiting.push(cb)
  return () => { const i = waiting.indexOf(cb); if (i >= 0) waiting.splice(i, 1) }
}

/** Web fonts load without blocking the first paint; the 3D labels are painted with them, so wait briefly. */
export function fontsReady() {
  const wanted = ['600 40px "Space Grotesk"', '500 12px "DM Mono"', 'italic 400 40px "Instrument Serif"']
  const link = el<HTMLLinkElement>('#web-fonts')
  const sheet = !link || link.media !== 'print' ? Promise.resolve() : new Promise<void>(r => {
    link.addEventListener('load', () => r(), { once: true }); link.addEventListener('error', () => r(), { once: true })
  })
  return Promise.race([
    sheet.then(() => Promise.all(wanted.map(f => document.fonts.load(f)))).catch(() => {}),
    new Promise(r => setTimeout(r, 2500)),
  ])
}

/* Background tabs get no animation frames; this timer still opens the page there. */
const timer = window.setTimeout(finish, MAX_WAIT)
raf = requestAnimationFrame(now => { last = now; tick(now) })
