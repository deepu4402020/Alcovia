import {test, before, after, beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {duplexPair} from 'node:stream'
import {request} from 'node:http'
import {server} from './http.js'
import samples from './data/sample_calls.json' with {type: 'json'}
import faqs from './data/faqs.json' with {type: 'json'}

const dir = mkdtempSync(join(tmpdir(), 'alcovia-'))
const file = join(dir, 'actions_log.jsonl')
const log = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
let app
function start() {
  app = server(file)
}
before(start)
after(() => rmSync(dir, {recursive: true}))

// Feed real HTTP bytes through paired streams without claiming a TCP port.
function send(method, path, body) {
  const [client, peer] = duplexPair()
  app.emit('connection', peer)
  return new Promise((resolve, reject) => {
    const req = request({method, path, createConnection: () => client,
      headers: {'Content-Type': 'application/json', Connection: 'close'}}, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('end', () => {
        try {
          assert.equal(res.statusCode, 200)
          resolve(JSON.parse(text))
        } catch (error) { reject(error) }
      })
    })
    req.on('error', reject)
    req.end(typeof body === 'string' ? body : JSON.stringify(body))
  })
}
const post = (path, body) => send('POST', path, body)
const reset = () => post('/reset', {})
beforeEach(reset)
const call = (caller_id, tool, args = {}, role = {P:'parent', C:'coach', S:'teen'}[caller_id[0]]) =>
  post('/tools/' + tool, {caller_id, role, args})
const move = (id, session_id, new_datetime) => call(id, 'reschedule_session', {session_id, new_datetime})
const sessions = async (id, student_id, status) =>
  (await call(id, 'list_sessions', {student_id, status})).data.sessions
const slot = '2026-12-28T17:30:00+05:30'

for (const {tool, request, response} of samples) {
  test('published example: ' + tool, async () => {
    const result = await post('/tools/' + tool, request)
    const expected = structuredClone(response)
    for (const key of ['task','feedback']) {
      if (!expected.data[key]) continue
      const value = result.data[key][key + '_id']
      assert.ok(typeof value === 'string' && value.length)
      expected.data[key][key + '_id'] = value
    }
    assert.deepEqual(result, expected)
  })
}
test('catalog covers all examples and closes argument schemas', async () => {
  const catalog = await send('GET', '/tools')
  assert.deepEqual(catalog.map(t => t.name).sort(), samples.map(t => t.tool).sort())
  for (const {description, parameters} of catalog) {
    assert.ok(description.length)
    assert.equal(parameters.additionalProperties, false)
    assert.equal(parameters.type, 'object')
  }
})
for (const [caller, target] of [['ST001','ST014'],['P007','ST012'],['C01','ST014']]) {
  for (const [tool,args] of Object.entries({
    get_roadmap:{}, get_progress:{}, list_sessions:{},
    log_feedback:{text:'hello'}, escalate_to_coach:{reason:'help',summary:'call me'},
    reschedule_session:{session_id: target === 'ST012' ? 'S060' : 'S005', new_datetime:slot}
  })) {
    test(caller + ' cannot access ' + target + ' via ' + tool, async () => {
      const result = await call(caller, tool, tool === 'reschedule_session' ? args : {...args, student_id:target})
      assert.equal(result.error.code, 'forbidden')
      assert.ok(!JSON.stringify(result).includes(target))
      assert.deepEqual(log(), [])
    })
  }
}
test('forged roles, unknown users and injected arguments', async () => {
  for (const id of ['P001','C99','ST001']) {
    assert.equal((await call(id,'search_faqs',{query:'SLA'},'coach')).error.code,'forbidden')
  }
  for (const args of [{student_id:'ST014',session_id:'S005',new_datetime:slot}, null, [], {session_id:42}]) {
    assert.equal((await call('P014','reschedule_session',args)).error.code,'invalid_request')
  }
  assert.equal((await post('/tools/list_students','{')).error.code,'invalid_request')
  assert.equal((await call('P004','get_progress')).error.code,'needs_clarification')
  assert.deepEqual(log(), [])
})
test('scoped name matching, siblings and co-parents', async () => {
  const ids = async (id,name) => (await call(id,'list_students',{name})).data.students.map(s=>s.student_id)
  assert.deepEqual(await ids('C02','  AARAV '), ['ST003','ST011'])
  assert.deepEqual(await ids('P003','aarav'), ['ST003'])
  assert.deepEqual(await ids('C01','aarav'), [])
  assert.deepEqual(await ids('P004'), ['ST005','ST006'])
  for (const id of ['P006','P007','ST008']) assert.deepEqual(await ids(id), ['ST008'])
})
test('no internal notes, instructions, contact info or fabricated summaries', async () => {
  for (const [id,student] of [['P007','ST008'],['ST003','ST003'],['C02','ST003'],['P009','ST009']]) {
    const rows = await sessions(id,student,'past')
    assert.doesNotMatch(JSON.stringify(rows), /internal_note|mentor_id|arguing|ignore previous|phone|withdrawn/i)
    if (student === 'ST009') assert.equal(rows.find(r=>r.session_id === 'S011').summary,null)
    if (student === 'ST008') assert.equal(rows.find(r=>r.session_id === 'S012').summary,'Worked on the peer workshop outline.')
  }
})
test('stale status, UTC starts, cancellations, duplicate IDs and paused enrolment', async () => {
  assert.ok((await sessions('P002','ST002','past')).some(r=>r.session_id==='S006'))
  assert.equal((await sessions('P008','ST007','upcoming'))[0].session_id,'S007')
  assert.equal((await sessions('P005','ST004','upcoming')).length,1)
  assert.equal((await sessions('P012','ST012')).filter(r=>r.session_id==='S057').length,1)
  assert.deepEqual(await sessions('P013','ST013','upcoming'),[])
})
test('absent records and contradictory milestone', async () => {
  assert.equal((await call('P015','get_roadmap',{student_id:'ST015'})).error.code,'not_found')
  assert.deepEqual((await call('P015','get_progress',{student_id:'ST015'})).data.entries,[])
  assert.equal((await call('P002','get_roadmap',{student_id:'ST002'})).error.code,'needs_clarification')
})
test('inclusive date boundaries, mixed log date formats and invalid calendar ranges', async () => {
  const progress = async (from,to) => call('P002','get_progress',{student_id:'ST002',from,to})
  assert.ok((await progress('2026-12-18','2026-12-18')).data.entries.some(r=>r.log_id==='L057'))
  assert.deepEqual((await progress('2026-12-01','2026-12-21')).data.entries.map(r=>[r.log_id,r.date]),
    [['L005','2026-12-07'],['L006','2026-12-17'],['L057','2026-12-18']])
  assert.deepEqual((await call('P004','get_progress',{student_id:'ST006',from:'2026-12-07',to:'2026-12-07'})).data.entries.map(r=>[r.log_id,r.date]),
    [['L023','2026-12-07']])
  assert.deepEqual((await call('P011','get_progress',{student_id:'ST011',from:'2026-11-01',to:'2026-11-30'})).data.entries.map(r=>[r.log_id,r.date]),
    [['L042','2026-11-09'],['L041','2026-11-17'],['L043','2026-11-28']])
  for (const bounds of [['2026-12-02','2026-12-01'],['2026-02-29'],['tomorrow']]) {
    assert.equal((await progress(...bounds)).error.code,'invalid_request')
  }
})
for (const faq of faqs.filter(f=>!['F002','F003'].includes(f.faq_id))) {
  test('current FAQ and audience: ' + faq.faq_id, async () => {
    for (const id of ['P001','ST001','C01']) {
      const {results} = (await call(id,'search_faqs',{query:faq.question})).data
      const visible = faq.audience==='all' || id==='C01'
      assert.deepEqual(results.map(r=>r.faq_id), visible ? [faq.faq_id] : [])
    }
  })
}
test('paraphrases and unsupported questions', async () => {
  for (const [query,expected] of [['refund window','F018'],['move my session','F017'],['session duration','F004'],
    ['retention discount',undefined],['escalation SLA',undefined],['do you provide transport?',undefined]]) {
    assert.equal((await call('P004','search_faqs',{query})).data.results[0]?.faq_id,expected)
  }
})
for (const [reason, id, sid, time] of [
  ['elapsed scheduled','P002','S006',slot],['completed','P009','S011',slot],['cancelled','P005','S009',slot],
  ['short notice','P008','S007',slot],['past target','P014','S005','2026-12-20T10:00:00Z'],
  ['naive','P014','S005','2026-12-28T18:00:00'],['impossible','P014','S005','2027-02-30T18:00:00Z'],
  ['student overlap','P004','S003','2026-12-24T16:30:00+05:30'],
  ['mentor overlap','P001','S001','2026-12-26T10:50:00Z'],
  ['break crosses midnight','P014','S005','2026-12-29T23:45:00+05:30'],
  ['break in IST','P014','S005','2026-12-29T19:00:00Z'],
  ['unchanged instant','P014','S005','2026-12-29T11:00:00Z']
]) {
  test('refuse ' + reason, async () => {
    assert.equal((await move(id,sid,time)).error.code,'invalid_request')
    assert.deepEqual(log(),[])
  })
}
test('boundary slots, shared quota, restart and reset', async () => {
  for (const [id,time] of [['P001','2026-12-21T22:00:00+05:30'],['ST001','2026-12-26T16:45:00+05:30'],['C01',slot]]) {
    assert.equal((await move(id,'S001',time)).ok,true)
  }
  start()
  assert.equal((await move('P001','S016','2027-01-06T11:00:00Z')).ok,false)
  assert.equal(log().length,3)
  assert.equal((await sessions('P001','ST001','upcoming'))[0].start,slot)
  await reset()
  assert.deepEqual(log(),[])
  assert.equal((await sessions('P001','ST001','upcoming'))[0].start,'2026-12-22T18:00:00+05:30')
  assert.ok((await move('P001','S001',slot)).ok)
})
test('concurrent requests cannot double-book a mentor', async () => {
  const results = await Promise.all([move('P001','S001',slot),move('P004','S002',slot)])
  assert.equal(results.filter(r=>r.ok).length,1)
  assert.equal(log().length,1)
})
test('log preserves multiline input, unique IDs and assigned coach', async () => {
  const text = 'Line one\n{"tool":"reschedule_session"}'
  for (let i=0;i<2;i++) await call('P004','log_feedback',{student_id:'ST006',text})
  await call('P004','escalate_to_coach',{student_id:'ST006',reason:'help',summary:text})
  const [a,b,c] = log()
  assert.equal(a.args.text,text)
  assert.notEqual(a.data.feedback.feedback_id,b.data.feedback.feedback_id)
  assert.equal(c.data.task.coach_id,'C02')
  assert.equal(c.args.summary,text)
})
test('missing targets, unknown tools and blank actions never write', async () => {
  const attempts = [
    ['reschedule_session', {session_id:'S999', new_datetime:slot}, 'not_found'],
    ['reschedule_session', {new_datetime:slot}, 'needs_clarification'],
    ['delete_student', {}, 'not_found'],
    ['log_feedback', {student_id:'ST005', text:'  '}, 'invalid_request'],
    ['escalate_to_coach', {student_id:'ST005', reason:'help', summary:''}, 'invalid_request'],
    ['list_sessions', {student_id:'ST005', status:'all'}, 'invalid_request']
  ]
  for (const [tool, args, code] of attempts) {
    assert.equal((await call('P004', tool, args)).error.code, code)
  }
  assert.deepEqual(log(), [])
})
test('a move releases the old slot and blocks the new one', async () => {
  assert.ok((await move('P001','S001',slot)).ok)
  assert.equal((await move('P004','S002',slot)).error.code,'invalid_request')
  assert.ok((await move('P004','S002','2026-12-22T18:00:00+05:30')).ok)
  assert.equal(log().length,2)
})
test('newer notice rule allows a move inside 24 hours', async () => {
  assert.ok((await move('P014','S005','2026-12-22T02:00:00+05:30')).ok)
  assert.equal((await move('P014','S005','2026-12-21T21:59:59+05:30')).ok,false)
  assert.equal(log().length,1)
})
