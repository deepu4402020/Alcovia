// A small vocabulary keeps broad words like "session" from matching unrelated policies.
const topics = {
  F001: /^alcovia( programme)?$|^what is alcovia$|age group|eligibility|how old|programme overview|ages|age range/,
  F004: /duration|how long|minutes|length/,
  F005: /miss(ed|es|ing)?|no show/,
  F006: /contact|reach|message|talk|reply/,
  F007: /reports?|parent updates?|monthly progress/,
  F008: /download|install|app link/,
  F009: /workshops?/,
  F010: /(change|switch|replace|different|new|changing|switching) (my |the |a )?mentor|mentor change/,
  F011: /paus(e|ed|ing)|put on hold/,
  F012: /roadmaps?|milestones?|goals?/,
  F013: /track(ed|ing)?|progress/,
  F014: /payments?|pay|upi|instal+ments?|net banking|cards?/,
  F015: /siblings?|second child|family discount/,
  F016: /winter|holidays?|december break|year end break/,
  F017: /reschedul\w*|postpone|notice|move|session (timing )?change|change (my |a |the )?(mentor )?session/,
  F018: /refund\w*|money back/,
  F019: /privacy|data protection|student data|personal data|data protected|see my data|access my data|see student|view my data/,
  F020: /retention|renewal|coach discount/,
  F021: /escalat\w*|sla/,
  F022: /whatsapp|support hours|support timings/,
  F023: /certificat\w*|portfolio/,
  F024: /universit\w*|college|admissions?|applications?/
}
const normalize = text => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function search(faqs, role, query, today) {
  const current = new Map()
  for (const row of faqs) {
    if (row.audience !== 'all' && !(role === 'coach' && row.audience === 'internal')) continue
    if (row.updated_at > today) continue
    const key = normalize(row.question)
    if (!current.has(key) || current.get(key).updated_at < row.updated_at) current.set(key, row)
  }
  const q = normalize(query)
  const exact = current.get(q)
  const matches = exact ? [exact] : [...current.values()].filter(({faq_id}) => {
    const topic = topics[faq_id]
    if (!topic || !new RegExp('\\b(?:' + topic.source + ')\\b').test(q)) return false
    if (faq_id === 'F004') return /session|check in|mentor/.test(q) && !/change|reschedul|notice/.test(q)
    if (faq_id === 'F005') return /session|no show/.test(q)
    if (faq_id === 'F007') return /progress|parent/.test(q)
    if (faq_id === 'F008') return /app/.test(q)
    if (faq_id === 'F010') return !/mentor session/.test(q)
    if (faq_id === 'F006') return /coach/.test(q)
    if (faq_id === 'F013') return /progress/.test(q) && !/report/.test(q)
    if (faq_id === 'F014') return !/refund/.test(q)
    if (faq_id === 'F022') return !/download/.test(q)
    if (faq_id === 'F017') return /reschedul|session|notice period|postpone/.test(q)
    return true
  })
  return {results: matches.map(({faq_id, question, answer, updated_at}) =>
    ({faq_id, question, answer, updated_at}))}
}
