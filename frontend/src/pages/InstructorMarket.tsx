import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react'
import { collection, doc, onSnapshot } from 'firebase/firestore'
import { db } from '../firebase'
import { colors, layout, spacing, typography } from '@mygames/game-ui'
import {
  getLeaderboard, getTransactionGraph, getMarketReport, getRoster,
  type Leaderboard, type TransactionGraph as TxGraph, type MarketReport, type RosterParticipant,
} from '../api'
import type { LicenseDoc } from '../market/shared'
import { money, clock } from '../market/shared'
import OwnershipBoard from '../market/OwnershipBoard'
import TransactionGraph from '../market/TransactionGraph'
import LiveTransactionsTable from '../market/LiveTransactionsTable'
import RegionGainsTable from '../market/RegionGainsTable'
import { useInstructorSession } from '../hooks/useInstructorSession'

// ── Spectrum Instructor market dashboard (Slice 4) — the projector view (v3 §12). ─────
// Views behind a nav bar: Team Performance (getLeaderboard), Ownership (the SAME OwnershipBoard
// the students see — imported, never re-implemented), Transaction Graph + a live running trades
// table (getTransactionGraph + getMarketReport — instructor only, by construction), Per-region
// gains (getMarketReport, updating LIVE as teams concentrate), and Teams (getRoster + the public
// groups, joined on the client). Public data (ownership, market clock) rides onSnapshot; the
// cross-team reads ride the instructor Bearer established by useInstructorSession. (Quiz Results
// was removed — KC lives in the classroom gradebook, like the per-student report.)

type View = 'performance' | 'ownership' | 'graph' | 'regions' | 'teams'
const VIEWS: { key: View; label: string }[] = [
  { key: 'performance', label: 'Team Performance' },
  { key: 'ownership', label: 'Ownership' },
  { key: 'graph', label: 'Transaction Graph' },
  { key: 'regions', label: 'Per-region gains' },
  { key: 'teams', label: 'Teams' },
]

type MarketDoc = { status?: string; closes_at?: number | null }
type GroupDoc = { team_number?: number; trader_participants?: string[] }

const ms = (v: unknown): number | null =>
  v && typeof (v as { toMillis?: () => number }).toMillis === 'function'
    ? (v as { toMillis: () => number }).toMillis()
    : typeof v === 'number' ? v : null

export default function InstructorMarket() {
  const { status: session, gameInstanceId, error } = useInstructorSession()

  if (session !== 'ready' || !gameInstanceId) {
    return (
      <main style={shell}>
        <h1 style={{ marginTop: 0 }}>Live market dashboard</h1>
        <p style={{ color: session === 'error' ? '#b3261e' : colors.textSecondary }}>
          {session === 'error' ? (error ?? 'Could not open the dashboard.') : 'Setting up session…'}
        </p>
        {session === 'error' && (
          <button type="button" data-testid="session-retry" onClick={() => window.location.reload()}
            style={{ padding: '0.5rem 1rem', fontSize: '0.95rem', cursor: 'pointer' }}>
            Try again
          </button>
        )}
      </main>
    )
  }
  return <Dashboard gameInstanceId={gameInstanceId} />
}

function Dashboard({ gameInstanceId }: { gameInstanceId: string }) {
  const [view, setView] = useState<View>('performance')
  const [now, setNow] = useState(() => Date.now())
  const [market, setMarket] = useState<MarketDoc | null>(null)
  const [licenses, setLicenses] = useState<LicenseDoc[]>([])

  const inst = (sub: string) => collection(db, 'game_instances', gameInstanceId, sub)

  // Public live collections: market clock + ownership board (same source the students read).
  useEffect(() => onSnapshot(doc(db, 'game_instances', gameInstanceId, 'market', 'state'), (s) => {
    const d = (s.data() ?? {}) as Record<string, unknown>
    setMarket({ status: d['status'] as string | undefined, closes_at: ms(d['closes_at']) })
  }), [gameInstanceId])
  useEffect(() => onSnapshot(inst('licenses'),
    (s) => setLicenses(s.docs.map((d) => d.data() as LicenseDoc))), [gameInstanceId])
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])

  const status = market?.status ?? 'grouped'
  const timeLeft = market?.closes_at ? market.closes_at - now : null
  // HARD CLOSE (v3 §9.2): read "Market closed" at the deadline even before the server flips status.
  const deadlinePassed = timeLeft != null && timeLeft <= 0
  const marketOpen = status === 'open' && !deadlinePassed
  const marketClosed = status === 'closed' || (status === 'open' && deadlinePassed)
  const clockText = marketClosed ? 'Market closed'
    : marketOpen ? `● Market open${timeLeft != null ? ` · ${clock(timeLeft)} left` : ''}`
    : 'Waiting for the market to open'

  return (
    <main style={shell} data-testid="instructor-market">
      {/* Back to the regular instructor dashboard — carries the same launch params (token +
          game_instance_id) so the dashboard re-establishes its session on arrival. */}
      <a href={`/dashboard${window.location.search}`} data-testid="back-to-dashboard"
        style={{ display: 'inline-block', marginBottom: spacing.gapSm, fontSize: '0.85rem', color: colors.textSecondary, textDecoration: 'none' }}>
        ← Back to dashboard
      </a>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.gapMd, marginBottom: spacing.gapSm }}>
        <h1 style={{ margin: 0, fontSize: '1.4rem' }}>Spectrum — Live market</h1>
        <div style={{ fontSize: '0.9rem', color: marketOpen ? '#137333' : colors.textSecondary, fontWeight: 600 }} data-testid="market-clock">
          {clockText}
        </div>
      </div>

      <div role="tablist" style={navBar}>
        {VIEWS.map((v) => (
          <button key={v.key} role="tab" aria-selected={view === v.key} data-testid={`nav-${v.key}`}
            onClick={() => setView(v.key)} style={view === v.key ? navActive : navIdle}>
            {v.label}
          </button>
        ))}
      </div>

      <div style={{ paddingTop: spacing.gapMd }}>
        {view === 'performance' && <PerformanceView />}
        {view === 'ownership' && (
          <>
            <ProjectButton view="ownership" label="Project the ownership board" />
            <OwnershipBoard licenses={licenses} title="Ownership"
              headerRight={<span data-testid="ownership-clock" style={{ fontSize: '0.9rem', fontWeight: 600, color: marketOpen ? '#137333' : colors.textSecondary }}>{clockText}</span>} />
          </>
        )}
        {view === 'graph' && <GraphView />}
        {view === 'regions' && <RegionGainsView />}
        {view === 'teams' && <TeamsView gameInstanceId={gameInstanceId} />}
      </div>
    </main>
  )
}

// ── Project control — opens the LIVE board/graph full-screen in a SEPARATE window (reuses the
// attendance-code projection mechanism: window.open, room-sized), carrying the same session params
// so the projection window establishes its own instructor session. The dashboard window is left
// intact on the laptop; the instructor drags the projection window to the projector. ──────────────
function ProjectButton({ view, label }: { view: 'ownership' | 'graph'; label: string }) {
  const project = () => {
    const params = window.location.search ? '&' + window.location.search.slice(1) : ''
    window.open(`/project?view=${view}${params}`, `spectrum-projection-${view}`,
      'width=1280,height=800,menubar=no,toolbar=no,location=no,status=no')
  }
  return (
    <div style={{ marginBottom: spacing.gapSm }}>
      <button data-testid={`project-${view}`} onClick={project}
        style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff', background: '#D38626', border: 'none', borderRadius: 6, padding: '0.4rem 0.9rem', cursor: 'pointer' }}>
        ⛶ {label} ↗
      </button>
    </div>
  )
}

// ── View 1: Team Performance (getLeaderboard) ────────────────────────────────────────
function PerformanceView() {
  const [board, setBoard] = useState<Leaderboard | null>(null)
  const [err, setErr] = useState('')
  const refresh = useCallback(() => {
    getLeaderboard().then(setBoard).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Load failed.'))
  }, [])
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); return () => clearInterval(id) }, [refresh])

  if (err) return <p style={{ color: '#b3261e' }} data-testid="performance-error">{err}</p>
  if (!board) return <p style={{ color: colors.textSecondary }}>Loading…</p>

  const eff = board.efficient_market_value
  // ONE efficiency measure everywhere (matches the dashboard): efficiency captured = gains
  // realized / gains available = (achieved − initial) / (efficient − initial). Starts at 0% at
  // open and climbs toward 100% as the class finds gains from trade — what the game teaches.
  // (NOT achieved/efficient, which sits ~79% before any trade and barely moves — misleading.)
  const captured = eff > board.total_initial_value
    ? Math.round(((board.value_after_trade - board.total_initial_value) / (eff - board.total_initial_value)) * 100)
    : 0

  return (
    <section data-testid="performance-view">
      {/* Room aggregates — tile order matches the Leaderboard report (bug F / item 5):
          Total Initial Value · Value After Trade · Efficient Market Value. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: spacing.gapMd, marginBottom: spacing.gapMd }}>
        <Stat label="Total Initial Value" value={money(board.total_initial_value)} testid="total-initial-value" hint="portfolios at grouping, before any trade" />
        <Stat label="Value After Trade" value={money(board.value_after_trade)} testid="value-after-trade" hint={`Efficiency captured: ${captured}% of available gains from trade`} />
        <Stat label="Efficient Market Value" value={money(eff)} testid="efficient-market-value" hint="the ceiling if every license landed on its best-fit team" />
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: '0.9rem', width: '100%', maxWidth: 640 }} data-testid="leaderboard-table">
          <thead>
            <tr>
              <th style={th}>Rank</th><th style={{ ...th, textAlign: 'left' }}>Team</th>
              <th style={th}>Cash</th><th style={th}>License Value</th><th style={th}>Portfolio Value</th>
            </tr>
          </thead>
          <tbody>
            {board.teams.map((t, i) => (
              <tr key={t.team_number} data-testid={`leaderboard-row-${t.team_number}`}>
                <td style={td}>{i + 1}</td>
                <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>Team {t.team_number}</td>
                <td style={td}>{money(t.cash)}</td>
                <td style={td}>{money(t.license_value)}</td>
                <td style={{ ...td, fontWeight: 700 }}>{money(t.portfolio_value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// ── View 3: Transaction Graph + a live running trades table (getTransactionGraph feeds the
//    graph; getMarketReport feeds the attributed table — both instructor only) ──────────────
function GraphView() {
  const [graph, setGraph] = useState<TxGraph | null>(null)
  const [report, setReport] = useState<MarketReport | null>(null)
  const [err, setErr] = useState('')
  const refresh = useCallback(() => {
    getTransactionGraph().then(setGraph).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Load failed.'))
    // The table rides getMarketReport (it carries both parties + the server-computed per-license
    // price the graph strips). Best-effort — a transient failure just leaves the last table up.
    getMarketReport().then(setReport).catch(() => { /* transient — retried on the next tick */ })
  }, [])
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); return () => clearInterval(id) }, [refresh])

  if (err) return <p style={{ color: '#b3261e' }} data-testid="graph-error">{err}</p>
  if (!graph) return <p style={{ color: colors.textSecondary }}>Loading…</p>
  return (
    <>
      <ProjectButton view="graph" label="Project the transaction graph" />
      <TransactionGraph points={graph.points} openedAt={graph.opened_at} closesAt={graph.closes_at} />
      <h3 style={{ fontSize: '1rem', margin: `${spacing.gapMd} 0 ${spacing.gapSm}` }}>
        Trades{report ? ` (${report.transactions.length})` : ''}
      </h3>
      {report
        ? <LiveTransactionsTable transactions={report.transactions} openedAt={report.opened_at} />
        : <p style={{ color: colors.textSecondary }}>Loading trades…</p>}
    </>
  )
}

// ── View 4: Per-region gains from trade (getMarketReport — instructor only, LIVE) ─────
// The SAME O(M) closed form as the post-game Report 3 (efficient = value(8) argmax; realized =
// Σ current holders' own value(count); gap = the gains-from-trade still on the table), recomputed
// live on the 5s cadence off current ownership — so the instructor watches the gap close in real
// time as teams concentrate. getMarketReport is instructor-only BY CONSTRUCTION; a student caller
// is rejected outright (the privacy walk asserts this on an OPEN market).
function RegionGainsView() {
  const [report, setReport] = useState<MarketReport | null>(null)
  const [err, setErr] = useState('')
  const refresh = useCallback(() => {
    getMarketReport().then(setReport).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Load failed.'))
  }, [])
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); return () => clearInterval(id) }, [refresh])

  if (err) return <p style={{ color: '#b3261e' }} data-testid="regions-error">{err}</p>
  if (!report) return <p style={{ color: colors.textSecondary }}>Loading…</p>
  const totalGap = report.regions.reduce((s, r) => s + r.gap, 0)
  return (
    <section data-testid="regions-view">
      <p style={{ color: colors.textSecondary, fontSize: '0.85rem', marginTop: 0, marginBottom: spacing.gapSm }}>
        Live gains-from-trade gap by region — updates as teams concentrate. Total gap still on the table:{' '}
        <strong style={{ color: totalGap > 0 ? '#b3261e' : '#137333' }}>{money(totalGap)}</strong>. Instructor-only.
      </p>
      <RegionGainsTable regions={report.regions} tableTestid="live-regions-table" rowTestid={(r) => `live-region-row-${r}`} />
    </section>
  )
}

// ── View 4: Teams (getRoster + public groups, joined on the client per Elena's choice) ─
function TeamsView({ gameInstanceId }: { gameInstanceId: string }) {
  const [groups, setGroups] = useState<GroupDoc[]>([])
  const [names, setNames] = useState<Map<string, string>>(new Map())

  useEffect(() => onSnapshot(collection(db, 'game_instances', gameInstanceId, 'groups'),
    (s) => setGroups(s.docs.map((d) => d.data() as GroupDoc))), [gameInstanceId])
  useEffect(() => {
    getRoster()
      .then((r) => setNames(new Map(r.participants.map((p: RosterParticipant) => [p.participant_id, p.display_name]))))
      .catch(() => { /* transient — the view just shows IDs until it resolves */ })
  }, [gameInstanceId])

  const teams = useMemo(() => groups
    .filter((g) => g.team_number != null)
    .map((g) => ({
      team_number: g.team_number as number,
      members: (g.trader_participants ?? []).map((pid) => names.get(pid) ?? pid).filter((n) => n.length > 0),
    }))
    .sort((a, b) => a.team_number - b.team_number), [groups, names])

  if (teams.length === 0) return <p style={{ color: colors.textSecondary }}>Teams appear once the room is grouped.</p>
  return (
    <section data-testid="teams-view">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: spacing.gapMd }}>
        {teams.map((t) => (
          <div key={t.team_number} data-testid={`team-card-${t.team_number}`} style={teamCard}>
            <div style={{ fontWeight: 700, marginBottom: spacing.gapTiny }}>Team {t.team_number}</div>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', color: colors.textSecondary, fontSize: '0.9rem' }}>
              {t.members.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

function Stat({ label, value, testid, hint }: { label: string; value: string; testid: string; hint?: string }) {
  return (
    <div style={statBox} data-testid={testid}>
      <div style={{ fontSize: '0.78rem', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03em' }}>{label}</div>
      <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{value}</div>
      {hint && <div style={{ fontSize: '0.78rem', color: colors.textSecondary, marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

const shell: CSSProperties = { padding: layout.pagePad, maxWidth: layout.maxWidth, margin: '0 auto', fontFamily: typography.fontFamily }
const navBar: CSSProperties = { display: 'flex', gap: '0.25rem', borderBottom: '2px solid #e2e6ea', flexWrap: 'wrap' }
const navIdle: CSSProperties = { padding: '0.5rem 0.9rem', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.95rem', color: colors.textSecondary, borderBottom: '2px solid transparent', marginBottom: '-2px' }
const navActive: CSSProperties = { ...navIdle, color: '#111', fontWeight: 700, borderBottom: '2px solid #D38626' }
const statBox: CSSProperties = { flex: '1 1 180px', minWidth: 160, padding: '0.75rem 1rem', border: '1px solid #d0d7de', borderRadius: 8, background: '#fbfcfd' }
const teamCard: CSSProperties = { padding: '0.75rem 1rem', border: '1px solid #d0d7de', borderRadius: 8, background: '#fbfcfd' }
const th: CSSProperties = { border: '1px solid #d0d7de', padding: '0.4rem 0.6rem', background: '#f6f8fa', textAlign: 'right' }
const td: CSSProperties = { border: '1px solid #d0d7de', padding: '0.4rem 0.6rem', textAlign: 'right' }
