import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, ChevronRight, X } from 'lucide-react'
import { cp, type CodingProfile } from '../data/profile'
import snapshot from '../data/profile-stats.json'
import type { ProfileStats } from '../../api/profiles'
import TechIcon from './TechIcon'

/* Cards show the saved snapshot; opening one refreshes it from /api/profiles (cached for six hours). */
const SAVED = snapshot as unknown as Record<string, ProfileStats>
const WEEK = 7, DAY = 864e5
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const pretty = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
const singular = (unit: string, n: number) => n === 1 ? unit.replace(/s$/, '') : unit

type Cell = { date: string; count: number; col: number; row: number; level: number }

/* Lays a date range out in week columns (Sunday first) and grades each day 0-4 against the busiest days in the range. */
function buildMap(days: Record<string, number>, from: number, to: number) {
  const start = from - new Date(from).getUTCDay() * DAY, cells: Cell[] = []
  const active = Object.entries(days).filter(([d, n]) => n > 0 && d >= iso(from) && d <= iso(to)).map(([, n]) => n).sort((a, b) => a - b)
  const at = (q: number) => active[Math.min(active.length - 1, Math.floor(active.length * q))] ?? 1
  const steps = [at(.35), at(.65), at(.88)]
  const months: { col: number; name: string }[] = []
  let total = 0, best = 0, run = 0
  for (let t = from; t <= to; t += DAY) {
    const date = iso(t), count = days[date] ?? 0, i = Math.round((t - start) / DAY), col = Math.floor(i / WEEK)
    cells.push({ date, count, col, row: i % WEEK, level: !count ? 0 : count <= steps[0] ? 1 : count <= steps[1] ? 2 : count <= steps[2] ? 3 : 4 })
    total += count; run = count ? run + 1 : 0; best = Math.max(best, run)
    if (date.endsWith('-01') && (!months.length || col - months[months.length - 1].col > 2)) months.push({ col, name: pretty(date, { month: 'short' }) })
  }
  return { cells, months, cols: cells[cells.length - 1].col + 1, total, active: active.length, best }
}

const lastYear = () => { const to = Math.floor(Date.now() / DAY) * DAY; return [to - 364 * DAY, to] as const }

function HeatMap({ days, unit, range, mini = false }: { days: Record<string, number>; unit: string; range: readonly [number, number]; mini?: boolean }) {
  const [from, to] = range
  const map = useMemo(() => buildMap(days, from, to), [days, from, to])
  const scroller = useRef<HTMLDivElement>(null)
  /* On narrow screens the map scrolls sideways; start at the most recent weeks. */
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth }, [map])
  const size = 10, gap = 2.5, pitch = size + gap, top = mini ? 0 : 16
  const summary = `${map.total.toLocaleString('en-US')} ${singular(unit, map.total)} on ${map.active} active days between ${pretty(iso(from))} and ${pretty(iso(to))}`
  return (
    <div className={'heat' + (mini ? ' mini' : '')} ref={scroller}>
      <svg viewBox={`0 0 ${map.cols * pitch - gap} ${WEEK * pitch - gap + top}`} role="img" aria-label={summary}>
        {!mini && map.months.map(m => <text key={m.col} x={m.col * pitch} y={9}>{m.name}</text>)}
        {map.cells.map(c => <rect key={c.date} className={'l' + c.level} x={c.col * pitch} y={c.row * pitch + top} width={size} height={size} rx={2.2} data-tip={mini ? undefined : `${c.count ? `${c.count} ${singular(unit, c.count)}` : `No ${unit}`} on ${pretty(c.date)}`} />)}
      </svg>
    </div>
  )
}

function Spark({ history }: { history: [string, number, string][] }) {
  const v = history.map(h => h[1]), lo = Math.min(...v), hi = Math.max(...v)
  const pts = v.map((y, i) => `${(i / Math.max(1, v.length - 1)) * 100},${27 - ((y - lo) / (hi - lo || 1)) * 24}`)
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`0,30 ${pts.join(' ')} 100,30`} /><polyline points={pts.join(' ')} />
    </svg>
  )
}

function RatingChart({ history }: { history: [string, number, string][] }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  const [at, setAt] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current!, ro = new ResizeObserver(() => setW(el.clientWidth))
    setW(el.clientWidth); ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const h = 170, left = 40, right = 14, top = 12, bottom = 24
  const t = history.map(p => Date.parse(p[0])), v = history.map(p => p[1])
  const step = Math.max(...v) - Math.min(...v) > 900 ? 500 : Math.max(...v) - Math.min(...v) > 350 ? 200 : 100
  const lo = Math.floor(Math.min(...v) / step) * step, hi = Math.ceil((Math.max(...v) + 1) / step) * step
  const x = (i: number) => left + ((t[i] - t[0]) / (t[t.length - 1] - t[0] || 1)) * (w - left - right)
  const y = (r: number) => top + (1 - (r - lo) / (hi - lo)) * (h - top - bottom)
  const ticks = Array.from({ length: (hi - lo) / step + 1 }, (_, i) => lo + i * step)
  const shown = at ?? history.length - 1, line = history.map((p, i) => `${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    let best = 0
    for (let i = 1; i < t.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i
    setAt(best)
  }
  return (
    <div className="rating" ref={box}>
      <p className="rating-read"><b>{history[shown][1]}</b><span>{history[shown][2]}</span><time>{pretty(history[shown][0])}</time></p>
      <svg width={w} height={h} role="img" aria-label={`Rating after ${history.length} contests, from ${v[0]} to ${v[v.length - 1]}`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {ticks.map(r => <g key={r}><line className="grid" x1={left} x2={w - right} y1={y(r)} y2={y(r)} /><text x={left - 8} y={y(r) + 3.5} textAnchor="end">{r}</text></g>)}
        <text x={left} y={h - 5}>{pretty(history[0][0], { month: 'short', year: 'numeric' })}</text>
        <text x={w - right} y={h - 5} textAnchor="end">{pretty(history[history.length - 1][0], { month: 'short', year: 'numeric' })}</text>
        <polygon className="area" points={`${x(0)},${y(lo)} ${line} ${x(t.length - 1)},${y(lo)}`} />
        <polyline className="line" points={line} />
        {at !== null && <line className="cross" x1={x(at)} x2={x(at)} y1={top} y2={h - bottom} />}
        <circle cx={x(shown)} cy={y(v[shown])} r={5} />
      </svg>
      <table className="sr-only"><caption>Rating history</caption><tbody>{history.map((p, i) => <tr key={i}><td>{p[0]}</td><td>{p[2]}</td><td>{p[1]}</td></tr>)}</tbody></table>
    </div>
  )
}

const Mark = ({ p, size }: { p: CodingProfile; size: number }) => p.logoSrc
  ? <img className="pf-logo" src={p.logoSrc} alt="" width={size} height={size} loading="lazy" />
  : <span className="pf-logo" style={{ width: size, height: size }}><TechIcon name={p.icon!} size={size * .68} /></span>

function Bars({ parts }: { parts: { label: string; value: number }[] }) {
  const max = Math.max(...parts.map(p => p.value))
  return <ul className="split">{parts.map(p => <li key={p.label}><span>{p.label}</span><i><u style={{ width: `${(p.value / max) * 100}%` }} /></i><b>{p.value.toLocaleString('en-US')}</b></li>)}</ul>
}

const Badges = ({ list }: { list: { name: string; stars: number }[] }) =>
  <ul className="pf-badges">{list.map(b => <li key={b.name}><b>{b.name}</b><span aria-label={`${b.stars} of 5 stars`}>{'★'.repeat(b.stars)}<s>{'★'.repeat(5 - b.stars)}</s></span></li>)}</ul>

function ProfileModal({ p, data, onClose }: { p: CodingProfile; data: ProfileStats; onClose: () => void }) {
  const [year, setYear] = useState<number | null>(null)
  const [touched, setTouched] = useState(false)
  const close = useRef<HTMLButtonElement>(null)
  const years = useMemo(() => [...new Set(Object.keys(data.days).map(d => Number(d.slice(0, 4))))].sort((a, b) => b - a), [data])
  const recent = lastYear(), quiet = !Object.keys(data.days).some(d => d >= iso(recent[0]))
  /* Open on the last 12 months, or on the latest active year if nothing happened since. */
  const shown = touched ? year : quiet ? years[0] ?? null : null
  const range = useMemo(() => shown === null ? lastYear() : [Date.UTC(shown, 0, 1), Math.min(Date.UTC(shown, 11, 31), Math.floor(Date.now() / DAY) * DAY)] as const, [shown])
  const map = useMemo(() => buildMap(data.days, range[0], range[1]), [data, range])

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    close.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    addEventListener('keydown', onKey)
    return () => { removeEventListener('keydown', onKey); back?.focus?.({ preventScroll: true }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return createPortal(
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section className="modal pf-modal" role="dialog" aria-modal="true" aria-label={`${p.name} stats`} onClick={e => e.stopPropagation()}>
        <button className="close" ref={close} onClick={onClose} aria-label="Close"><X size={18} /></button>
        <header className="pf-head">
          <Mark p={p} size={46} />
          <div><h2>{p.name}</h2><p>@{p.handle}</p></div>
          <div className="pf-hero"><strong>{data.value}</strong><span>{data.label}</span></div>
        </header>
        <dl className="pf-tiles">{data.stats.map(s => <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>)}</dl>

        <div className="pf-block">
          <div className="pf-bar">
            <h3>{data.unit === 'contributions' ? 'Contribution map' : 'Submission map'}</h3>
            <div className="pf-years" role="group" aria-label="Period">
              <button className={shown === null ? 'on' : ''} aria-pressed={shown === null} onClick={() => { setTouched(true); setYear(null) }}>12 months</button>
              {years.map(y => <button key={y} className={shown === y ? 'on' : ''} aria-pressed={shown === y} onClick={() => { setTouched(true); setYear(y) }}>{y}</button>)}
            </div>
          </div>
          <HeatMap days={data.days} unit={data.unit} range={range} />
          <p className="pf-foot">
            <span><b>{map.total.toLocaleString('en-US')}</b> {singular(data.unit, map.total)} · <b>{map.active}</b> active days · <b>{map.best}</b>-day best run</span>
            <span className="heat-key" aria-hidden="true">Less<i className="l0" /><i className="l1" /><i className="l2" /><i className="l3" /><i className="l4" />More</span>
          </p>
        </div>

        {data.history && data.history.length > 1 && <div className="pf-block"><div className="pf-bar"><h3>Contest rating</h3></div><RatingChart history={data.history} /></div>}
        {data.split && <div className="pf-block"><div className="pf-bar"><h3>{data.split.title}</h3></div><Bars parts={data.split.parts} /></div>}
        {data.badges && <div className="pf-block"><div className="pf-bar"><h3>Badges</h3></div><Badges list={data.badges} /></div>}

        <div className="modal-foot">
          <small className="pf-date">Public data, updated {pretty(data.asOf)}</small>
          <a className="btn primary" href={p.url} target="_blank" rel="noreferrer">Open on {p.name} <ArrowUpRight size={16} /></a>
        </div>
      </section>
    </div>, document.body)
}

type Props = {
  onOpen: (name: string) => void; onToggle: (open: boolean) => void
  /** Card under the pointer, so its planet in the 3D scene can light up. */
  onPoint: (index: number | null) => void
  /** Filled with a function that opens a profile by index, for clicks on those planets. */
  openRef: React.MutableRefObject<((index: number) => void) | null>
}

export default function CodingProfiles({ onOpen, onToggle, onPoint, openRef }: Props) {
  const [live, setLive] = useState<Record<string, ProfileStats>>({})
  const [open, setOpen] = useState<CodingProfile | null>(null)
  const data = (id: string) => live[id] ?? SAVED[id]
  const show = (p: CodingProfile) => {
    setOpen(p); onToggle(true); onOpen(p.name)
    if (live[p.id]) return
    fetch(`/api/profiles?id=${p.id}`).then(r => r.ok ? r.json() : Promise.reject()).then((d: ProfileStats) => setLive(l => ({ ...l, [p.id]: d }))).catch(() => { /* keep the snapshot */ })
  }
  openRef.current = i => show(cp[i])
  return (
    <>
      <div className="pf-grid" data-stagger>
        {cp.map((p, i) => {
          const d = data(p.id)
          return (
            <button key={p.id} className={'card pf' + (p.id === 'github' ? ' wide' : '')} onClick={() => show(p)} onPointerEnter={() => onPoint(i)} onPointerLeave={() => onPoint(null)} aria-haspopup="dialog">
              <span className="pf-top"><Mark p={p} size={26} /><b>{p.name}</b><ChevronRight size={16} /></span>
              <span className="pf-value"><strong>{d.value}</strong><span>{d.label}</span></span>
              <span className="pf-visual">
                {p.id === 'github' ? <HeatMap mini days={d.days} unit={d.unit} range={lastYear()} />
                  : d.history ? <Spark history={d.history} />
                  : d.badges ? <Badges list={d.badges.slice(0, 2)} />
                  : d.split && <Bars parts={d.split.parts.slice(-2)} />}
              </span>
            </button>
          )
        })}
      </div>
      {open && <ProfileModal p={open} data={data(open.id)} onClose={() => { setOpen(null); onToggle(false) }} />}
    </>
  )
}
