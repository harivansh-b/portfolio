/* npm run stats: saves the current stats of every coding profile to src/data/profile-stats.json.
   The site shows this snapshot first and then refreshes from /api/profiles. Needs Node 22.18+ (it imports the TypeScript API file directly).
   A platform that fails keeps its previous snapshot. */
import { readFile, writeFile } from 'node:fs/promises'
import { sources, loadProfile } from '../api/profiles.ts'

const file = new URL('../src/data/profile-stats.json', import.meta.url)
const out = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'))
await Promise.all(Object.keys(sources).map(async id => {
  try {
    out[id] = await loadProfile(id)
    console.log('ok  ', id, out[id].value, '|', out[id].stats.map(s => `${s.label}: ${s.value}`).join(', '), `| ${Object.keys(out[id].days).length} active days`)
  } catch (e) { console.log('FAIL', id, e.message, out[id] ? '(kept the previous snapshot)' : '') }
}))
await writeFile(file, JSON.stringify(out) + '\n')
