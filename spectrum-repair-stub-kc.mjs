/**
 * Spectrum — find (and optionally clear) Phase-A PLACEHOLDER knowledge-check lists saved into
 * an instance's Settings.
 *
 * WHY. Until the 2026-12-01 deploy, production getGameConfig/updateGameConfig still ran the July
 * Phase-A build, whose default question list was the placeholders kc_gate_trader, kc_stub_one,
 * kc_stub_two, prep_trader_reflection. Settings therefore SHOWED those four, while students were
 * served the real 13 (getStudentPrepQuestions had been redeployed). If anyone pressed Save in the
 * Prep Questions section, the placeholders were WRITTEN into that instance's config, and from
 * then on its students would be served the placeholders instead of the real questions.
 *
 * WHAT. Reads every game_instances/{id}/config/main in Firebase project spectrum-mygames-live and
 * lists the ones whose stored prep_text_questions contains kc_stub_one / kc_stub_two /
 * prep_trader_reflection. With --apply it DELETES only that one field (prep_text_questions) on
 * exactly those instances, so they fall back to the current 13 questions. Nothing else in the
 * config (market duration, cash, role names) is touched. Instances with no stored list, or with a
 * list of the real questions, are never written.
 *
 *   node spectrum-repair-stub-kc.mjs            ← dry run: prints what it WOULD change
 *   node spectrum-repair-stub-kc.mjs --apply    ← clears the field on the listed instances
 *
 * Needs ADC (gcloud application-default login), same as spectrum-reconcile.mjs.
 */
import admin from './functions/node_modules/firebase-admin/lib/index.js'

const PROJECT = 'spectrum-mygames-live'
const STUBS = new Set(['kc_stub_one', 'kc_stub_two', 'prep_trader_reflection'])
const APPLY = process.argv.includes('--apply')

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT })
const db = admin.firestore()

// collectionGroup, not game_instances.get(): an instance whose parent doc is missing still has
// a config/main that students read, and a plain collection listing would silently skip it.
const configs = (await db.collectionGroup('config').get()).docs
  .filter(d => d.id === 'main' && d.ref.parent.parent?.parent.id === 'game_instances')
const hits = []
let stored = 0
for (const doc of configs) {
  const q = doc.data()?.prep_text_questions
  if (!Array.isArray(q)) continue
  stored++
  const stubFields = q.map(x => x?.field).filter(f => STUBS.has(f))
  if (stubFields.length) hits.push({ id: doc.ref.parent.parent.id, ref: doc.ref, fields: q.map(x => x?.field), stubFields })
}

console.log(`Project ${PROJECT}: ${configs.length} instance configs, ${stored} with a saved question list, ${hits.length} holding placeholders.`)
for (const h of hits) console.log(`  ${h.id}  saved list = [${h.fields.join(', ')}]`)

if (!hits.length) { console.log('Nothing to repair.'); process.exit(0) }
if (!APPLY) { console.log('\nDry run only. Re-run with --apply to clear prep_text_questions on the instances above.'); process.exit(0) }

for (const h of hits) {
  await h.ref.update({ prep_text_questions: admin.firestore.FieldValue.delete() })
  console.log(`  cleared ${h.id}`)
}
console.log(`Done: ${hits.length} instance(s) now use the current 13 questions.`)
process.exit(0)
