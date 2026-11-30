// ── Knowledge Check grading that honours the instructor's "hide" toggle ─────────
//
// WHY THIS FILE EXISTS. The Settings page's Prep Questions section lets an instructor hide any
// KC question with its eye icon, and getStudentPrepQuestions already stops serving a hidden
// question. But the shared graders in game-server v0.19.0 (makeSubmitKnowledgeCheck and
// makeSubmitStaticKnowledgeCheckQuestion) build the SCORING set without looking at `hidden`.
// A hidden question therefore stayed in the denominator, the student could never answer it,
// "all answered" never became true, and knowledge_check_score was never written: the student
// finished the check on screen while the Reports page and the gradebook saw no KC score.
//
// These are the two v0.19.0 factories with ONE change each: the graded set is
// `!q.hidden && …`, the same filter the student's question list already uses. So the
// questions a student is scored on are exactly the questions the student was shown.
//
// ⚠ The same gap is in the shared game-server (still true at v0.31.0) for every negotiation
// game. When Spectrum is next moved to a newer game-server, check whether the shared
// factories filter `hidden`; if they do, delete this file and go back to the shared ones.

import { onCall, HttpsError } from 'firebase-functions/v2/https'
import * as admin from 'firebase-admin'
import { FieldValue } from 'firebase-admin/firestore'
import {
  extractStudentOnCallIds,
  parsePrepTextQuestions,
  mergeWithDefaults,
  calcKCScore,
} from '@mygames/game-server'
import type { GameDefinition, PrepTextQuestion } from '@mygames/game-server'

/** The graded static KC questions a student in `role` is scored on: visible ones only. */
export function gradedVisibleKC(
  def: GameDefinition,
  configData: Record<string, unknown>,
  role: string,
): PrepTextQuestion[] {
  const defaults = def.prepDefaults ?? []
  const stored = parsePrepTextQuestions(configData.prep_text_questions) ?? defaults
  const merged = mergeWithDefaults(stored, defaults)
  return merged.filter(q =>
    !q.hidden &&
    q.category === 'knowledge_check' &&
    q.grading === 'static' &&
    !!q.correct_value &&
    (q.role_target === 'all' || q.role_target === role),
  )
}

/** Role gate. Identical to game-server v0.19.0 makeSubmitKnowledgeCheck except that the
 *  zero-static short-circuit counts VISIBLE graded questions only (all hidden → gate-only). */
export function makeSubmitKnowledgeCheckVisible(def: GameDefinition) {
  const validRoleKeys = new Set(def.roles.roles.map(r => r.key))

  return onCall({ cors: def.corsOrigins }, async (request) => {
    const data = request.data as Record<string, unknown>
    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true'
    const authHeader = request.rawRequest.headers.authorization as string | undefined

    const { participantId, gameInstanceId } = await extractStudentOnCallIds(data, isEmulator, authHeader)

    const answer = data.answer
    if (typeof answer !== 'string' || !validRoleKeys.has(answer)) {
      throw new HttpsError('invalid-argument', 'answer must be a valid role key for this game')
    }

    const db = admin.firestore()
    const instanceRef = db.collection('game_instances').doc(gameInstanceId)
    const participantRef = instanceRef.collection('participants').doc(participantId)

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(participantRef)
      if (!snap.exists) throw new HttpsError('not-found', 'Participant not found.')
      const pData = snap.data()!
      const role = pData.role as string | undefined
      if (!role) throw new HttpsError('unavailable', 'Role not yet assigned.')

      if (pData.knowledge_check_score != null) {
        return {
          correct: true,
          alreadyCompleted: true,
          score: pData.knowledge_check_score as number,
          attempts: pData.knowledge_check_attempts as number,
        }
      }
      if (pData.knowledge_check_completed_at != null) {
        return {
          correct: answer === role,
          alreadyCompleted: false,
          score: null,
          attempts: pData.knowledge_check_attempts as number,
        }
      }

      const prevAttempts = (pData.knowledge_check_attempts as number | undefined) ?? 0
      const newAttempts = prevAttempts + 1
      const correct = answer === role

      if (correct) {
        tx.update(participantRef, {
          knowledge_check_attempts: newAttempts,
          knowledge_check_completed_at: FieldValue.serverTimestamp(),
        })
        return { correct: true, alreadyCompleted: false, score: null, attempts: newAttempts }
      }
      tx.update(participantRef, { knowledge_check_attempts: newAttempts })
      return { correct: false, alreadyCompleted: false, score: null, attempts: newAttempts }
    })

    if (result.correct && !result.alreadyCompleted) {
      const configSnap = await instanceRef.collection('config').doc('main').get()
      const cd = (configSnap.data() ?? {}) as Record<string, unknown>
      if (gradedVisibleKC(def, cd, answer).length === 0) {
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(participantRef)
          if ((snap.data() ?? {}).knowledge_check_score == null) {
            const { score } = calcKCScore({}, [])
            tx.update(participantRef, { knowledge_check_score: score })
          }
        })
      }
    }

    return { ok: true, ...result }
  })
}

/** One graded static question. Identical to game-server v0.19.0
 *  makeSubmitStaticKnowledgeCheckQuestion except that the graded set is visible-only. */
export function makeSubmitStaticKnowledgeCheckQuestionVisible(def: GameDefinition) {
  return onCall({ cors: def.corsOrigins }, async (request) => {
    const data = request.data as Record<string, unknown>
    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true'
    const authHeader = request.rawRequest.headers.authorization as string | undefined

    const { participantId, gameInstanceId } = await extractStudentOnCallIds(data, isEmulator, authHeader)

    const { field, answer } = data
    if (typeof field !== 'string' || !field) {
      throw new HttpsError('invalid-argument', 'field must be a non-empty string')
    }
    if (typeof answer !== 'string' || !answer) {
      throw new HttpsError('invalid-argument', 'answer must be a non-empty string')
    }

    const db = admin.firestore()
    const instanceRef = db.collection('game_instances').doc(gameInstanceId)
    const [participantSnap, configSnap] = await Promise.all([
      instanceRef.collection('participants').doc(participantId).get(),
      instanceRef.collection('config').doc('main').get(),
    ])

    const participantRole = (participantSnap.data() ?? {}).role as string | undefined
    if (!participantRole) {
      throw new HttpsError('unavailable', 'Role not yet assigned.')
    }

    const cd = (configSnap.data() ?? {}) as Record<string, unknown>
    const staticKCQuestions = gradedVisibleKC(def, cd, participantRole)

    const question = staticKCQuestions.find(q => q.field === field)
    if (!question) {
      throw new HttpsError('invalid-argument', `'${field}' is not a valid graded KC question for your role.`)
    }

    const staticKCForScoring = staticKCQuestions.map(q => ({ field: q.field, correct_value: q.correct_value! }))
    const participantRef = instanceRef.collection('participants').doc(participantId)

    let resultCorrect = false
    let resultExplanation = ''

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(participantRef)
      if (!snap.exists) throw new HttpsError('not-found', 'Participant not found.')
      const pData = snap.data()!

      if (pData.knowledge_check_completed_at == null) {
        throw new HttpsError('failed-precondition', 'Role gate not yet completed.')
      }

      type KCAnswer = { answer: string; correct: boolean }
      const existing = (pData.kc_static_answers ?? {}) as Record<string, KCAnswer>

      if (existing[field] != null) {
        resultCorrect = existing[field].correct
        resultExplanation = question.explanation ?? ''
        return
      }

      const correct = answer === question.correct_value!
      resultCorrect = correct
      resultExplanation = question.explanation ?? ''

      const allAnswersMap: Record<string, string> = {}
      for (const [k, v] of Object.entries(existing)) allAnswersMap[k] = v.answer
      allAnswersMap[field] = answer

      const allAnswered = staticKCForScoring.every(q => q.field === field || existing[q.field] != null)

      const updateData: Record<string, unknown> = {
        [`kc_static_answers.${field}`]: { answer, correct, answered_at: FieldValue.serverTimestamp() },
      }

      if (allAnswered && pData.knowledge_check_score == null) {
        const { score } = calcKCScore(allAnswersMap, staticKCForScoring)
        updateData.knowledge_check_score = score
      }

      tx.update(participantRef, updateData)
    })

    return { ok: true, correct: resultCorrect, explanation: resultExplanation }
  })
}
