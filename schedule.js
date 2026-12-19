import {fail} from './catalog.js'

export function checkDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) {
    fail('invalid_request', 'Use a real YYYY-MM-DD date.')
  }
  return value
}

function instant(value) {
  if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/.test(value)) {
    fail('invalid_request', 'Include time, seconds and a UTC offset or Z.')
  }
  checkDate(value.slice(0, 10))
  return Date.parse(value)
}

const minute = 60000
const localDay = time => new Date(time + 330 * minute).toISOString().slice(0, 10)
const end = (start, session) => start + session.duration_min * minute

export function publicSession(row) {
  const {session_id, student_id, type, mentor_name, start, duration_min, status} = row
  return {session_id, student_id, type, mentor_name, start, duration_min, status,
    summary: row.summary_for_family || null}
}

export function listSessions(rows, student, status, now) {
  return {sessions: rows.filter(row => {
    if (row.student_id !== student) return false
    if (!status) return true
    if (row.status === 'cancelled') return false
    return status === 'past' ? Date.parse(row.start) < now :
      row.status === 'scheduled' && Date.parse(row.start) >= now
  }).sort((a,b) => Date.parse(a.start) - Date.parse(b.start)).map(publicSession)}
}

export function move(rows, session, student, value, now, moves) {
  const old = Date.parse(session.start)
  const start = instant(value)
  const invalid = message => fail('invalid_request', message)
  if (student.status !== 'active') invalid('Scheduling requires active enrolment.')
  if (session.status !== 'scheduled' || old <= now) invalid('Only future scheduled sessions can move.')
  if (start === old) invalid('Choose a different time.')
  // F017 replaces F002. Count requests per student across all callers.
  if (Math.min(old, start) - now < 12 * 60 * minute) invalid('Allow at least 12 hours of notice.')
  if (moves >= 3) invalid('Monthly reschedule limit reached.')
  const finish = end(start, session)
  for (const time of [start, finish - 1]) {
    const day = localDay(time).slice(5)
    if (day >= '12-30' || day <= '01-03') invalid('Winter break runs from Dec 30 through Jan 3 IST.')
  }
  for (const other of rows) {
    if (other === session || other.status !== 'scheduled') continue
    if (other.student_id !== session.student_id && other.mentor_id !== session.mentor_id) continue
    const otherStart = Date.parse(other.start)
    if (start < end(otherStart, other) && otherStart < finish) invalid('That time is unavailable.')
  }
  return {session: publicSession({...session, start: value})}
}
