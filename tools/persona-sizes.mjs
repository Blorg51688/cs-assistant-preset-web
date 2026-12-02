import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
const s = fs.readFileSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)), 'utf8').split('\n')
let i = 0
while (i < s.length) {
  if (s[i].trim() === 'prefix: |') {
    let pid = '?'
    for (let b = i; b > Math.max(0, i - 45); b--) {
      const t = s[b].trim()
      if (t.startsWith('id: cs-') && !t.includes('preset')) { pid = t.split('id:')[1].trim(); break }
    }
    const base = s[i].length - s[i].trimStart().length
    let j = i + 1, buf = []
    while (j < s.length) {
      const ln = s[j]
      if (ln.trim() === '') { buf.push(ln); j++; continue }
      if (ln.length - ln.trimStart().length <= base) break
      buf.push(ln); j++
    }
    console.log(pid.padEnd(9), buf.map((l) => (l.startsWith(' '.repeat(16)) ? l.slice(16) : l)).join('\n').length)
    i = j
  } else i++
}
