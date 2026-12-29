import * as THREE from 'three'

export type TargetKind = 'rocket' | 'astronaut' | 'satellite' | 'station' | 'club' | 'skill' | 'profile' | 'asteroid' | 'ring' | 'planet'

/* Something in the scene the pointer can touch. Hit areas are plain spheres (or flat rings), so picking stays cheap. */
export interface Target {
  kind: TargetKind
  index: number
  title: string
  hint: string
  /** Extra pick radius in screen space for small, far objects; 0 for large bodies. */
  slack?: number
  draggable?: boolean
  /** Wins over anything behind or around it (the astronaut sits inside the rocket's hit area). */
  priority?: boolean
  ring?: { normal: THREE.Vector3; tube: number }
  active: (s: number) => boolean
  center: (out: THREE.Vector3) => THREE.Vector3
  radius: () => number
}

export interface InteractionEvents {
  hover: (target: Target | null) => void
  click: (target: Target) => void
  grab: (target: Target, point: THREE.Vector3) => void
  drag: (target: Target, dx: number, dy: number, dt: number) => void
  release: (target: Target) => void
}

/* Only the empty parts of the page belong to the scene; anything with content keeps its normal behaviour. */
const OPEN_AREA = '.stage, main, #smooth-content, #smooth-wrapper, .scene-layer, .scene-layer *, body, html'
const MAX_REACH = 110

export class Interaction {
  hovered: Target | null = null
  grabbed: Target | null = null
  private ray = new THREE.Raycaster()
  private ndc = new THREE.Vector2()
  private pointer = { x: 0, y: 0, over: false, touch: false }
  private press: { x: number; y: number; t: number; target: Target; moved: boolean; id: number } | null = null
  private last = { x: 0, y: 0, t: 0 }
  private c = new THREE.Vector3()
  private hit = new THREE.Vector3()
  private frame = 0
  private s = 0
  private enabled = true
  private tipX = 0; private tipY = 0

  constructor(private canvas: HTMLCanvasElement, private camera: THREE.PerspectiveCamera, private targets: Target[], private events: InteractionEvents, private tip: HTMLElement | null) {
    addEventListener('pointermove', this.onMove, { passive: true })
    addEventListener('pointerdown', this.onDown, { passive: true })
    addEventListener('pointerup', this.onUp)
    addEventListener('pointercancel', this.onCancel)
    addEventListener('mousedown', this.onMouseDown)
    document.documentElement.addEventListener('pointerleave', this.onLeave)
  }

  dispose() {
    removeEventListener('pointermove', this.onMove)
    removeEventListener('pointerdown', this.onDown)
    removeEventListener('pointerup', this.onUp)
    removeEventListener('pointercancel', this.onCancel)
    removeEventListener('mousedown', this.onMouseDown)
    document.documentElement.removeEventListener('pointerleave', this.onLeave)
    this.setEnabled(false)
  }

  setEnabled(on: boolean) {
    this.enabled = on
    if (on) return
    this.pointer.over = false
    this.onCancel()
    this.setHover(null)
  }

  /** Called once per frame: objects move under a still pointer, so hovering is re-checked here rather than on move. */
  update(s: number, dt: number) {
    this.s = s
    if (!this.enabled) return
    if (!this.press && this.frame++ % 2 === 0) this.setHover(this.pointer.over && !this.pointer.touch ? this.pick(this.pointer.x, this.pointer.y) : null)
    if (this.tip && this.hovered) {
      const k = 1 - Math.exp(-dt * 22)
      this.tipX += (this.pointer.x - this.tipX) * k; this.tipY += (this.pointer.y - this.tipY) * k
      this.tip.style.transform = `translate3d(${this.tipX.toFixed(1)}px, ${this.tipY.toFixed(1)}px, 0)`
    }
  }

  private pick(x: number, y: number): Target | null {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    this.ndc.set((x / w) * 2 - 1, 1 - (y / h) * 2)
    this.ray.setFromCamera(this.ndc, this.camera)
    const { origin: o, direction: d } = this.ray.ray
    let best: Target | null = null, bestT = Infinity
    for (const target of this.targets) {
      if (!target.active(this.s)) continue
      const c = target.center(this.c), r = target.radius()
      if (r <= 0) continue
      let t: number
      if (target.ring) {
        const denom = target.ring.normal.dot(d)
        if (Math.abs(denom) < .05) continue
        t = target.ring.normal.dot(this.hit.subVectors(c, o)) / denom
        if (t < 0 || t > MAX_REACH) continue
        const off = Math.abs(this.hit.copy(o).addScaledVector(d, t).distanceTo(c) - r)
        if (off > target.ring.tube + t * .01) continue
      } else {
        const along = this.hit.subVectors(c, o).dot(d)
        if (along < 0) continue
        const reach = r + along * (target.slack ?? 0)
        const miss = Math.max(0, this.hit.lengthSq() - along * along)
        if (miss > reach * reach) continue
        if (target.kind !== 'planet' && along > MAX_REACH) continue
        t = along - Math.sqrt(reach * reach - miss)
      }
      if (target.priority) return target
      if (t < bestT) { best = target; bestT = t }
    }
    if (best) this.hit.copy(o).addScaledVector(d, bestT)
    return best
  }

  private setHover(target: Target | null) {
    if (target === this.hovered) return
    const root = document.documentElement
    if (target && !this.hovered) { this.tipX = this.pointer.x; this.tipY = this.pointer.y }
    this.hovered = target
    root.classList.toggle('scene-hot', !!target)
    if (this.tip) {
      this.tip.classList.toggle('on', !!target)
      if (target) { this.tip.children[0].textContent = target.title; this.tip.children[1].textContent = target.hint }
    }
    this.events.hover(target)
  }

  private open(e: Event) { return this.enabled && e.target instanceof Element && e.target.matches(OPEN_AREA) }

  private onMove = (e: PointerEvent) => {
    this.pointer.x = e.clientX; this.pointer.y = e.clientY
    this.pointer.touch = e.pointerType === 'touch'
    this.pointer.over = !!this.press || this.open(e)
    const p = this.press
    if (!p || e.pointerId !== p.id) return
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) {
      p.moved = true
      if (p.target.draggable) { this.grabbed = p.target; document.documentElement.classList.add('scene-grab') }
    }
    if (this.grabbed) {
      const dt = Math.max(.004, (e.timeStamp - this.last.t) / 1000)
      this.events.drag(this.grabbed, e.clientX - this.last.x, e.clientY - this.last.y, dt)
    }
    this.last.x = e.clientX; this.last.y = e.clientY; this.last.t = e.timeStamp
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.open(e)) return
    this.pointer.x = e.clientX; this.pointer.y = e.clientY; this.pointer.touch = e.pointerType === 'touch'
    const target = this.pick(e.clientX, e.clientY)
    if (!target) return
    this.press = { x: e.clientX, y: e.clientY, t: e.timeStamp, target, moved: false, id: e.pointerId }
    this.last = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    this.events.grab(target, this.hit)
  }

  /* Dragging a model must not start a text selection. Runs right after pointerdown. */
  private onMouseDown = (e: MouseEvent) => { if (this.press) e.preventDefault() }

  private onUp = (e: PointerEvent) => {
    const p = this.press
    if (!p || e.pointerId !== p.id) return
    this.onCancel()
    if (!p.moved && e.timeStamp - p.t < 600) this.events.click(p.target)
  }

  private onCancel = () => {
    const p = this.press
    this.press = null; this.grabbed = null
    document.documentElement.classList.remove('scene-grab')
    if (p) this.events.release(p.target)
  }

  private onLeave = () => { this.pointer.over = false }
}
