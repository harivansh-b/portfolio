type VercelRequest = { method?: string; query?: Record<string, string | string[] | undefined> }
type VercelResponse = { status: (code: number) => VercelResponse; json: (body: unknown) => void; setHeader: (name: string, value: string) => void }

/* Public stats for one coding profile: GET /api/profiles?id=leetcode
   Everything here is public data, so no keys are needed. Responses are cached at Vercel's edge for six hours,
   which keeps the platforms from being called on every visit. `npm run stats` uses the same code to save the
   fallback snapshot in src/data/profile-stats.json. */

export type ProfileStats = {
  value: string; label: string
  stats: { label: string; value: string }[]
  /** Solved problems by difficulty, or repositories by language. */
  split?: { title: string; parts: { label: string; value: number }[] }
  /** Rating after each contest, as [YYYY-MM-DD, rating, contest]. */
  history?: [string, number, string][]
  badges?: { name: string; stars: number }[]
  /** Activity per day, YYYY-MM-DD to count. */
  days: Record<string, number>
  unit: string
  asOf: string
}

const USER = 'harivansh_b', GITHUB = 'harivansh-b', CODECHEF = 'harivansh_b_6'
const FIRST_YEAR = 2023

const n = (v: number) => Math.round(v).toLocaleString('en-US')
const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)
const years = () => Array.from({ length: new Date().getUTCFullYear() - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i)
const add = (days: Record<string, number>, key: string, count = 1) => { if (count > 0) days[key] = (days[key] ?? 0) + count }

async function get(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (portfolio stats)', ...init.headers } })
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`)
  return res
}
const json = async <T = any>(url: string, init?: RequestInit): Promise<T> => (await get(url, init)).json() as Promise<T>
const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })

type Source = () => Promise<Omit<ProfileStats, 'asOf'>>

const github: Source = async () => {
  const [calendar, user, repos] = await Promise.all([
    json(`https://github-contributions-api.jogruber.de/v4/${GITHUB}`),
    json(`https://api.github.com/users/${GITHUB}`),
    json<any[]>(`https://api.github.com/users/${GITHUB}/repos?per_page=100`),
  ])
  const today = new Date().toISOString().slice(0, 10), since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)
  const days: Record<string, number> = {}
  let lastYear = 0, total = 0
  for (const d of calendar.contributions) if (d.date <= today) { add(days, d.date, d.count); total += d.count; if (d.date > since) lastYear += d.count }
  const own = repos.filter(r => !r.fork), langs: Record<string, number> = {}
  for (const r of own) if (r.language) add(langs, r.language)
  return {
    value: n(lastYear), label: 'Contributions in the last year', unit: 'contributions', days,
    stats: [{ label: 'All-time contributions', value: n(total) }, { label: 'Public repositories', value: n(user.public_repos) }, { label: 'Stars earned', value: n(own.reduce((s, r) => s + r.stargazers_count, 0)) }, { label: 'Followers', value: n(user.followers) }],
    split: { title: 'Repositories by main language', parts: Object.entries(langs).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, value]) => ({ label, value })) },
  }
}

const leetcode: Source = async () => {
  const calendars = years().map(y => `y${y}: userCalendar(year: ${y}) { streak submissionCalendar }`).join(' ')
  const { data } = await json('https://leetcode.com/graphql', post({
    query: `query($u: String!) { matchedUser(username: $u) { submitStatsGlobal { acSubmissionNum { difficulty count } } ${calendars} }
      userContestRanking(username: $u) { rating globalRanking attendedContestsCount topPercentage badge { name } }
      userContestRankingHistory(username: $u) { attended rating contest { title startTime } } }`,
    variables: { u: USER },
  }, { referer: 'https://leetcode.com' }))
  const user = data.matchedUser, contest = data.userContestRanking, days: Record<string, number> = {}
  let streak = 0
  for (const y of years()) {
    const c = user[`y${y}`]; if (!c) continue
    streak = Math.max(streak, c.streak)
    for (const [t, count] of Object.entries(JSON.parse(c.submissionCalendar) as Record<string, number>)) days[day(Number(t))] = count
  }
  const solved = (d: string) => user.submitStatsGlobal.acSubmissionNum.find((x: any) => x.difficulty === d)?.count ?? 0
  return {
    value: String(Math.round(contest.rating)), label: `Contest rating · ${contest.badge?.name ?? 'Rated'}`, unit: 'submissions', days,
    stats: [{ label: 'Problems solved', value: n(solved('All')) }, { label: 'Contest standing', value: `Top ${contest.topPercentage}%` }, { label: 'Contests', value: n(contest.attendedContestsCount) }, { label: 'Longest streak', value: `${streak} days` }],
    split: { title: 'Solved by difficulty', parts: ['Easy', 'Medium', 'Hard'].map(label => ({ label, value: solved(label) })) },
    history: data.userContestRankingHistory.filter((h: any) => h.attended).map((h: any) => [day(h.contest.startTime), Math.round(h.rating), h.contest.title]),
  }
}

const codeforces: Source = async () => {
  /* Codeforces allows only a couple of calls per second, so these go one after another. */
  const api = async (path: string) => (await json(`https://codeforces.com/api/${path}`)).result
  const [user] = await api(`user.info?handles=${USER}`)
  const rounds = await api(`user.rating?handle=${USER}`)
  const subs: any[] = await api(`user.status?handle=${USER}&from=1&count=10000`)
  const days: Record<string, number> = {}, solved = new Map<string, number>()
  for (const s of subs) { add(days, day(s.creationTimeSeconds)); if (s.verdict === 'OK') solved.set(`${s.problem.contestId}${s.problem.index}`, s.problem.rating ?? 0) }
  const band = (lo: number, hi: number) => [...solved.values()].filter(r => r >= lo && r < hi).length
  return {
    value: String(user.rating), label: `Rating · ${user.rank.replace(/\b\w/g, (c: string) => c.toUpperCase())}`, unit: 'submissions', days,
    stats: [{ label: 'Problems solved', value: n(solved.size) }, { label: 'Highest rating', value: String(user.maxRating) }, { label: 'Rated rounds', value: n(rounds.length) }, { label: 'Best rank in a round', value: `#${n(Math.min(...rounds.map((r: any) => r.rank)))}` }],
    split: { title: 'Solved by problem rating', parts: [{ label: 'Under 1200', value: band(1, 1200) }, { label: '1200–1599', value: band(1200, 1600) }, { label: '1600+', value: band(1600, 9999) }] },
    history: rounds.map((r: any) => [day(r.ratingUpdateTimeSeconds), r.newRating, r.contestName]),
  }
}

const codechef: Source = async () => {
  const html = await (await get(`https://www.codechef.com/users/${CODECHEF}`)).text()
  const list = (pattern: RegExp) => { const m = html.match(pattern); return m ? JSON.parse(m[1]) as any[] : [] }
  const contests = list(/all_rating = (\[.*?\]);/), daily = list(/userDailySubmissionsStats = (\[.*?\]);/)
  if (!contests.length) throw new Error('CodeChef page format changed')
  const pad = (d: string) => d.split('-').map(p => p.padStart(2, '0')).join('-')
  const days: Record<string, number> = {}
  for (const d of daily) add(days, pad(d.date), Number(d.value))
  const ratings = contests.map(c => Number(c.rating)), rating = ratings[ratings.length - 1]
  const stars = [1400, 1600, 1800, 2000, 2200, 2500].filter(t => rating >= t).length + 1
  const solved = html.match(/Total Problems Solved: (\d+)/)?.[1]
  return {
    value: String(rating), label: `Rating · ${stars} star`, unit: 'submissions', days,
    stats: [...(solved ? [{ label: 'Problems solved', value: n(Number(solved)) }] : []), { label: 'Highest rating', value: String(Math.max(...ratings)) }, { label: 'Rated contests', value: n(contests.length) }, { label: 'Best contest rank', value: `#${n(Math.min(...contests.map(c => Number(c.rank)).filter(r => r > 0)))}` }],
    history: contests.map(c => [String(c.end_date).slice(0, 10), Number(c.rating), c.name]),
  }
}

const atcoder: Source = async () => {
  const contests = (await json<any[]>(`https://atcoder.jp/users/${USER}/history/json`)).filter(c => c.IsRated)
  /* Submissions come from the community AtCoder Problems service, 500 at a time. */
  const subs = new Map<number, any>()
  for (let from = 0, page = 0; page < 10; page++) {
    const batch = await json<any[]>(`https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions?user=${USER}&from_second=${from}`)
    batch.forEach(s => subs.set(s.id, s))
    if (batch.length < 500) break
    from = batch[batch.length - 1].epoch_second + 1
  }
  const days: Record<string, number> = {}, solved = new Set<string>()
  for (const s of subs.values()) { add(days, day(s.epoch_second)); if (s.result === 'AC') solved.add(s.problem_id) }
  const rating = contests[contests.length - 1].NewRating, tier = ['Gray', 'Brown', 'Green', 'Cyan', 'Blue', 'Yellow', 'Orange', 'Red'][Math.min(7, Math.floor(rating / 400))]
  return {
    value: String(rating), label: `Rating · ${tier}`, unit: 'submissions', days,
    stats: [{ label: 'Problems solved', value: n(solved.size) }, { label: 'Highest rating', value: String(Math.max(...contests.map(c => c.NewRating))) }, { label: 'Rated contests', value: n(contests.length) }, { label: 'Best performance', value: String(Math.max(...contests.map(c => c.Performance))) }],
    history: contests.map(c => [c.EndTime.slice(0, 10), c.NewRating, c.ContestNameEn || c.ContestName]),
  }
}

const geeksforgeeks: Source = async () => {
  const activity = 'https://practiceapi.geeksforgeeks.org/api/v1/user/problems/submissions/'
  const ask = (requestType: string, year = '') => json(activity, post({ handle: USER, requestType, year, month: '' }))
  const [info, solved, ...byYear] = await Promise.all([
    json(`https://authapi.geeksforgeeks.org/api-get/user-profile-info/?handle=${USER}`), ask(''), ...years().map(y => ask('getYearwiseUserSubmissions', String(y))),
  ])
  const days: Record<string, number> = {}
  for (const y of byYear) for (const [d, count] of Object.entries((y.result ?? {}) as Record<string, number>)) days[d] = count
  const u = info.data
  return {
    value: n(u.total_problems_solved), label: 'Problems solved', unit: 'submissions', days,
    stats: [{ label: 'Coding score', value: n(u.score) }, { label: 'Institute rank', value: `#${u.institute_rank}` }, { label: 'Longest daily streak', value: `${u.pod_solved_longest_streak} days` }],
    split: { title: 'Solved by difficulty', parts: ['School', 'Basic', 'Easy', 'Medium', 'Hard'].map(label => ({ label, value: Object.keys(solved.result?.[label] ?? {}).length })).filter(p => p.value) },
  }
}

const hackerrank: Source = async () => {
  const base = `https://www.hackerrank.com/rest/hackers/${USER}`
  const [histories, all] = await Promise.all([json<Record<string, number | string>>(`${base}/submission_histories`), json(`${base}/badges`)])
  const days: Record<string, number> = {}
  for (const [d, count] of Object.entries(histories)) add(days, d, Number(count))
  const badges = (all.models as any[]).filter(b => b.stars > 0).sort((a, b) => b.stars - a.stars || b.solved - a.solved)
  return {
    value: String(badges.filter(b => b.stars === 5).length), label: 'Gold (5★) badges', unit: 'submissions', days,
    stats: [{ label: 'Challenges solved', value: n(badges.reduce((s, b) => s + b.solved, 0)) }, { label: 'Badges earned', value: n(badges.length) }, { label: 'Stars earned', value: n(badges.reduce((s, b) => s + b.stars, 0)) }],
    badges: badges.map(b => ({ name: b.badge_name === 'Sql' ? 'SQL' : b.badge_name, stars: b.stars })),
  }
}

export const sources: Record<string, Source> = { github, leetcode, codeforces, codechef, atcoder, geeksforgeeks, hackerrank }

export async function loadProfile(id: string): Promise<ProfileStats> {
  return { ...await sources[id](), asOf: new Date().toISOString().slice(0, 10) }
}

export default async function handler(request: VercelRequest, res: VercelResponse) {
  if (request.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(request.query?.id ?? '')
  if (!Object.hasOwn(sources, id)) return res.status(404).json({ error: 'Unknown profile' })
  try {
    const data = await loadProfile(id)
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=604800')
    return res.status(200).json(data)
  } catch {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(502).json({ error: 'Profile temporarily unavailable.' })
  }
}
