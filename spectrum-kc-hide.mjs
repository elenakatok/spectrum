/**
 * Spectrum KC hide toggle — emulator harness (needs the stack up, e.g. KEEP=1 node spectrum-privacy-walk.mjs).
 * The instructor hides KC questions in Settings; the student is served only the visible ones and is
 * scored on exactly those (kcVisible.ts). Before the fix, any hidden question left knowledge_check_score null.
 *   node spectrum-kc-hide.mjs
 */
const FN = 'http://localhost:5005/spectrum-mygames-live/us-central1'
const FS = 'http://localhost:8082/v1/projects/spectrum-mygames-live/databases/(default)/documents'
let pass = 0, fail = 0
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? '✅' : '❌'} ${m}`) }
async function call(name, data) {
  const r = await fetch(`${FN}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) })
  const j = await r.json(); return r.ok ? j.result : { error: j.error }
}
async function putParticipant(gid, pid) {
  await fetch(`${FS}/game_instances/${gid}/participants/${pid}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { role: { stringValue: 'trader' }, name: { stringValue: pid } } }) })
}
async function getP(gid, pid) {
  const r = await fetch(`${FS}/game_instances/${gid}/participants/${pid}`, { headers: { Authorization: 'Bearer owner' } })
  const f = (await r.json()).fields ?? {}
  return { score: f.knowledge_check_score ? Number(f.knowledge_check_score.doubleValue ?? f.knowledge_check_score.integerValue) : null }
}
const KEY = { kc_q1:'q1_sum',kc_q2:'q2_100',kc_q3:'q3_250',kc_q4:'q4_90',kc_q5:'q5_diff',kc_q6:'q6_reported',kc_q7:'q7_private',kc_q8:'q8_first_price',kc_q9:'q9_hard',kc_q10:'q10_five_eight',kc_q11:'q11_gap',kc_q12:'q12_joint',kc_q13:'q13_hybrid' }
async function scenario(label, hide, answersWrong = []) {
  const gid = `kchide-${label}-${Date.now()}`
  const dev = { _dev: { game_instance_id: gid } }
  const cfg = await call('getGameConfig', dev)
  const qs = cfg.prep_text_questions.map(q => hide.includes(q.field) ? { ...q, hidden: true } : q)
  const upd = await call('updateGameConfig', { ...dev, prep_text_questions: qs })
  ok(!upd.error, `[${label}] instructor hides ${hide.length} question(s)`)
  const pid = 's1'; await putParticipant(gid, pid)
  const st = { _test: { participant_id: pid, game_instance_id: gid } }
  const served = await call('getStudentPrepQuestions', st)
  const statics = served.questions.filter(q => q.field.startsWith('kc_q'))
  ok(statics.length === 13 - hide.length, `[${label}] student is served ${statics.length} graded questions (expected ${13 - hide.length})`)
  const g = await call('submitKnowledgeCheck', { ...st, answer: 'trader' })
  ok(g.correct, `[${label}] gate passes`)
  for (const q of statics) {
    const ans = answersWrong.includes(q.field) ? 'nope' : KEY[q.field]
    const r = await call('submitStaticKnowledgeCheckQuestion', { ...st, field: q.field, answer: ans })
    if (r.error) ok(false, `[${label}] ${q.field} rejected: ${JSON.stringify(r.error)}`)
  }
  const n = 13 - hide.length, expected = n === 0 ? 1 : (n - answersWrong.length) / n
  const p = await getP(gid, pid)
  ok(p.score != null && Math.abs(p.score - expected) < 1e-9, `[${label}] knowledge_check_score written = ${p.score} (expected ${expected})`)
  if (hide.length && hide.length < 13) {
    const r = await call('submitStaticKnowledgeCheckQuestion', { ...st, field: hide[0], answer: KEY[hide[0]] })
    ok(!!r.error, `[${label}] answering a HIDDEN question is refused`)
  }
}
await scenario('none', [])
await scenario('two', ['kc_q11', 'kc_q12'], ['kc_q4'])
await scenario('part3', ['kc_q10','kc_q11','kc_q12','kc_q13'], ['kc_q1','kc_q9'])
await scenario('all', Object.keys(KEY))
console.log(`\nRESULT ${pass} passed, ${fail} failed`)
