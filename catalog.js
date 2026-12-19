export function fail(code, message) {
  throw new ToolError(code, message)
}

export class ToolError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const field = (description, options = {}) => ({
  type: 'string', minLength: 1, pattern: '\\S', description, ...options
})
const student_id = field('Exact ID from list_students. Ask which student if multiple match.')
const day = field('Inclusive calendar date in IST, YYYY-MM-DD.', {format: 'date'})
const tools = new Map()

function define(name, description, properties, optional = []) {
  const required = Object.keys(properties).filter(key => !optional.includes(key))
  tools.set(name, {
    name, description,
    parameters: {type: 'object', properties, required, additionalProperties: false}
  })
}

define('list_students', 'Find students accessible to this caller. Ask the user to choose between matches. Never infer an ID from a name or retry with a different identity.',
  {name: field('Partial or full name, case insensitive.')}, ['name'])
define('get_roadmap', 'Read dated goals and milestones. For not_found report no roadmap. For needs_clarification ask the coach to verify conflicting records before claiming completion.',
  {student_id})
define('list_sessions', 'Find the next scheduled session with upcoming. Past includes elapsed starts even if status is stale. Omit status for all including cancellations. Null summary means no family notes.',
  {student_id, status: field('Time filter.', {enum: ['upcoming', 'past']})}, ['status'])
define('get_progress', 'Read dated observations in order, optionally within a range. An empty list means no entries recorded. Do not infer lack of progress.',
  {student_id, from: day, to: day}, ['from', 'to'])
define('search_faqs', 'Look up current policy for this audience. Use a specific topic. No results means no supported answer. Offer coach follow-up instead of guessing.',
  {query: field('One programme question, e.g. refund policy.')})
define('reschedule_session', 'Move one upcoming session only after the user confirms the exact session and new time. Check notice, quota, break and conflicts. For invalid_request ask for a valid alternative. Stop on forbidden.',
  {session_id: field('Exact session ID from list_sessions.'),
   new_datetime: field('RFC 3339 with Z or numeric offset, e.g. 2026-12-28T17:30:00+05:30.', {format: 'date-time'})})
define('escalate_to_coach', 'Create a task for the assigned coach when human help is requested. Confirm intent first. No message is sent. Do not retry a successful call.',
  {student_id, reason: field('Short topic such as mentor_change.'), summary: field('Relevant facts and requested follow-up only.')})
define('log_feedback', 'Record feedback or a complaint once at the user’s request. For a follow-up task use escalate_to_coach separately. Never promise a reply.',
  {student_id, text: field('Feedback in the caller’s own words.')})

export const catalog = [...tools.values()]

export function validate(name, args) {
  if (!tools.has(name)) fail('not_found', 'Unknown tool.')
  const {properties, required} = tools.get(name).parameters
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('invalid_request', 'Supply an args object.')
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key) || typeof value !== 'string' || !value.trim() ||
        (properties[key].enum && !properties[key].enum.includes(value))) {
      fail('invalid_request', 'Check argument names, types and allowed values in GET /tools.')
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key)) {
      const target = ['session_id', 'student_id'].includes(key)
      fail(target ? 'needs_clarification' : 'invalid_request', 'Please specify ' + key + '.')
    }
  }
}
