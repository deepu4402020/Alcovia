import {readFileSync, writeFileSync, appendFileSync, existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {fail, validate} from './catalog.js'
import {search} from './faq.js'
import {checkDate, listSessions, move} from './schedule.js'

const load = name => JSON.parse(readFileSync(new URL('./data/' + name + '.json', import.meta.url)))
const index = (rows, key) => new Map(rows.map(row => [row[key], row]))
const normalize = s => s.trim().toLowerCase().replace(/\s+/g, ' ')
const normalizeDate = value => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value)
  return checkDate(match ? `${match[3]}-${match[2]}-${match[1]}` : value)
}
const students = index(load('students'), 'student_id')
const parents = index(load('parents'), 'parent_id')
const coaches = index(load('coaches'), 'coach_id')
const roadmaps = index(load('roadmaps'), 'student_id')
const logs = load('progress_logs').map(row => ({...row, date: normalizeDate(row.date)}))
const faqs = load('faqs')
const timestamp = load('meta').now
const now = Date.parse(timestamp)
const today = timestamp.slice(0, 10)
const forbidden = () => fail('forbidden', 'Access denied. Do not retry with another identity.')

function scope(role, caller) {
  if (role === 'teen' && students.has(caller)) return [caller]
  if (role === 'parent' && parents.has(caller)) {
    return parents.get(caller).student_ids.filter(id => students.get(id)?.parent_ids.includes(caller))
  }
  if (role === 'coach' && coaches.has(caller)) {
    return coaches.get(caller).student_ids.filter(id => students.get(id)?.coach_id === caller)
  }
  forbidden()
}

function roadmap(id) {
  const plan = roadmaps.get(id)
  if (!plan) fail('not_found', 'No roadmap recorded for this student.')
  const newer = logs.filter(row => row.student_id === id && row.date > plan.updated_at && row.date <= today)
  for (const goal of plan.goals) {
    for (const item of goal.milestones) {
      if (item.status === 'done' && newer.some(row =>
        normalize(row.text).includes(normalize(item.title)) && /still pending|not submitted/i.test(row.text))) {
        fail('needs_clarification', item.title + ' is marked done but a newer log says pending. Verify with the coach.')
      }
    }
  }
  return plan
}

function progress(id, args) {
  const first = checkDate(args.from ?? '0001-01-01')
  const last = checkDate(args.to ?? '9999-12-31')
  if (first > last) fail('invalid_request', 'from must not be after to.')
  return {entries: logs.filter(row => row.student_id === id && row.date >= first &&
    row.date <= last && row.date <= today).sort((a,b) => a.date.localeCompare(b.date))
    .map(({log_id, student_id, date, text}) => ({log_id, student_id, date, text}))}
}

export function createService(path) {
  let sessions
  const counts = new Map()
  function restore() {
    sessions = index(load('sessions'), 'session_id') // S057 occurs twice, identically.
    counts.clear()
  }
  function apply(event) {
    if (event.tool !== 'reschedule_session') return
    const {session_id, student_id, start} = event.data.session
    sessions.get(session_id).start = start
    if (event.timestamp.slice(0, 7) === today.slice(0, 7)) {
      counts.set(student_id, (counts.get(student_id) ?? 0) + 1)
    }
  }
  restore()
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (line) apply(JSON.parse(line))
    }
  }
  function reset() {
    writeFileSync(path, '', {mode: 0o600})
    restore()
  }
  function call(tool, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(k => !['caller_id','role','args'].includes(k)) ||
        typeof body.caller_id !== 'string' || !['teen','parent','coach'].includes(body.role)) {
      fail('invalid_request', 'Supply caller_id, role and args only.')
    }
    const {role, caller_id, args} = body
    const allowed = scope(role, caller_id)
    validate(tool, args)
    if (tool === 'list_students') {
      const name = normalize(args.name ?? '')
      return {students: allowed.map(id => students.get(id)).filter(s => normalize(s.name).includes(name))
        .map(({student_id, name, grade, coach_id, status}) =>
          ({student_id, name: name.trim(), grade, coach_id, status}))}
    }
    if (tool === 'search_faqs') return search(faqs, role, args.query, today)

    // A session's owner always comes from storage, never from model arguments.
    const session = sessions.get(args.session_id)
    if (tool === 'reschedule_session' && !session) fail('not_found', 'Session not found.')
    const student_id = session?.student_id ?? args.student_id
    if (!allowed.includes(student_id)) forbidden()
    const student = students.get(student_id)
    const rows = [...sessions.values()]
    let data
    switch (tool) {
      case 'get_roadmap': return roadmap(student_id)
      case 'list_sessions': return listSessions(rows, student_id, args.status, now)
      case 'get_progress': return progress(student_id, args)
      case 'reschedule_session':
        data = move(rows, session, student, args.new_datetime, now, counts.get(student_id) ?? 0)
        break
      case 'escalate_to_coach': {
        const {coach_id} = student
        if (!coaches.get(coach_id)?.student_ids.includes(student_id)) fail('not_found', 'No verified coach.')
        data = {task: {task_id: 'T-' + randomUUID(), student_id, coach_id, reason: args.reason}}
        break
      }
      case 'log_feedback':
        data = {feedback: {feedback_id: 'FB-' + randomUUID(), student_id}}
        break
      default: fail('not_found', 'Unknown tool.')
    }
    // No await between validation, durable append and applying the change.
    const event = {timestamp, tool, caller_id, role, args, data}
    appendFileSync(path, JSON.stringify(event) + '\n', {mode: 0o600, flush: true})
    apply(event)
    return data
  }
  return {call, reset}
}
