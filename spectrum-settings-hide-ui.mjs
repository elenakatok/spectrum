/**
 * Spectrum — hide KC questions THROUGH THE SETTINGS PAGE (real browser), then prove a student is
 * served and scored on exactly the visible ones. Also exercises spectrum-repair-stub-kc.mjs against
 * an instance holding the Phase-A placeholder list.
 *
 * Needs the emulator stack + vite on :5173 (e.g. KEEP=1 node spectrum-privacy-walk.mjs, or
 * `firebase emulators:start --only auth,functions,firestore,database` + `npm run dev` in frontend/).
 *   node spectrum-settings-hide-ui.mjs
 */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const FE = 'http://localhost:5173'
const FN = 'http://localhost:5005/spectrum-mygames-live/us-central1'
const FS = 'http://localhost:8082/v1/projects/spectrum-mygames-live/databases/(default)/documents'
const H = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
let pass = 0, fail = 0
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? '✅' : '❌'} ${m}`) }

async function call(name, data) {
  const r = await fetch(`${FN}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) })
  const j = await r.json(); return r.ok ? j.result : { error: j.error }
}
const putParticipant = (gid, pid) => fetch(`${FS}/game_instances/${gid}/participants/${pid}`, { method: 'PATCH', headers: H,
  body: JSON.stringify({ fields: { role: { stringValue: 'trader' }, name: { stringValue: pid } } }) })
async function score(gid, pid) {
  const f = (await (await fetch(`${FS}/game_instances/${gid}/participants/${pid}`, { headers: H })).json()).fields ?? {}
  const s = f.knowledge_check_score; return s ? Number(s.doubleValue ?? s.integerValue) : null
}
const KEY = { kc_q1:'q1_sum',kc_q2:'q2_100',kc_q3:'q3_250',kc_q4:'q4_90',kc_q5:'q5_diff',kc_q6:'q6_reported',kc_q7:'q7_private',kc_q8:'q8_first_price',kc_q9:'q9_hard',kc_q10:'q10_five_eight',kc_q11:'q11_gap',kc_q12:'q12_joint',kc_q13:'q13_hybrid' }

// ── 1. Repair script vs a placeholder-damaged instance ──────────────────────────
const bad = `stub-${Date.now()}`
const stubQ = (field, order, type) => ({ mapValue: { fields: {
  field: { stringValue: field }, type: { stringValue: type }, prompt: { stringValue: '[PLACEHOLDER]' }, placeholder: { stringValue: '' },
  order: { integerValue: order }, hidden: { booleanValue: false }, deletable: { booleanValue: false },
  ...(type === 'mc' ? { options: { arrayValue: { values: [{ mapValue: { fields: { value: { stringValue: 'a' }, label: { stringValue: 'A' } } } }] } } } : {}),
} } })
await fetch(`${FS}/game_instances/${bad}/config/main`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: {
  market_duration_minutes: { integerValue: 10 },
  prep_text_questions: { arrayValue: { values: [stubQ('kc_stub_one', 1, 'mc'), stubQ('kc_stub_two', 2, 'mc'), stubQ('prep_trader_reflection', 3, 'text')] } },
} }) })
await putParticipant(bad, 's1')
const before = await call('getStudentPrepQuestions', { _test: { participant_id: 's1', game_instance_id: bad } })
ok(before.questions?.some(q => q.field === 'kc_stub_one'), 'damaged instance: student is served the placeholders (reproduces the risk)')
const env = { ...process.env, FIRESTORE_EMULATOR_HOST: 'localhost:8082' }
const dry = execFileSync('node', [path.join(ROOT, 'spectrum-repair-stub-kc.mjs')], { env, encoding: 'utf8' })
ok(dry.includes(bad) && dry.includes('Dry run only'), 'repair dry run lists the damaged instance and changes nothing')
const still = await call('getStudentPrepQuestions', { _test: { participant_id: 's1', game_instance_id: bad } })
ok(still.questions?.some(q => q.field === 'kc_stub_one'), 'dry run left the instance untouched')
execFileSync('node', [path.join(ROOT, 'spectrum-repair-stub-kc.mjs'), '--apply'], { env, encoding: 'utf8' })
const after = await call('getStudentPrepQuestions', { _test: { participant_id: 's1', game_instance_id: bad } })
ok(after.questions?.filter(q => q.field.startsWith('kc_q')).length === 13, 'after --apply the student is served the real 13')
const cfg = (await (await fetch(`${FS}/game_instances/${bad}/config/main`, { headers: H })).json()).fields ?? {}
ok(cfg.market_duration_minutes?.integerValue === '10', 'repair left the other settings (market duration) alone')

// ── 2. Hide two questions through the real Settings page ───────────────────────
const gid = `ui-${Date.now()}`
const b = await chromium.launch()
const page = await b.newPage({ viewport: { width: 1280, height: 1000 } })
await page.goto(`${FE}/settings?_dev_game_instance_id=${gid}&_session=tab`)
await page.getByRole('button', { name: /Prep Questions/ }).click()
await page.locator('text=kc_q13').waitFor({ timeout: 30000 })
const rows = await page.locator('span', { hasText: /^kc_/ }).allInnerTexts()
ok(rows.length === 14 && !rows.some(r => r.includes('stub')), `Settings lists 14 KC rows, no placeholders (${rows.length})`)
for (const f of ['kc_q11', 'kc_q12']) {
  const row = page.locator('div', { has: page.locator(`span:text-is("${f}")`) }).last()
  await row.locator('button[title="Hide from students"]').click()
}
await page.locator('button', { hasText: /^Save$/ }).last().click()
await page.waitForTimeout(2500)
await page.reload()
await page.getByRole('button', { name: /Prep Questions/ }).click()
await page.locator('text=kc_q13').waitFor()
const shown = await page.locator('button[title="Show to students"]').count()
ok(shown === 2, `after Save + reload, exactly 2 rows are hidden (${shown})`)
await b.close()

await putParticipant(gid, 's1')
const st = { _test: { participant_id: 's1', game_instance_id: gid } }
const served = (await call('getStudentPrepQuestions', st)).questions.filter(q => q.field.startsWith('kc_q'))
ok(served.length === 11 && !served.some(q => ['kc_q11', 'kc_q12'].includes(q.field)), `student is served 11, without the two hidden (${served.length})`)
await call('submitKnowledgeCheck', { ...st, answer: 'trader' })
for (const q of served) await call('submitStaticKnowledgeCheckQuestion', { ...st, field: q.field, answer: q.field === 'kc_q4' ? 'nope' : KEY[q.field] })
const s = await score(gid, 's1')
ok(s != null && Math.abs(s - 10 / 11) < 1e-9, `KC score recorded over the 11 visible questions = ${s} (expected ${10 / 11})`)

console.log(`\nRESULT ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
