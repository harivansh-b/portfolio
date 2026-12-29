/* Automatic render quality, in the spirit of a video player's "Auto": start from a guess about the device, step down as
   soon as frames arrive late, and step back up once there has been room to spare for a while. */

export type Level = { scale: number; blur: boolean; detail: number }

/* Ordered by how little each step is noticed: frosted glass first, then resolution and particle count. */
export const LEVELS: Level[] = [
  { scale: 1, blur: true, detail: 1 },
  { scale: 1, blur: false, detail: 1 },
  { scale: .85, blur: false, detail: .8 },
  { scale: .72, blur: false, detail: .6 },
  { scale: .6, blur: false, detail: .4 },
]
const LAST = LEVELS.length - 1, KEY = 'hb-quality'
const SLOW = 1 / 50, SMOOTH = 1 / 57, WINDOW = 45, CALM = 4, FIRST_RETRY = 20

export type Device = { low: boolean; level: number }

/* `low` picks the lighter models and textures (fixed for the visit); `level` is only where the automatic control starts. */
export function detectDevice(gpu: string): Device {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const software = /swiftshader|llvmpipe|softpipe|basic render/i.test(gpu)
  const modest = /\bu?hd graphics|mali|powervr|adreno.*\b[2-5]\d\d\b/i.test(gpu)
  const low = software || matchMedia('(pointer: coarse)').matches || innerWidth < 820 || (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4
  let level = software ? LAST : low || modest ? 1 : 0
  /* what this device settled on last time beats any guess */
  try { const saved = localStorage.getItem(KEY); if (saved !== null && LEVELS[+saved]) level = +saved } catch { /* storage unavailable */ }
  return { low, level }
}

export class Quality {
  level: number
  /** Steady 30 fps: the last resort, because even pacing looks smoother than a rate that jumps around. */
  halfRate = false
  private frames: number[] = []; private span = 0; private stalled = false
  private time = 0; private calm = 0; private jitter = 0
  private retryAt = 0; private wait = FIRST_RETRY; private raisedAt = -Infinity
  private slowest = 0; private pixelBound = true

  constructor(level: number, private onChange: (level: Level) => void, private save = true) { this.level = level }

  /** Feed the time since the previous frame, in seconds. */
  sample(dt: number) {
    const stall = dt > .4, repeated = stall && this.stalled
    this.stalled = stall
    if (stall && !repeated) return // a tab switch or a one-off stall says nothing about the device; several in a row do
    this.time += dt
    if (this.halfRate) { if (this.time >= this.retryAt) this.raise(); return }
    this.frames.push(dt); this.span += dt
    if (this.frames.length < WINDOW && (this.span < 2 || this.frames.length < 4)) return
    const { span } = this
    const sorted = this.frames.sort((a, b) => a - b), median = sorted[sorted.length >> 1], late = sorted[Math.floor(sorted.length * .85)]
    this.clear()
    /* mostly on time with a few late frames is often just another program being busy: act only if it keeps happening,
       and never give up more than a little for it */
    this.jitter = late > SLOW * 2 ? this.jitter + 1 : 0
    if (median > SLOW || (this.jitter >= 4 && this.level < 2)) return this.lower(median)
    this.calm = median < SMOOTH && late < SLOW * 1.2 ? this.calm + span : 0
    if (this.level > 0 && this.calm > CALM && this.time >= this.retryAt) this.raise()
  }

  private clear() { this.frames = []; this.span = 0 }

  private lower(median: number) {
    this.calm = this.jitter = 0
    /* The higher level failed straight after we tried it: leave it alone for longer each time, so quality never flickers. */
    if (this.time - this.raisedAt < 8) this.wait = Math.min(this.wait * 2, 600)
    this.retryAt = this.time + this.wait
    if (this.level < LAST && this.pixelBound) { this.slowest = Math.max(this.slowest, median); return this.set(this.level + 1) }
    this.halfRate = true
    /* Fewer pixels did not help, so the limit is elsewhere (busy CPU, battery saver): no reason to look worse for it. */
    if (this.pixelBound && this.slowest && median > this.slowest * .85) { this.pixelBound = false; this.set(2) }
  }

  private raise() {
    this.calm = 0; this.raisedAt = this.time
    this.retryAt = this.time + this.wait
    if (this.halfRate) { this.halfRate = false; this.clear(); return }
    this.slowest = 0; this.pixelBound = true
    this.set(this.level - 1)
  }

  private set(level: number) {
    this.level = level; this.clear()
    if (this.save) try { localStorage.setItem(KEY, String(level)) } catch { /* storage unavailable */ }
    this.onChange(LEVELS[level])
  }
}
