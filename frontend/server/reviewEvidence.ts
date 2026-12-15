import type { KnowledgeReferenceLike } from '../src/utils/referenceSources'
import type { Group } from './reviewSpecialists'

// Bound the specialist input in characters. Model tokenization depends on the provider.
const passageChars = 4400
const maxPassages = 32
export const previousChars = 800

const processTerms = {
  刻蚀: /刻蚀|蚀刻|etch|エッチング|\bICP\b|\bE\.?R\.?\s*[:=]|trench|沟槽/i,
  成膜: /成膜|溅射|沉积|蒸镀|sputter|deposi|\b(?:ALD|PVD|CVD)\b|スパッタ/i,
}
const reading = /\d\s*(?:[nμµu]m\s*\/\s*(?:s|min)|%|°)|历史实测|measured/i
const goal = /客户要求|目标值|specification|客先の要求/i

// Focus long hits on the native passage mentioning both material and process.
// Ties keep the backend's ordering. Never combine text from different chunks.
export function prioritize(refs: KnowledgeReferenceLike[], group: Group) {
  const term = processTerms[group.process]
  const material = group.material.normalize('NFKC').toLowerCase()
  const ranked = refs.map((ref, index) => {
    const text = ref.content!
    let score = -1
    let offset = 0
    for (const line of text.matchAll(/[^\n]+/g)) {
      if (!line[0].normalize('NFKC').toLowerCase().includes(material)) continue
      const nearby = text.slice(Math.max(0, line.index! - 120), line.index! + line[0].length + 180)
      const weight = (term.test(line[0]) ? 6 : term.test(nearby) ? 4 : 0) +
        (reading.test(nearby) ? 3 : 0) + (group.metrics.some(m => nearby.includes(m.name)) ? 2 : 0) -
        (goal.test(nearby) && !nearby.includes('历史实测') ? 2 : 0)
      if (weight > score) { score = weight; offset = line.index! }
    }
    const start = Math.max(0, Math.min(offset - previousChars, text.length - passageChars))
    return { ref: { ...ref, content: text.slice(start, start + passageChars) }, score, index }
  })
  const seen = new Set<string>()
  return ranked.sort((a,b) => b.score - a.score || a.index - b.index).flatMap(({ ref, score }) => {
    const key = ref.content.replace(/\s+/g, ' ')
    if (seen.has(key)) return []
    seen.add(key)
    return [{ ref, score }]
  }).filter(({score}, i) => score > 0 || i < 5).slice(0, maxPassages).map(r => r.ref)
}
