/* eslint-disable */
'use strict'

// SPECTRUM — "entered the code = matched" (Elena, 2026-10-05).
//
// groupParticipants is Spectrum's OWN grouping (it replaces the shared matcher), and it
// carried its own copy of the old rule: a trader had to be connected at the instant of the
// click. A confirmed student whose phone was mid-reload was left out of EVERY team. Found
// live in Grays 2.0, which shared that rule.
//
// Self-seeding (Admin SDK). Run from games/spectrum, after `npm run build` in functions/:
//   firebase emulators:exec --only functions,firestore,database --project spectrum-mygames-live \
//     "node functions/test/groupingPresenceIntegration.cjs"

const path = require('path')
const fs = require('fs')
const admin = require('firebase-admin')

const root = path.join(__dirname, '../..')
const ports = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8')).emulators
const PROJECT = process.env.GCLOUD_PROJECT || 'spectrum-mygames-live'
process.env.FIRESTORE_EMULATOR_HOST = `localhost:${ports.firestore.port}`
process.env.FIREBASE_DATABASE_EMULATOR_HOST = `localhost:${ports.database.port}`
const BASE = `http://localhost:${ports.functions.port}/${PROJECT}/us-central1`

admin.initializeApp({ projectId: PROJECT })
const db = admin.firestore()
const rtdbs = [PROJECT, `${PROJECT}-default-rtdb`].map(ns =>
  admin.initializeApp({ projectId: PROJECT, databaseURL: `http://localhost:${ports.database.port}?ns=${ns}` }, ns).database())

let passed = 0, failed = 0
const ok = (label, cond, extra) => {
  if (cond) { console.log(`  [PASS] ${label}`); passed++ }
  else      { console.log(`  [FAIL] ${label}${extra !== undefined ? ` — ${extra}` : ''}`); failed++ }
}
async function call(name, body) {
  const r = await fetch(`${BASE}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: body }) })
  const j = await r.json()
  if (j.result !== undefined) return j.result
  return { ok: false, error: typeof j.error === 'string' ? j.error : (j.error?.message ?? JSON.stringify(j)) }
}
async function seed(gameId, n, offline, unconfirmed = []) {
  const inst = db.collection('game_instances').doc(gameId)
  const now = admin.firestore.Timestamp.now()
  const batch = db.batch()
  const ids = Array.from({ length: n }, (_, i) => `t${String(i + 1).padStart(2, '0')}`)
  batch.set(inst, { game_instance_id: gameId }, { merge: true })
  for (const id of ids) batch.set(inst.collection('participants').doc(id), {
    participant_id: id, game_instance_id: gameId, role: 'trader', display_name: `Trader ${id}`,
    prep_status: 'complete', knowledge_check_score: 1, confirmed_ready_at: now,
    ...(unconfirmed.includes(id) ? {} : { attendance_confirmed_at: now }),
  })
  await batch.commit()
  const presence = {}
  for (const id of ids) if (!offline.includes(id)) presence[id] = { online: true, last_seen: Date.now() }
  for (const r of rtdbs) await r.ref(`presence/${gameId}`).set(presence)
  return ids
}
async function state(gameId) {
  const inst = db.collection('game_instances').doc(gameId)
  const [gs, ps] = await Promise.all([inst.collection('groups').get(), inst.collection('participants').get()])
  return { groups: gs.docs.map(d => d.data()), participants: ps.docs.map(d => d.data()) }
}

async function main() {
  console.log('\n═══ spectrum: grouping — the code is presence ═══')
  const N = 14 // the smallest market Spectrum allows (14–26 teams)

  console.log('\n── 30 traders entered the code; two are NOT connected ──')
  const a = `sp_offline_${Date.now()}`
  await seed(a, 30, ['t01', 't30'])
  const res = await call('groupParticipants', { _dev: { game_instance_id: a }, num_teams: N })
  const st = await state(a)
  ok(`groupParticipants ok → ${N} teams`, res.ok === true && st.groups.length === N, res.error)
  ok('ALL thirty traders are on a team, the two not-connected ones included', st.participants.length === 30 && st.participants.every(p => p.group_id != null))
  const sizes = st.groups.map(g => (g.trader_participants ?? []).length).sort()
  ok(`thirty traders across fourteen teams: two teams of 3, twelve of 2`, sizes.filter(n => n === 3).length === 2 && sizes.filter(n => n === 2).length === 12, sizes.join())
  ok('every trader is on exactly one team', st.participants.every(p => st.groups.filter(g => (g.trader_participants ?? []).includes(p.participant_id)).length === 1))

  console.log('\n── A student who has NOT entered the code is still left out ──')
  const b = `sp_nocode_${Date.now()}`
  await seed(b, 30, [], ['t05'])
  await call('groupParticipants', { _dev: { game_instance_id: b }, num_teams: N })
  const st2 = await state(b)
  ok('twenty-nine on teams; the one without a code is not grouped', st2.participants.filter(p => p.group_id != null).length === 29 && st2.participants.find(p => p.participant_id === 't05').group_id == null)

  console.log('\n── Too few codes entered → refused, with the new wording ──')
  const c = `sp_few_${Date.now()}`
  await seed(c, 10, [])
  const few = await call('groupParticipants', { _dev: { game_instance_id: c }, num_teams: N })
  ok(`refused (${few.error})`, few.ok === false && /entered the code/.test(few.error ?? ''))

  console.log(`\n═══ ${passed}/${passed + failed} checks passed ═══\n`)
  process.exit(failed === 0 ? 0 : 1)
}
main().catch(err => { console.error('FATAL', err); process.exit(1) })
