import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowRight, BarChart3, Brain, Camera, Check, CheckCircle2, ChevronDown,
  Clock, Compass, Copy, Cpu, Crown, Database, EyeOff, FlaskConical, GitCompare, Hourglass, Info, Layers,
  LayoutDashboard, ListChecks, Loader2, Lock, Mail, Megaphone, Palette, Play, Share2, ShieldAlert,
  ShieldCheck, Sparkles, Terminal, Users, Wifi, WifiOff, X, XCircle, Zap,
} from 'lucide-react'

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
const API_BASE = (import.meta.env?.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '')

class ApiError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function api(path, method = 'GET') {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, { method })
  } catch {
    throw new ApiError(`Cannot reach the backend at ${API_BASE}. Is uvicorn running on port 8000?`, 0, 'offline')
  }
  let body = null
  try {
    body = await res.json()
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const d = body?.detail
    const detail = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('; ') : res.statusText
    throw new ApiError(detail || `HTTP ${res.status}`, res.status, body?.error)
  }
  return body
}

const ERROR_TITLES = {
  meko_auth: 'Meko rejected the credentials',
  meko_unavailable: 'Meko call failed',
  scope_violation: 'Datapack boundary violation blocked',
  wrong_order: 'Run the steps in order',
  offline: 'Backend offline',
}

/* ------------------------------------------------------------------ */
/* Static presentation maps (full class names so Tailwind keeps them)  */
/* ------------------------------------------------------------------ */
const COHORT_ORDER = ['high_ltv_vips', 'first_time_explorers', 'churned_at_risk']
const COHORT = {
  high_ltv_vips: { icon: Crown, text: 'text-amber-300', soft: 'bg-amber-400/10 ring-amber-400/30', bar: 'bg-amber-400', pillOn: 'bg-amber-400/15 text-amber-100 ring-amber-400/50' },
  first_time_explorers: { icon: Compass, text: 'text-emerald-300', soft: 'bg-emerald-400/10 ring-emerald-400/30', bar: 'bg-emerald-400', pillOn: 'bg-emerald-400/15 text-emerald-100 ring-emerald-400/50' },
  churned_at_risk: { icon: Hourglass, text: 'text-rose-300', soft: 'bg-rose-400/10 ring-rose-400/30', bar: 'bg-rose-400', pillOn: 'bg-rose-400/15 text-rose-100 ring-rose-400/50' },
}
const COHORT_FALLBACK = { icon: Users, text: 'text-zinc-300', soft: 'bg-zinc-400/10 ring-zinc-400/30', bar: 'bg-zinc-400' }

const CHANNEL = {
  Instagram: { icon: Camera, text: 'text-pink-300', bar: 'bg-pink-400' },
  Facebook: { icon: Share2, text: 'text-blue-300', bar: 'bg-blue-400' },
  Email: { icon: Mail, text: 'text-teal-300', bar: 'bg-teal-400' },
}
const CHANNEL_FALLBACK = { icon: Megaphone, text: 'text-zinc-300', bar: 'bg-zinc-400' }

const VERDICT = {
  scale: { label: 'Scale', cls: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' },
  fix_conversion: { label: 'Fix conversion', cls: 'bg-amber-400/10 text-amber-300 ring-amber-400/30' },
  fix_offer_economics: { label: 'Fix offer economics', cls: 'bg-rose-400/10 text-rose-300 ring-rose-400/30' },
  hold: { label: 'Hold', cls: 'bg-zinc-400/10 text-zinc-300 ring-zinc-400/30' },
}

const SCOPE = {
  brand_kit: { cls: 'bg-violet-400/10 text-violet-300 ring-violet-400/30', dot: 'bg-violet-400' },
  customer_crm: { cls: 'bg-cyan-400/10 text-cyan-300 ring-cyan-400/30', dot: 'bg-cyan-400' },
}

const TOOL = {
  context_search: 'bg-sky-400/10 text-sky-300',
  memory_add: 'bg-emerald-400/10 text-emerald-300',
  memory_promote: 'bg-violet-400/10 text-violet-300',
  conversation_create: 'bg-zinc-400/10 text-zinc-300',
  conversation_add_message: 'bg-amber-400/10 text-amber-300',
  memory_get_all: 'bg-zinc-400/10 text-zinc-300',
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const cx = (...a) => a.filter(Boolean).join(' ')
const fmtInt = (n) => Number(n ?? 0).toLocaleString('en-US')
const fmtMoney = (n) => `$${Number(n ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const fmtMoney2 = (n) => `$${Number(n ?? 0).toFixed(2)}`
const fmtPct = (n) => `${(Number(n ?? 0) * 100).toFixed(1)}%`
const byCohort = (list = []) => Object.fromEntries(list.map((i) => [i.cohort, i]))
const shortId = (id = '') => (id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id)

function offerLabel(o) {
  if (!o) return 'None'
  if (o.label) return o.label
  if (o.type === 'early_access') return 'Early access perk (no discount)'
  if (o.type === 'winback_pct') return `${o.pct}% win-back discount`
  if (o.type === 'bundle_pct') return `${o.pct}% bundle discount`
  return 'No discount'
}

function useElapsed(active) {
  const [s, setS] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    setS(0)
    const t0 = Date.now()
    const id = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 500)
    return () => clearInterval(id)
  }, [active])
  return s
}

/* ------------------------------------------------------------------ */
/* Analyst decision rules: client-side mirror of agents.py evaluate()  */
/* ------------------------------------------------------------------ */
// Same numbers as the backend (SCALE_ROAS, TARGET_ROAS, FLOOR_ROAS, MIN_CTR, LOW_CVR).
export const RULE_DEFAULTS = { scale_roas: 4, target_roas: 3, floor_roas: 1, min_ctr: 0.025, low_cvr: 0.02 }

// PLAYBOOK defaults the backend falls back to when a rule keeps the current plan.
const BASELINE = {
  high_ltv_vips: { angle: 'limited_drop', cta: 'Claim Early Access' },
  first_time_explorers: { angle: 'benefit_intro', cta: 'Shop Now' },
  churned_at_risk: { angle: 'winback_flat', cta: 'Shop Now' },
}
const ANGLE_LABEL = {
  limited_drop: 'Limited drop',
  early_access_scale: 'Early access, scaled',
  benefit_intro: 'Benefit intro',
  education_and_proof: 'Education + proof',
  winback_flat: 'Flat win-back',
  bundle_urgency: 'Bundle urgency',
}
const EPS = 1e-9
const pct1 = (x) => `${(x * 100).toFixed(1)}%`

/**
 * Preview of what the AnalystAgent (and the Cycle 2 ChannelAgent) would decide.
 * rows: [{ channel, ctr, cvr, roas }] with ctr/cvr as fractions; the FIRST row is the primary channel.
 * Pure and side-effect free: it never calls the API.
 */
export function evaluateRules({ rows, offerType = 'none', offerPct = null, cohort = null, thresholds = RULE_DEFAULTS }) {
  const t = { ...RULE_DEFAULTS, ...thresholds }
  const list = rows.filter(Boolean)
  const primary = list[0]
  const best = list.reduce((a, b) => (b.roas > a.roas ? b : a), primary)
  const others = list.filter((r) => r !== best)
  const weak = list.filter((r) => r.roas < t.floor_roas - EPS)
  const drop = weak[0]?.channel ?? null
  const isDiscount = offerType === 'winback_pct'

  const r1 = best.roas >= t.scale_roas - EPS
  const ctrOk = primary.ctr >= t.min_ctr - EPS
  const cvrLow = primary.cvr < t.low_cvr - EPS
  const r2 = ctrOk && cvrLow
  const underTarget = best.roas < t.target_roas - EPS
  const r3 = underTarget && isDiscount

  const matched = r1 ? 1 : r2 ? 2 : r3 ? 3 : 4
  const verdict = ['scale', 'fix_conversion', 'fix_offer_economics', 'hold'][matched - 1]
  const base = BASELINE[cohort] ?? null
  const pctNow = Number(offerPct ?? 0)

  let angle
  let offer
  let cta
  let finding
  if (verdict === 'scale') {
    angle = cohort === 'high_ltv_vips' ? 'early_access_scale' : (base?.angle ?? null)
    offer = { type: offerType, pct: offerPct }
    cta = base?.cta ?? null
    const vs = others.length ? ` versus ${others[0].roas.toFixed(1)} on ${others[0].channel}` : ''
    finding = `${best.channel} led at ROAS ${best.roas.toFixed(1)}${vs}; the current angle and offer convert at ${pct1(best.cvr)}. Scale it.`
  } else if (verdict === 'fix_conversion') {
    angle = 'education_and_proof'
    offer = { type: 'none', pct: null }
    cta = 'Upgrade Your Carry'
    finding = `${primary.channel} earned clicks (CTR ${pct1(primary.ctr)}) but little conversion (${pct1(primary.cvr)}); ${best.channel} returned ROAS ${best.roas.toFixed(1)}. Shoppers need proof and durability education after the click.`
  } else if (verdict === 'fix_offer_economics') {
    angle = 'bundle_urgency'
    offer = { type: 'bundle_pct', pct: Math.max(5, pctNow - 5) }
    cta = 'Upgrade Your Carry'
    finding = `${best.channel} led (ROAS ${best.roas.toFixed(1)}) but a flat ${pctNow}% discount compresses margin${weak.length ? `, and ${weak[0].channel} lost money` : ''}. Test a smaller bundle offer with urgency.`
  } else {
    angle = base?.angle ?? null
    offer = { type: offerType, pct: offerPct }
    cta = base?.cta ?? null
    finding = `No clear winner; hold the plan (best ROAS ${best.roas.toFixed(1)} on ${best.channel}).`
  }

  let governance = null
  if (cohort === 'high_ltv_vips' && (offer.type === 'winback_pct' || offer.type === 'bundle_pct')) {
    offer = { type: 'early_access', pct: null }
    governance = 'Governance: VIPs receive exclusivity, not discounts, so Creative overrides this offer.'
  }

  // Cycle 2 budget split, mirroring ChannelAgent: only channels tested in Cycle 1, minus the winner and any dropped one.
  const lead = best.channel
  const secondary = list.map((r) => r.channel).find((ch) => ch !== lead && ch !== drop) ?? null
  const split = secondary
    ? (verdict === 'scale' ? { [lead]: 80, [secondary]: 20 } : { [lead]: 70, [secondary]: 30 })
    : { [lead]: 100 }

  const trace = [
    { n: 1, title: 'Scale', verdict: 'scale', ok: r1,
      checks: [{ label: `Best ROAS ${best.roas.toFixed(1)}x ≥ ${t.scale_roas}x`, ok: r1 }] },
    { n: 2, title: 'Fix conversion', verdict: 'fix_conversion', ok: r2,
      checks: [
        { label: `${primary.channel} CTR ${pct1(primary.ctr)} ≥ ${pct1(t.min_ctr)}`, ok: ctrOk },
        { label: `CVR ${pct1(primary.cvr)} < ${pct1(t.low_cvr)}`, ok: cvrLow },
      ] },
    { n: 3, title: 'Fix offer economics', verdict: 'fix_offer_economics', ok: r3,
      checks: [
        { label: `Best ROAS ${best.roas.toFixed(1)}x < ${t.target_roas}x`, ok: underTarget },
        { label: 'Offer is a win-back discount', ok: isDiscount },
      ] },
    { n: 4, title: 'Hold', verdict: 'hold', ok: matched === 4,
      checks: [{ label: 'No earlier rule matched', ok: matched === 4 }] },
  ].map((r) => ({ ...r, state: r.n === matched ? 'matched' : r.n < matched ? 'miss' : 'skipped' }))

  return {
    verdict, matched, lead, drop, secondary, split, angle, offer, cta, finding, governance, trace,
    channelChecks: list.map((r) => ({ channel: r.channel, roas: r.roas, dropped: r.roas < t.floor_roas - EPS })),
    thresholds: t,
  }
}

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */
function Card({ className = '', children }) {
  return (
    <div className={cx('rounded-2xl border border-zinc-800/80 bg-zinc-900/60 shadow-lg shadow-black/20 ring-1 ring-inset ring-white/5', className)}>
      {children}
    </div>
  )
}

function Badge({ className = '', children, title }) {
  return (
    <span
      title={title}
      className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', className)}
    >
      {children}
    </span>
  )
}

function SectionTitle({ icon: Icon, children, aside }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-zinc-400">
        {Icon && <Icon className="h-4 w-4 text-zinc-500" aria-hidden />}
        {children}
      </h2>
      {aside}
    </div>
  )
}

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-xl bg-zinc-950/60 px-3 py-2.5 ring-1 ring-inset ring-white/5">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-0.5 text-base font-semibold tabular-nums text-zinc-100">{value}</div>
      {sub && <div className="text-[11px] text-zinc-500">{sub}</div>}
    </div>
  )
}

/* ---- pills, buttons, skeletons --------------------------------------- */
const PILL_BASE =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70'

function Pill({ active = false, activeClass = 'bg-violet-500/20 text-violet-100 ring-violet-400/50', icon: Icon, children, className = '', ...rest }) {
  return (
    <button
      type="button"
      className={cx(PILL_BASE, active ? activeClass : 'bg-zinc-900/70 text-zinc-400 ring-zinc-700 hover:bg-zinc-800 hover:text-zinc-100', className)}
      {...rest}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {children}
    </button>
  )
}

function PrimaryButton({ children, className = '', ...rest }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-violet-500 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-violet-950/50 transition',
        'hover:from-violet-400 hover:to-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/70',
        'disabled:cursor-not-allowed disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-500 disabled:shadow-none',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

function SkeletonBlocks({ count = 3 }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3" aria-busy="true" aria-label="Loading results">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-56 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />
      ))}
    </div>
  )
}

function Empty({ icon: Icon, title, text, action }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/30 px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-800/80 ring-1 ring-inset ring-white/5">
        <Icon className="h-6 w-6 text-zinc-500" aria-hidden />
      </span>
      <div className="text-sm font-semibold text-zinc-200">{title}</div>
      <p className="max-w-md text-sm text-zinc-500">{text}</p>
      {action}
    </div>
  )
}

/** Dims a card that is outside the current cohort focus; the layout does not move. */
function Dimmable({ dim, children }) {
  return (
    <div className={cx('h-full transition duration-300 [&>*]:h-full', dim && 'pointer-events-none opacity-30 saturate-50')} data-dimmed={dim ? 'true' : 'false'}>
      {children}
    </div>
  )
}

function FocusNote({ focus, onFocus, shown, total }) {
  if (focus === 'all') return null
  const m = COHORT[focus] ?? COHORT_FALLBACK
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2 text-xs ring-1 ring-inset', m.soft)}>
      <span className="text-zinc-300">
        Showing <span className={cx('font-mono font-semibold', m.text)}>{focus}</span> ({shown} of {total} cohorts)
      </span>
      <button type="button" onClick={() => onFocus('all')} className="font-medium text-zinc-300 underline-offset-2 hover:text-white hover:underline">
        Show all cohorts
      </button>
    </div>
  )
}

function CohortPills({ focus, onFocus }) {
  const options = [{ key: 'all', label: 'All Cohorts' }, ...COHORT_ORDER.map((c) => ({ key: c, label: c }))]
  return (
    <div role="radiogroup" aria-label="Cohort focus" className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const m = COHORT[o.key]
        const on = focus === o.key
        return (
          <Pill key={o.key} role="radio" aria-checked={on} active={on} activeClass={m?.pillOn} icon={m?.icon ?? Layers} onClick={() => onFocus(o.key)}>
            {o.label}
          </Pill>
        )
      })}
    </div>
  )
}

function CopyId({ value }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        } catch {
          /* clipboard unavailable */
        }
      }}
      className="inline-flex items-center gap-1 rounded-md bg-zinc-950/70 px-2 py-1 font-mono text-[11px] text-zinc-300 ring-1 ring-inset ring-zinc-700 hover:text-white"
      title={value}
      aria-label={`Copy datapack id ${value}`}
    >
      {shortId(value)}
      {done ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-zinc-500" />}
    </button>
  )
}

function ChannelTag({ name }) {
  const m = CHANNEL[name] ?? CHANNEL_FALLBACK
  const Icon = m.icon
  return (
    <span className={cx('inline-flex items-center gap-1 text-sm font-medium', m.text)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {name}
    </span>
  )
}

function VerdictBadge({ verdict }) {
  const v = VERDICT[verdict] ?? { label: verdict ?? 'n/a', cls: VERDICT.hold.cls }
  return <Badge className={v.cls}>{v.label}</Badge>
}

function CohortHeader({ cohort, label, right }) {
  const m = COHORT[cohort] ?? COHORT_FALLBACK
  const Icon = m.icon
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <span className={cx('flex h-8 w-8 items-center justify-center rounded-lg ring-1 ring-inset', m.soft)}>
          <Icon className={cx('h-4 w-4', m.text)} aria-hidden />
        </span>
        <div>
          <div className="text-sm font-semibold text-zinc-100">{label}</div>
          <div className="font-mono text-[11px] text-zinc-500">{cohort}</div>
        </div>
      </div>
      {right}
    </div>
  )
}

function Warnings({ items }) {
  if (!items?.length) return null
  return (
    <div className="flex flex-col gap-2">
      {items.map((w, i) => (
        <div key={i} className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{w}</span>
        </div>
      ))}
    </div>
  )
}

function AgentTimings({ agents }) {
  if (!agents?.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {agents.map((a) => (
        <Badge key={a.agent} className={SCOPE[a.scope]?.cls ?? SCOPE.brand_kit.cls}>
          <Lock className="h-3 w-3" aria-hidden />
          {a.agent} · {a.scope} · {fmtInt(a.ms)} ms
        </Badge>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Header + governed datapack isolation                                */
/* ------------------------------------------------------------------ */
function Header({ status, online }) {
  const leaks = status?.leaks_blocked ?? 0
  const ollama = status?.ollama
  return (
    <header>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-cyan-400 shadow-lg shadow-violet-950/50">
            <Sparkles className="h-5 w-5 text-zinc-950" aria-hidden />
          </div>
          <div>
            <h1 className="text-[15px] font-semibold leading-tight tracking-tight text-white">AeroFlask Campaign Studio</h1>
            <p className="hidden text-[11px] text-zinc-500 sm:block">ContextCon Challenge 04 · Campaigns That Know the Customer</p>
          </div>
        </div>
        <div className="-mx-1 flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto px-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
          {online ? (
            <Badge className="bg-emerald-400/10 text-emerald-300 ring-emerald-400/30"><Wifi className="h-3 w-3" aria-hidden />Backend online</Badge>
          ) : (
            <Badge className="bg-rose-400/10 text-rose-300 ring-rose-400/30"><WifiOff className="h-3 w-3" aria-hidden />Backend offline</Badge>
          )}
          {status && !status.meko?.api_key_configured && (
            <Badge className="bg-amber-400/10 text-amber-300 ring-amber-400/30" title="Set MEKO_API_KEY in backend/.env">
              <AlertTriangle className="h-3 w-3" aria-hidden />No MEKO_API_KEY
            </Badge>
          )}
          {ollama && (
            <Badge
              className={ollama.available ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' : 'bg-zinc-400/10 text-zinc-300 ring-zinc-400/30'}
              title={ollama.reason}
            >
              <Cpu className="h-3 w-3" aria-hidden />
              {ollama.available ? `Ollama · ${ollama.model}` : 'Ollama off · fallback copy'}
            </Badge>
          )}
          <Badge
            className={cx('max-sm:order-first', leaks === 0 ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' : 'bg-amber-400/10 text-amber-300 ring-amber-400/30')}
            title="Cross-datapack results the client dropped before any agent saw them"
          >
            {leaks === 0 ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> : <ShieldAlert className="h-3.5 w-3.5" aria-hidden />}
            Leaks Blocked
            <span className="rounded bg-black/30 px-1.5 font-mono text-[11px]">{leaks}</span>
          </Badge>
        </div>
      </div>
    </header>
  )
}

function DatapackCard({ name, info, scope, blurb }) {
  const m = SCOPE[scope]
  return (
    <Card className="flex-1 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className={cx('h-4 w-4', scope === 'brand_kit' ? 'text-violet-300' : 'text-cyan-300')} aria-hidden />
          <span className="font-mono text-sm font-semibold text-zinc-100">{name}</span>
        </div>
        {info?.id ? <CopyId value={info.id} /> : <span className="text-xs text-zinc-600">loading…</span>}
      </div>
      <p className="mt-2 text-xs text-zinc-500">{blurb}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(info?.agents ?? []).map((a) => (
          <Badge key={a} className={m.cls}>
            <Lock className="h-3 w-3" aria-hidden />
            {a}
          </Badge>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-zinc-800 pt-2 text-xs text-zinc-500">
        <span>Results dropped for wrong datapack</span>
        <span className="font-mono text-zinc-300">{info?.leaks_blocked ?? 0}</span>
      </div>
    </Card>
  )
}

function IsolationPanel({ status }) {
  const dp = status?.datapacks
  const leaks = status?.leaks_blocked ?? 0
  return (
    <section aria-label="Governed datapack isolation">
      <SectionTitle icon={ShieldCheck}>Governed Datapack Isolation</SectionTitle>
      <div className="flex flex-col items-stretch gap-3 lg:flex-row">
        <DatapackCard
          name="customer_crm"
          scope="customer_crm"
          info={dp?.customer_crm}
          blurb="Raw synthetic profiles. Only SegmentationAgent can read them; nothing else gets a client for this datapack."
        />
        <div className="flex flex-row items-center justify-center gap-3 px-2 lg:w-52 lg:flex-col">
          <div className="hidden h-px flex-1 bg-gradient-to-r from-cyan-400/40 to-violet-400/40 lg:block lg:h-auto lg:w-px" />
          <div
            className={cx(
              'flex flex-col items-center gap-1 rounded-xl border px-3 py-2 text-center',
              leaks === 0 ? 'border-emerald-500/30 bg-emerald-500/5' : 'border-amber-500/40 bg-amber-500/10',
            )}
          >
            {leaks === 0 ? <ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden /> : <ShieldAlert className="h-5 w-5 text-amber-300" aria-hidden />}
            <div className="text-[11px] font-medium uppercase tracking-wide text-zinc-300">Boundary</div>
            <div className="text-[11px] leading-snug text-zinc-500">Only anonymized segment briefs cross: no IDs, names, emails or phones.</div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-zinc-600 lg:rotate-90" aria-hidden />
        </div>
        <DatapackCard
          name="brand_kit"
          scope="brand_kit"
          info={dp?.brand_kit}
          blurb="Brand rules and promoted Cycle 1 learnings. The client refuses writes that look like customer data."
        />
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Pipeline controls                                                   */
/* ------------------------------------------------------------------ */
function nextStep(p) {
  if (!p?.cycle1) return { key: 'cycle1', label: 'Run Cycle 1' }
  if (!p.learned) return { key: 'analyze', label: 'Analyze & learn' }
  if (!p.cycle2) return { key: 'cycle2', label: 'Run Cycle 2' }
  return null
}

function PipelineBar({ pipeline, loading, onRun, online, recent = [], onOpenAudit }) {
  const elapsed = useElapsed(Boolean(loading))
  const p = pipeline ?? { cycle1: false, learned: false, cycle2: false }
  const up = nextStep(p)
  const steps = [
    { key: 'cycle1', n: 1, title: 'Cycle 1 baseline', desc: 'Segmentation → Creative → Channel', icon: Play, done: p.cycle1, enabled: true, cta: p.cycle1 ? 'Re-run Cycle 1' : 'Run Cycle 1' },
    { key: 'analyze', n: 2, title: 'Analyze & learn', desc: 'Analyst scores simulated metrics, writes and promotes learnings to brand_kit', icon: Brain, done: p.learned, enabled: p.cycle1, cta: p.learned ? 'Analyze again' : 'Analyze & learn' },
    { key: 'cycle2', n: 3, title: 'Cycle 2 adapted', desc: 'Retrieves the learnings from Meko and adapts copy, offers and channels', icon: GitCompare, done: p.cycle2, enabled: p.cycle1, cta: p.cycle2 ? 'Re-run Cycle 2' : 'Run Cycle 2' },
  ]
  return (
    <section aria-label="Campaign pipeline">
      <SectionTitle
        icon={Activity}
        aside={loading ? (
          <span className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Running · {elapsed}s
          </span>
        ) : null}
      >
        Pipeline
      </SectionTitle>
      <div className="grid gap-3 md:grid-cols-3">
        {steps.map((s) => {
          const Icon = s.icon
          const running = loading === s.key
          const disabled = !online || Boolean(loading) || !s.enabled
          const isNext = up?.key === s.key
          return (
            <Card key={s.key} className={cx('flex flex-col gap-3 p-4 transition', s.done && 'border-emerald-500/30', isNext && 'border-violet-500/50 shadow-violet-950/40')}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className={cx('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', s.done ? 'bg-emerald-400/15 text-emerald-300' : isNext ? 'bg-violet-500/20 text-violet-200' : 'bg-zinc-800 text-zinc-400')}>
                    {s.done ? <Check className="h-4 w-4" aria-hidden /> : s.n}
                  </span>
                  <div className="text-sm font-semibold text-zinc-100">{s.title}</div>
                </div>
                {isNext && !loading ? <Badge className="bg-violet-500/15 text-violet-200 ring-violet-400/40">Up next</Badge> : <Icon className="h-4 w-4 text-zinc-600" aria-hidden />}
              </div>
              <p className="flex-1 text-xs text-zinc-500">{s.desc}</p>
              <PrimaryButton disabled={disabled} onClick={() => onRun(s.key)} className={s.done && !isNext ? 'from-zinc-700 to-zinc-800 shadow-none hover:from-zinc-600 hover:to-zinc-700' : ''}>
                {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                {running ? 'Running…' : s.cta}
              </PrimaryButton>
              {s.key === 'cycle2' && p.cycle1 && !p.learned && (
                <p className="text-[11px] text-amber-300/80">No promoted learnings yet. Cycle 2 would repeat the baseline.</p>
              )}
            </Card>
          )
        })}
      </div>

      <Card className="mt-3 p-3">
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
            <span className={cx('h-2 w-2 rounded-full', loading ? 'animate-pulse bg-emerald-400' : 'bg-zinc-600')} />
            Live Meko activity
          </span>
          {onOpenAudit && (
            <button type="button" onClick={onOpenAudit} className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-300 hover:text-violet-100">
              Open audit stream <ArrowRight className="h-3 w-3" aria-hidden />
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <p className="px-1 py-2 text-xs text-zinc-600">No Meko calls yet. They stream in here as soon as a step runs.</p>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {recent.map((r, i) => (
              <li key={`${r.ts}-${r.tool}-${i}`} className="flex items-center gap-3 px-1 py-1.5 text-xs">
                <span className="w-16 font-mono text-zinc-500">{r.ts}</span>
                <Badge className={SCOPE[r.scope]?.cls ?? SCOPE.brand_kit.cls}>{r.scope}</Badge>
                <span className={cx('rounded px-1.5 py-0.5 font-mono', TOOL[r.tool] ?? TOOL.conversation_create)}>{r.tool}</span>
                <span className="ml-auto flex items-center gap-2">
                  <span className="font-mono tabular-nums text-zinc-400">{fmtInt(r.ms)} ms</span>
                  {r.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-label="ok" /> : <XCircle className="h-3.5 w-3.5 text-rose-400" aria-label="error" />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Cycle 1                                                             */
/* ------------------------------------------------------------------ */
function BrandRulesCard({ rules, llm }) {
  if (!rules) return null
  const [lo, hi] = rules.headline_words ?? [4, 6]
  const src =
    rules.source === 'meko'
      ? { cls: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30', text: 'Retrieved from brand_kit' }
      : rules.source === 'meko+defaults'
        ? { cls: 'bg-amber-400/10 text-amber-300 ring-amber-400/30', text: `Partly defaults: ${rules.missing.join(', ')}` }
        : { cls: 'bg-rose-400/10 text-rose-300 ring-rose-400/30', text: 'Defaults only: Meko returned no rules' }
  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
          <Lock className="h-4 w-4 text-violet-300" aria-hidden /> Brand rules in force
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge className={src.cls}>{src.text}</Badge>
          <Badge className="bg-zinc-400/10 text-zinc-300 ring-zinc-400/30">
            <Cpu className="h-3 w-3" aria-hidden />
            {llm?.available ? `Copy via Ollama ${llm.model}` : `Deterministic copy (${llm?.reason ?? 'no LLM'})`}
          </Badge>
        </div>
      </div>
      <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="mb-1 text-zinc-500">Voice</div>
          <div className="text-zinc-200">{rules.voice}</div>
        </div>
        <div>
          <div className="mb-1 text-zinc-500">Banned phrases</div>
          <div className="flex flex-wrap gap-1">
            {rules.banned_phrases.map((b) => (
              <span key={b} className="rounded bg-rose-400/10 px-1.5 py-0.5 text-rose-300">{b}</span>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 text-zinc-500">Approved CTAs</div>
          <div className="flex flex-wrap gap-1">
            {rules.approved_ctas.map((c) => (
              <span key={c} className="rounded bg-emerald-400/10 px-1.5 py-0.5 text-emerald-300">{c}</span>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 text-zinc-500">Limits</div>
          <div className="text-zinc-200">
            Win-back discount ≤ {rules.max_winback_discount_pct}% · headline {lo}-{hi} words · VIPs get perks, not discounts
          </div>
        </div>
      </div>
    </Card>
  )
}

function SegmentCard({ seg }) {
  const m = COHORT[seg.cohort] ?? COHORT_FALLBACK
  const mix = Object.entries(seg.channel_mix)
  return (
    <Card className="flex flex-col gap-3 p-4">
      <CohortHeader
        cohort={seg.cohort}
        label={seg.label}
        right={<Badge className="bg-zinc-400/10 text-zinc-300 ring-zinc-400/30"><Users className="h-3 w-3" aria-hidden />n = {seg.size}</Badge>}
      />
      <p className="min-h-[2rem] text-xs text-zinc-500">{seg.traits || 'No trait summary returned.'}</p>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Avg orders" value={seg.avg_orders} />
        <Stat label="Avg LTV" value={fmtMoney(seg.avg_ltv_usd)} />
        <Stat label="AOV" value={fmtMoney2(seg.avg_order_value_usd)} />
        <Stat
          label="Days since order"
          value={Math.round(seg.avg_days_since_last_order)}
          sub={`range ${seg.days_since_last_order_range[0]}-${seg.days_since_last_order_range[1]}`}
        />
      </div>
      <div>
        <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Preferred channel</div>
        <div className="flex h-2 overflow-hidden rounded-full bg-zinc-800" role="img" aria-label={mix.map(([c, p]) => `${c} ${p}%`).join(', ')}>
          {mix.map(([c, p]) => (
            <div key={c} className={(CHANNEL[c] ?? CHANNEL_FALLBACK).bar} style={{ width: `${p}%` }} />
          ))}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {mix.map(([c, p]) => (
            <span key={c} className={(CHANNEL[c] ?? CHANNEL_FALLBACK).text}>{c} {p}%</span>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Top products</div>
        <ul className="space-y-0.5 text-xs text-zinc-300">
          {seg.top_products.map((p) => (
            <li key={p} className="flex items-center gap-1.5">
              <span className={cx('h-1 w-1 rounded-full', m.bar)} />{p}
            </li>
          ))}
        </ul>
      </div>
      <Badge className="self-start bg-emerald-400/10 text-emerald-300 ring-emerald-400/30">
        <ShieldCheck className="h-3 w-3" aria-hidden />Anonymized brief
      </Badge>
    </Card>
  )
}

function ComplianceList({ items }) {
  const passed = items.filter((i) => i.ok).length
  const all = passed === items.length
  return (
    <details className="group rounded-lg bg-zinc-950/60 px-3 py-2 text-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-zinc-300">
        <span className="flex items-center gap-1.5">
          {all ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden /> : <XCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden />}
          {passed}/{items.length} brand checks passed
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-zinc-500 transition group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="mt-2 space-y-1">
        {items.map((i) => (
          <li key={i.rule} className="flex items-center gap-1.5 text-zinc-400">
            {i.ok ? <Check className="h-3 w-3 text-emerald-400" aria-hidden /> : <XCircle className="h-3 w-3 text-rose-400" aria-hidden />}
            {i.rule}
          </li>
        ))}
      </ul>
    </details>
  )
}

function CreativeColumn({ a }) {
  const v = a.visual_direction
  const llm = a.copy_source.startsWith('ollama')
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
        <Palette className="h-3.5 w-3.5" aria-hidden /> Creative
        <Badge className={llm ? 'bg-sky-400/10 text-sky-300 ring-sky-400/30' : 'bg-zinc-400/10 text-zinc-400 ring-zinc-400/30'} title={a.copy_source}>
          {llm ? a.copy_source : 'deterministic'}
        </Badge>
        <Badge className="bg-zinc-400/10 text-zinc-400 ring-zinc-400/30">{a.angle}</Badge>
      </div>
      <div className="rounded-lg bg-zinc-950/60 p-3">
        <div className="text-lg font-semibold leading-snug text-white">{a.headline}</div>
        <p className="mt-1.5 text-sm text-zinc-400">{a.body}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-zinc-950">{a.cta}</span>
          <Badge className="bg-violet-400/10 text-violet-300 ring-violet-400/30">{offerLabel(a.offer)}</Badge>
        </div>
      </div>
      {a.proof_slot && (
        <div className="flex items-start gap-2 rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-200">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{a.proof_slot}
        </div>
      )}
      <div className="rounded-lg bg-zinc-950/60 p-3 text-xs">
        <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Visual direction</div>
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          <Badge className="bg-amber-400/10 text-amber-300 ring-amber-400/30">{v.scene}</Badge>
          <Badge className="bg-zinc-400/10 text-zinc-300 ring-zinc-400/30">{v.lighting}</Badge>
        </div>
        <p className="text-zinc-400">{v.description}</p>
        <p className="mt-1 text-zinc-500">Palette: {v.palette}</p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {v.props.map((p) => (
            <span key={p} className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">{p}</span>
          ))}
        </div>
      </div>
      <ComplianceList items={a.compliance} />
      {a.notes.map((n, i) => (
        <p key={i} className="text-xs text-zinc-500">• {n}</p>
      ))}
    </div>
  )
}

function ChannelColumn({ p }) {
  const channels = [p.primary, p.secondary].filter(Boolean)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
        <Megaphone className="h-3.5 w-3.5" aria-hidden /> Channel plan
      </div>
      <div className="space-y-2">
        {channels.map((ch, idx) => {
          const split = p.budget_split[ch] ?? 0
          const m = CHANNEL[ch] ?? CHANNEL_FALLBACK
          return (
            <div key={ch} className="rounded-lg bg-zinc-950/60 p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ChannelTag name={ch} />
                  <Badge className="bg-zinc-400/10 text-zinc-400 ring-zinc-400/30">{idx === 0 ? 'primary' : 'secondary'}</Badge>
                </div>
                <span className="font-mono text-xs text-zinc-300">{split}% budget</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div className={cx('h-full rounded-full', m.bar)} style={{ width: `${split}%` }} />
              </div>
              <div className="mt-2 space-y-0.5 text-xs text-zinc-400">
                <div>{p.formats[ch]}</div>
                <div className="flex items-center gap-1 text-zinc-500"><Clock className="h-3 w-3" aria-hidden />{p.send_windows[ch]}</div>
              </div>
            </div>
          )
        })}
        {!p.secondary && <p className="text-xs text-zinc-500">Single-channel plan: budget concentrated on {p.primary}.</p>}
      </div>
      <div className="rounded-lg bg-zinc-950/60 p-3 text-xs">
        <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Decision rationale</div>
        <ul className="space-y-1.5 text-zinc-400">
          {p.rationale.map((r, i) => (
            <li key={i} className="flex gap-1.5"><ArrowRight className="mt-0.5 h-3 w-3 shrink-0 text-zinc-600" aria-hidden />{r}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function CampaignCard({ asset, plan }) {
  const m = COHORT[asset.cohort] ?? COHORT_FALLBACK
  return (
    <Card className={cx('p-4 ring-1 ring-inset', m.soft)}>
      <CohortHeader cohort={asset.cohort} label={asset.label} />
      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        <CreativeColumn a={asset} />
        {plan && <ChannelColumn p={plan} />}
      </div>
    </Card>
  )
}

function Cycle1View({ data, onRun, canRun, busy, focus, onFocus }) {
  if (!data) {
    if (busy) return <SkeletonBlocks />
    return (
      <Empty
        icon={Users}
        title="No Cycle 1 campaign yet"
        text="Run Cycle 1 to segment the synthetic CRM, write brand-compliant creative and plan channels."
        action={<PrimaryButton disabled={!canRun} onClick={onRun}>Run Cycle 1</PrimaryButton>}
      />
    )
  }
  const creative = byCohort(data.creative)
  const channels = byCohort(data.channels)
  const vis = (c) => focus === 'all' || focus === c
  const cohorts = COHORT_ORDER.filter((c) => creative[c])
  const shown = cohorts.filter(vis)
  return (
    <div className="flex flex-col gap-5">
      <AgentTimings agents={data.agents} />
      <Warnings items={data.warnings} />
      <FocusNote focus={focus} onFocus={onFocus} shown={shown.length} total={cohorts.length} />
      <BrandRulesCard rules={data.brand_rules} llm={data.llm} />
      <div>
        <SectionTitle icon={Users}>Segments (anonymized)</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-3">
          {data.segments.map((s) => (
            <Dimmable key={s.cohort} dim={!vis(s.cohort)}><SegmentCard seg={s} /></Dimmable>
          ))}
        </div>
      </div>
      <div>
        <SectionTitle icon={Megaphone}>Campaign assets and channel plan</SectionTitle>
        <div className="flex flex-col gap-4">
          {shown.length === 0 && <p className="text-sm text-zinc-500">No campaign assets for this cohort in this run.</p>}
          {shown.map((c) => (
            <CampaignCard key={c} asset={creative[c]} plan={channels[c]} />
          ))}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Analytics + learning writeback                                      */
/* ------------------------------------------------------------------ */
function roasClass(roas, t) {
  if (roas >= t.scale_roas) return 'text-emerald-300'
  if (roas >= t.target_roas) return 'text-sky-300'
  if (roas >= t.floor_roas) return 'text-amber-300'
  return 'text-rose-300'
}

function MetricsTable({ rows, t }) {
  const maxRoas = Math.max(...rows.map((r) => r.roas), 1)
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-xs">
        <thead className="text-[11px] uppercase tracking-wide text-zinc-500">
          <tr>
            <th className="py-1.5 pr-3 font-medium">Channel</th>
            <th className="px-2 font-medium">Impr.</th>
            <th className="px-2 font-medium">Clicks</th>
            <th className="px-2 font-medium">Conv.</th>
            <th className="px-2 font-medium">Spend</th>
            <th className="px-2 font-medium">Revenue</th>
            <th className="px-2 font-medium">CTR</th>
            <th className="px-2 font-medium">CVR</th>
            <th className="pl-2 font-medium">ROAS</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800 text-zinc-300">
          {rows.map((r) => (
            <tr key={`${r.cohort}-${r.channel}`}>
              <td className="py-2 pr-3"><ChannelTag name={r.channel} /> <span className="text-zinc-600">{r.role}</span></td>
              <td className="px-2 font-mono">{fmtInt(r.impressions)}</td>
              <td className="px-2 font-mono">{fmtInt(r.clicks)}</td>
              <td className="px-2 font-mono">{fmtInt(r.conversions)}</td>
              <td className="px-2 font-mono">{fmtMoney(r.spend_usd)}</td>
              <td className="px-2 font-mono">{fmtMoney(r.revenue_usd)}</td>
              <td className="px-2 font-mono">{fmtPct(r.ctr)}</td>
              <td className="px-2 font-mono">{fmtPct(r.cvr)}</td>
              <td className="pl-2">
                <div className="flex items-center gap-2">
                  <span className={cx('w-9 font-mono font-semibold', roasClass(r.roas, t))}>{r.roas.toFixed(1)}x</span>
                  <div className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full rounded-full bg-current" style={{ width: `${(r.roas / maxRoas) * 100}%` }} />
                  </div>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function LearningCard({ l }) {
  const meta = COHORT[l.cohort] ?? COHORT_FALLBACK
  return (
    <Card className="flex flex-col gap-3 p-4">
      <CohortHeader cohort={l.cohort} label={l.cohort.replace(/_/g, ' ')} right={<VerdictBadge verdict={l.verdict} />} />
      <p className="text-sm text-zinc-300">{l.finding}</p>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <Stat label="Lead channel" value={<ChannelTag name={l.winning_channel} />} />
        <Stat label="Drop channel" value={l.drop_channel ? <ChannelTag name={l.drop_channel} /> : <span className="text-zinc-500">none</span>} />
        <Stat label="Next angle" value={<span className="text-sm">{l.copy_angle}</span>} />
        <Stat label="Next CTA" value={<span className="text-sm">{l.cta}</span>} />
      </div>
      <div className="rounded-lg bg-zinc-950/60 px-3 py-2 text-xs text-zinc-400">
        <span className="text-zinc-500">Next offer: </span>{offerLabel(l.offer)}
      </div>
      <div className="space-y-0.5 border-t border-zinc-800 pt-2 text-[11px] text-zinc-500">
        {l.evidence.channels.map((c) => (
          <div key={c.channel} className="flex justify-between">
            <span>{c.channel}</span>
            <span className="font-mono">CTR {fmtPct(c.ctr)} · CVR {fmtPct(c.cvr)} · ROAS {c.roas.toFixed(1)}</span>
          </div>
        ))}
      </div>
      <span className={cx('h-0.5 w-full rounded-full', meta.bar)} />
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* What-if rule simulator (client-side only; no API calls, no writes)  */
/* ------------------------------------------------------------------ */
const CHANNEL_NAMES = ['Instagram', 'Facebook', 'Email']
const OFFER_CHOICES = [
  { key: 'none', label: 'No discount', type: 'none', pct: null },
  { key: 'early_access', label: 'Early access', type: 'early_access', pct: null },
  { key: 'winback_pct', label: 'Win-back 15%', type: 'winback_pct', pct: 15 },
]
const PRESETS = [
  { key: 'scale', label: 'High ROAS Scale', blurb: 'Both channels return strong ROAS, so the winner gets more budget.', offerType: 'early_access', offerPct: null,
    primary: { channel: 'Instagram', ctr: 7.2, cvr: 10.5, roas: 8.1 }, secondary: { channel: 'Email', ctr: 5.4, cvr: 9.8, roas: 7.0 } },
  { key: 'cvr', label: 'Low CVR Fix', blurb: 'Clicks are healthy but few clickers convert.', offerType: 'none', offerPct: null,
    primary: { channel: 'Instagram', ctr: 3.1, cvr: 1.2, roas: 1.3 }, secondary: { channel: 'Facebook', ctr: 1.8, cvr: 1.9, roas: 1.7 } },
  { key: 'margin', label: 'Margin Squeeze', blurb: 'A flat win-back discount keeps ROAS under target.', offerType: 'winback_pct', offerPct: 15,
    primary: { channel: 'Email', ctr: 4.1, cvr: 3.0, roas: 2.4 }, secondary: { channel: 'Facebook', ctr: 2.2, cvr: 1.1, roas: 0.9 } },
  { key: 'drop', label: 'Dead Channel Drop', blurb: 'One channel returns less than $1 per $1 spent.', offerType: 'none', offerPct: null,
    primary: { channel: 'Instagram', ctr: 4.5, cvr: 3.2, roas: 4.6 }, secondary: { channel: 'Facebook', ctr: 1.1, cvr: 0.6, roas: 0.7 } },
  { key: 'hold', label: 'Steady Hold', blurb: 'Nothing crosses a threshold, so the plan holds.', offerType: 'none', offerPct: null,
    primary: { channel: 'Email', ctr: 3.4, cvr: 3.1, roas: 3.3 }, secondary: { channel: 'Instagram', ctr: 3.0, cvr: 2.6, roas: 3.1 } },
]

const presetState = (p) => ({
  source: `preset:${p.key}`, cohort: null, offerType: p.offerType, offerPct: p.offerPct,
  primary: { ...p.primary }, secondary: p.secondary ? { ...p.secondary } : null,
})

function realState(metrics, offers, cohort) {
  const rows = metrics.filter((m) => m.cohort === cohort)
  const primary = rows.find((r) => r.role === 'primary') ?? rows[0]
  const secondary = rows.find((r) => r.role === 'secondary') ?? null
  const toRow = (r) => ({ channel: r.channel, ctr: +(r.ctr * 100).toFixed(4), cvr: +(r.cvr * 100).toFixed(4), roas: r.roas })
  const o = offers?.[cohort]
  return {
    source: `real:${cohort}`, cohort, offerType: o?.type ?? 'none', offerPct: o?.pct ?? null,
    primary: toRow(primary), secondary: secondary ? toRow(secondary) : null,
  }
}

function Slider({ label, ariaLabel, value, min, max, step, onChange, format }) {
  return (
    <label className="block">
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-zinc-500">{label}</span>
        <span className="font-mono tabular-nums text-zinc-200">{format(value)}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value} aria-label={ariaLabel}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-zinc-800 accent-violet-400"
      />
    </label>
  )
}

function ChannelInputs({ title, row, taken, onChange, onRemove }) {
  return (
    <div className="rounded-xl bg-zinc-950/50 p-3 ring-1 ring-inset ring-white/5">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{title}</span>
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-[11px] text-zinc-500 hover:text-zinc-200">Remove</button>
        )}
      </div>
      <div role="radiogroup" aria-label={`${title} channel`} className="mb-3 flex flex-wrap gap-1.5">
        {CHANNEL_NAMES.map((ch) => {
          const on = row.channel === ch
          const blocked = !on && taken === ch
          return (
            <Pill key={ch} role="radio" aria-checked={on} active={on} icon={(CHANNEL[ch] ?? CHANNEL_FALLBACK).icon}
              disabled={blocked} className={blocked ? 'cursor-not-allowed opacity-40' : ''} onClick={() => onChange({ channel: ch })}>
              {ch}
            </Pill>
          )
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Slider label="CTR" ariaLabel={`${title} CTR`} value={row.ctr} min={0} max={10} step={0.1} format={(v) => `${Number(v).toFixed(1)}%`} onChange={(v) => onChange({ ctr: v })} />
        <Slider label="CVR" ariaLabel={`${title} CVR`} value={row.cvr} min={0} max={12} step={0.1} format={(v) => `${Number(v).toFixed(1)}%`} onChange={(v) => onChange({ cvr: v })} />
        <Slider label="ROAS" ariaLabel={`${title} ROAS`} value={row.roas} min={0} max={10} step={0.1} format={(v) => `${Number(v).toFixed(1)}x`} onChange={(v) => onChange({ roas: v })} />
      </div>
    </div>
  )
}

function RuleState({ state }) {
  if (state === 'matched') return <Badge className="bg-emerald-400/10 text-emerald-300 ring-emerald-400/30">Matched</Badge>
  if (state === 'miss') return <Badge className="bg-zinc-400/10 text-zinc-400 ring-zinc-400/30">Not matched</Badge>
  return <Badge className="bg-zinc-400/5 text-zinc-600 ring-zinc-700/50">Not reached</Badge>
}

function WhatIf({ analysis, offers, focus, thresholds }) {
  const t = { ...RULE_DEFAULTS, ...(thresholds ?? {}) }
  const [wi, setWi] = useState(() => presetState(PRESETS[0]))
  const metrics = Array.isArray(analysis?.metrics) ? analysis.metrics : []
  const realCohorts = COHORT_ORDER.filter((c) => metrics.some((m) => m.cohort === c))
  const ctxCohort = wi.cohort ?? (focus !== 'all' ? focus : null)

  const rows = [wi.primary, wi.secondary].filter(Boolean).map((r) => ({ channel: r.channel, ctr: r.ctr / 100, cvr: r.cvr / 100, roas: r.roas }))
  const result = evaluateRules({ rows, offerType: wi.offerType, offerPct: wi.offerPct, cohort: ctxCohort, thresholds: t })

  const live = wi.source.startsWith('real:') ? (analysis?.learnings ?? []).find((l) => l.cohort === wi.cohort) : null
  const compare = live
    ? [
        ['Verdict', live.verdict === result.verdict],
        ['Lead channel', live.winning_channel === result.lead],
        ['Dropped channel', (live.drop_channel ?? null) === (result.drop ?? null)],
        ['Next offer', live.offer?.type === result.offer.type && (live.offer?.pct ?? null) === (result.offer.pct ?? null)],
        ['Copy angle', live.copy_angle === result.angle],
        ['CTA', live.cta === result.cta],
      ]
    : null
  const allMatch = compare ? compare.every(([, ok]) => ok) : false

  const setRow = (which, patch) => setWi((w) => ({ ...w, source: 'custom', [which]: { ...w[which], ...patch } }))
  const addSecondary = () => setWi((w) => ({ ...w, source: 'custom', secondary: { channel: CHANNEL_NAMES.find((c) => c !== w.primary.channel), ctr: 2, cvr: 2, roas: 2 } }))
  const ctxMeta = COHORT[ctxCohort]

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <FlaskConical className="h-4 w-4 text-violet-300" aria-hidden /> What-if rule simulator
          </div>
          <p className="mt-1 max-w-2xl text-xs text-zinc-500">
            Move the metrics and watch the Analyst's transparent rules decide. This runs in your browser with the same thresholds as the backend: it makes no API calls and writes nothing to Meko.
          </p>
        </div>
        <Badge className="bg-sky-400/10 text-sky-300 ring-sky-400/30"><Info className="h-3 w-3" aria-hidden />Preview only</Badge>
      </div>

      <div role="group" aria-label="Scenario presets" className="mt-4 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <Pill key={p.key} active={wi.source === `preset:${p.key}`} title={p.blurb} onClick={() => setWi(presetState(p))}>
            {p.label}
          </Pill>
        ))}
        {realCohorts.map((c) => (
          <Pill key={c} active={wi.source === `real:${c}`} activeClass={(COHORT[c] ?? COHORT_FALLBACK).pillOn} icon={(COHORT[c] ?? COHORT_FALLBACK).icon}
            title="Load the real simulated Cycle 1 metrics for this cohort" onClick={() => setWi(realState(metrics, offers, c))}>
            Real · {c}
          </Pill>
        ))}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <div className="flex flex-col gap-3">
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Current offer</div>
            <div role="radiogroup" aria-label="Current offer" className="flex flex-wrap gap-1.5">
              {OFFER_CHOICES.map((o) => (
                <Pill key={o.key} role="radio" aria-checked={wi.offerType === o.type} active={wi.offerType === o.type}
                  onClick={() => setWi((w) => ({ ...w, source: 'custom', offerType: o.type, offerPct: o.pct }))}>
                  {o.label}
                </Pill>
              ))}
            </div>
          </div>
          <ChannelInputs title="Primary" row={wi.primary} taken={wi.secondary?.channel} onChange={(p) => setRow('primary', p)} />
          {wi.secondary ? (
            <ChannelInputs title="Secondary" row={wi.secondary} taken={wi.primary.channel} onChange={(p) => setRow('secondary', p)}
              onRemove={() => setWi((w) => ({ ...w, source: 'custom', secondary: null }))} />
          ) : (
            <Pill onClick={addSecondary} icon={Megaphone} className="self-start">Add a second channel</Pill>
          )}
        </div>

        <div className="flex flex-col gap-3" aria-live="polite">
          <div className="rounded-xl bg-zinc-950/50 p-4 ring-1 ring-inset ring-white/5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Analyst verdict</span>
                <VerdictBadge verdict={result.verdict} />
              </div>
              {ctxMeta ? (
                <Badge className={ctxMeta.soft + ' ' + ctxMeta.text} title="Cohort context sets the baseline angle and CTA">{ctxCohort}</Badge>
              ) : (
                <Badge className="bg-zinc-400/10 text-zinc-400 ring-zinc-400/30" title="Pick a cohort focus pill or a Real preset to add cohort context">No cohort context</Badge>
              )}
            </div>
            <p className="mt-2 text-sm text-zinc-300">{result.finding}</p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <Stat label="Lead channel" value={<ChannelTag name={result.lead} />} />
              <Stat label="Drop channel" value={result.drop ? <ChannelTag name={result.drop} /> : <span className="text-sm text-zinc-500">none</span>} />
              <Stat label="Next angle" value={<span className="text-sm">{ANGLE_LABEL[result.angle] ?? 'Keep current angle'}</span>} />
              <Stat label="Next CTA" value={<span className="text-sm">{result.cta ?? 'Keep current CTA'}</span>} />
            </div>
            <div className="mt-2 rounded-lg bg-zinc-900/70 px-3 py-2 text-xs text-zinc-400">
              <span className="text-zinc-500">Next offer: </span>{offerLabel(result.offer)}
            </div>
            <div className="mt-3">
              <div className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">Cycle 2 budget split</div>
              <div className="flex h-2 overflow-hidden rounded-full bg-zinc-800" role="img" aria-label={Object.entries(result.split).map(([c, p]) => `${c} ${p}%`).join(', ')}>
                {Object.entries(result.split).map(([c, p]) => (
                  <div key={c} className={(CHANNEL[c] ?? CHANNEL_FALLBACK).bar} style={{ width: `${p}%` }} />
                ))}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
                {Object.entries(result.split).map(([c, p]) => (
                  <span key={c} className={(CHANNEL[c] ?? CHANNEL_FALLBACK).text}>{c} {p}%</span>
                ))}
              </div>
            </div>
            {result.governance && <p className="mt-2 text-[11px] text-amber-300/90">{result.governance}</p>}
          </div>

          {compare && (
            <div className={cx('rounded-xl px-3 py-2 text-xs ring-1 ring-inset', allMatch ? 'bg-emerald-500/5 text-emerald-200 ring-emerald-500/30' : 'bg-amber-500/5 text-amber-200 ring-amber-500/30')}>
              <div className="flex items-center gap-1.5 font-medium">
                {allMatch ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
                {allMatch ? 'Matches what the AnalystAgent wrote to Meko for this cohort' : 'Differs from the AnalystAgent output'}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] opacity-90">
                {compare.map(([name, ok]) => (
                  <span key={name} className="inline-flex items-center gap-1">
                    {ok ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}{name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Rule trace (first match wins)</span>
          <span className="text-[11px] text-zinc-600">
            Thresholds: scale ROAS ≥ {t.scale_roas} · CTR ≥ {pct1(t.min_ctr)} and CVR &lt; {pct1(t.low_cvr)} · target ROAS {t.target_roas} · drop &lt; {t.floor_roas}
          </span>
        </div>
        <ol className="grid gap-2 md:grid-cols-2">
          {result.trace.map((r) => (
            <li key={r.n} data-state={r.state}
              className={cx('rounded-xl border px-3 py-2.5', r.state === 'matched' ? 'border-emerald-500/40 bg-emerald-500/5' : r.state === 'miss' ? 'border-zinc-800 bg-zinc-950/40' : 'border-zinc-800/60 bg-zinc-950/20 opacity-60')}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm text-zinc-200">
                  <span className={cx('flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold', r.state === 'matched' ? 'bg-emerald-400/20 text-emerald-300' : 'bg-zinc-800 text-zinc-400')}>{r.n}</span>
                  {r.title}
                </div>
                <RuleState state={r.state} />
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {r.checks.map((c) => (
                  <span key={c.label} className={cx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]', c.ok ? 'bg-emerald-400/10 text-emerald-300' : 'bg-zinc-800 text-zinc-500')}>
                    {c.ok ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}{c.label}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
          <span>Channel drop check (ROAS &lt; {t.floor_roas}x):</span>
          {result.channelChecks.map((c) => (
            <span key={c.channel} className={cx('rounded px-1.5 py-0.5', c.dropped ? 'bg-rose-400/10 text-rose-300' : 'bg-zinc-800 text-zinc-400')}>
              {c.channel} {c.roas.toFixed(1)}x {c.dropped ? 'dropped' : 'kept'}
            </span>
          ))}
        </div>
      </div>
    </Card>
  )
}

function AnalyticsView({ data, onRun, canRun, busy, focus, onFocus, offers }) {
  const [sub, setSub] = useState('results')

  if (!data) {
    return (
      <div className="flex flex-col gap-5">
        {busy ? (
          <SkeletonBlocks />
        ) : (
          <Empty
            icon={BarChart3}
            title="No analysis yet"
            text="After Cycle 1, the AnalystAgent scores simulated campaign metrics and writes structured learnings back to brand_kit. You can already explore its rules below."
            action={<PrimaryButton disabled={!canRun} onClick={onRun}>Analyze &amp; learn</PrimaryButton>}
          />
        )}
        <WhatIf analysis={null} offers={offers} focus={focus} thresholds={null} />
      </div>
    )
  }

  const metrics = Array.isArray(data?.metrics) ? data.metrics : []
  if (!metrics.length) {
    return (
      <div className="flex flex-col gap-5">
        <Card className="p-4 text-sm text-zinc-400">
          No simulated metrics were returned. Run Cycle 1 so segments are generated first, then run Analyze &amp; learn again.
        </Card>
        <WhatIf analysis={data} offers={offers} focus={focus} thresholds={data.thresholds} />
      </div>
    )
  }

  const t = data.thresholds ?? RULE_DEFAULTS
  const vis = (c) => focus === 'all' || focus === c
  const scoped = metrics.filter((r) => vis(r.cohort))
  const spend = scoped.reduce((s, r) => s + (r.spend_usd ?? 0), 0)
  const revenue = scoped.reduce((s, r) => s + (r.revenue_usd ?? 0), 0)
  const best = scoped.length ? scoped.reduce((a, b) => ((b.roas ?? 0) > (a.roas ?? 0) ? b : a)) : null
  const metricsByCohort = metrics.reduce((acc, r) => ({ ...acc, [r.cohort]: [...(acc[r.cohort] ?? []), r] }), {})
  const learnings = byCohort(data.learnings)
  const withMetrics = COHORT_ORDER.filter((c) => metricsByCohort[c])
  const shown = withMetrics.filter(vis)

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Analytics views" className="flex flex-wrap gap-2">
        <Pill role="tab" aria-selected={sub === 'results'} active={sub === 'results'} icon={BarChart3} onClick={() => setSub('results')}>Results</Pill>
        <Pill role="tab" aria-selected={sub === 'whatif'} active={sub === 'whatif'} icon={FlaskConical} onClick={() => setSub('whatif')}>What-if rule simulator</Pill>
      </div>

      {sub === 'whatif' ? (
        <WhatIf analysis={data} offers={offers} focus={focus} thresholds={t} />
      ) : (
        <>
          <AgentTimings agents={data.agents} />
          <Warnings items={data.warnings} />
          <FocusNote focus={focus} onFocus={onFocus} shown={shown.length} total={withMetrics.length} />
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>Simulated metrics. These numbers come from a fixed scenario table with seeded jitter, not from real ad platforms.</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Simulated spend" value={fmtMoney(spend)} />
            <Stat label="Simulated revenue" value={fmtMoney(revenue)} />
            <Stat label="Blended ROAS" value={spend > 0 ? `${(revenue / spend).toFixed(1)}x` : '0.0x'} />
            <Stat
              label="Best channel"
              value={best ? <span className="text-sm">{best.channel} · {best.cohort.replace(/_/g, ' ')}</span> : <span className="text-sm text-zinc-500">none</span>}
              sub={best ? `${best.roas.toFixed(1)}x ROAS` : undefined}
            />
          </div>

          <div className="grid gap-4">
            {shown.length === 0 && <p className="text-sm text-zinc-500">No metrics for this cohort in this run.</p>}
            {shown.map((c) => (
              <Card key={c} className="p-4">
                <CohortHeader cohort={c} label={c.replace(/_/g, ' ')} right={learnings[c] && <VerdictBadge verdict={learnings[c].verdict} />} />
                <div className="mt-3"><MetricsTable rows={metricsByCohort[c]} t={t} /></div>
              </Card>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500">
            Decision rules: ROAS ≥ {t.scale_roas} scale · CTR ≥ {fmtPct(t.min_ctr)} with CVR &lt; {fmtPct(t.low_cvr)} fix conversion · ROAS &lt; {t.target_roas} on a discount fix offer economics · ROAS &lt; {t.floor_roas} drop the channel.{' '}
            <button type="button" onClick={() => setSub('whatif')} className="font-medium text-violet-300 hover:text-violet-100">Try these rules in the what-if simulator</button>
          </p>

          <div>
            <SectionTitle icon={Brain}>Learnings written to Meko</SectionTitle>
            <div className="grid gap-4 lg:grid-cols-3">
              {COHORT_ORDER.filter((c) => learnings[c]).map((c) => (
                <Dimmable key={c} dim={!vis(c)}><LearningCard l={learnings[c]} /></Dimmable>
              ))}
            </div>
          </div>

          <Card className="p-4">
            <SectionTitle icon={Database}>Meko writeback</SectionTitle>
            <ol className="grid gap-3 text-sm sm:grid-cols-3">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-400" aria-hidden />
                <div><div className="font-mono text-xs text-zinc-200">memory_add × {data.memory_ids.length}</div><div className="text-xs text-zinc-500">one structured learning per cohort, run {data.run}</div></div>
              </li>
              <li className="flex items-start gap-2">
                {data.promoted ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-400" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 text-rose-400" aria-hidden />}
                <div>
                  <div className="font-mono text-xs text-zinc-200">memory_promote</div>
                  <div className="text-xs text-zinc-500">{data.promoted ? `${data.promoted_ids.length} promoted to shared knowledge` : 'not promoted'}</div>
                </div>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-400" aria-hidden />
                <div><div className="font-mono text-xs text-zinc-200">add_message</div><div className="text-xs text-zinc-500">decision trace logged to brand_kit</div></div>
              </li>
            </ol>
            {data.promotion_error && (
              <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-200">
                Promotion failed: {data.promotion_error}. The learnings exist as private memories; re-running Analyze would add a second set.
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {data.memory_ids.map((id) => (
                <span key={id} className="rounded bg-zinc-950/70 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500" title={id}>{shortId(id)}</span>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Cycle 2 self-learning diff                                          */
/* ------------------------------------------------------------------ */
function SideBySide({ c1, c2, p1, p2, changed }) {
  // channels plus budget split, so a change that only moves budget is visible in the row text
  const chanText = (p) => `${[p.primary, p.secondary].filter(Boolean).join(' + ')} · ${Object.values(p.budget_split ?? {}).join('/')}`
  const rows = [
    { f: 'Headline', a: c1.headline, b: c2.headline, key: 'Headline' },
    { f: 'Body copy', a: c1.body, b: c2.body, key: 'Body copy' },
    { f: 'CTA', a: c1.cta, b: c2.cta, key: 'CTA' },
    { f: 'Offer', a: offerLabel(c1.offer), b: offerLabel(c2.offer), key: 'Offer' },
    { f: 'Channels', a: chanText(p1), b: chanText(p2), key: 'Primary channel' },
  ]
  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800">
      <div className="grid grid-cols-[88px_1fr_1fr] bg-zinc-950/70 text-[11px] uppercase tracking-wide text-zinc-500">
        <div className="px-3 py-2" />
        <div className="px-3 py-2">Cycle 1 baseline</div>
        <div className="px-3 py-2 text-violet-300">Cycle 2 adapted</div>
      </div>
      {rows.map((r) => {
        const hit = changed.has(r.key) || (r.f === 'Channels' && (changed.has('Secondary channel') || changed.has('Budget split')))
        return (
          <div key={r.f} className="grid grid-cols-[88px_1fr_1fr] border-t border-zinc-800 text-xs">
            <div className="px-3 py-2 text-zinc-500">{r.f}</div>
            <div className={cx('px-3 py-2', hit ? 'bg-rose-500/5 text-rose-200/80' : 'text-zinc-400')}>{r.a}</div>
            <div className={cx('px-3 py-2', hit ? 'bg-emerald-500/10 text-emerald-200' : 'text-zinc-400')}>{r.b}</div>
          </div>
        )
      })}
    </div>
  )
}

function DiffCard({ d, c1, c2 }) {
  const a1 = (c1?.creative ?? []).find((x) => x.cohort === d.cohort)
  const a2 = (c2?.creative ?? []).find((x) => x.cohort === d.cohort)
  const p1 = (c1?.channels ?? []).find((x) => x.cohort === d.cohort)
  const p2 = (c2?.channels ?? []).find((x) => x.cohort === d.cohort)
  const changed = new Set((d.changes ?? []).map((c) => c.field))
  return (
    <Card className="p-4">
      <CohortHeader
        cohort={d.cohort}
        label={d.label}
        right={
          <div className="flex items-center gap-2">
            {d.verdict && <VerdictBadge verdict={d.verdict} />}
            <Badge className={d.changed ? 'bg-violet-400/10 text-violet-300 ring-violet-400/30' : 'bg-zinc-400/10 text-zinc-400 ring-zinc-400/30'}>
              {d.changed ? `${d.changes.length} changes` : 'unchanged'}
            </Badge>
          </div>
        }
      />
      {d.learning ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2 text-xs text-violet-100">
          <Brain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden />
          <div><span className="text-violet-300">Learning retrieved from Meko (run {d.learning.run}): </span>{d.learning.finding}</div>
        </div>
      ) : (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">No learning found for this segment; Cycle 1 plan repeated.</div>
      )}
      {a1 && a2 && p1 && p2 && <div className="mt-3"><SideBySide c1={a1} c2={a2} p1={p1} p2={p2} changed={changed} /></div>}
      {d.changed && (
        <details className="group mt-3 rounded-lg bg-zinc-950/40 px-3 py-2 text-xs">
          <summary className="flex cursor-pointer list-none items-center justify-between text-zinc-400 hover:text-zinc-200">
            <span>Field-by-field changes ({d.changes.length})</span>
            <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="mt-2 space-y-1.5">
          {d.changes.map((c) => (
            <li key={c.field} className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <span className="w-28 shrink-0 text-zinc-500">{c.field}</span>
              <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-300 line-through decoration-rose-400/50">{c.before}</span>
              <ArrowRight className="mt-0.5 h-3 w-3 text-zinc-600" aria-hidden />
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">{c.after}</span>
            </li>
          ))}
          </ul>
        </details>
      )}
      {a2 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
          {a2.compliance.filter((x) => x.ok).length}/{a2.compliance.length} brand checks passed on Cycle 2 copy
          {a2.offer.pct ? <span>· discount {a2.offer.pct}% stays within the cap</span> : null}
        </div>
      )}
    </Card>
  )
}

function Cycle2View({ data, c1, onRun, canRun, busy, focus, onFocus }) {
  if (!data) {
    if (busy) return <SkeletonBlocks />
    return (
      <Empty
        icon={GitCompare}
        title="No Cycle 2 yet"
        text="Cycle 2 re-runs the pipeline, but this time the agents retrieve the Cycle 1 learnings from brand_kit and adapt copy, offers and channels."
        action={<PrimaryButton disabled={!canRun} onClick={onRun}>Run Cycle 2</PrimaryButton>}
      />
    )
  }
  const diff = data.diff ?? []
  const changedCount = diff.filter((d) => d.changed).length
  const shown = diff.filter((d) => focus === 'all' || d.cohort === focus)
  return (
    <div className="flex flex-col gap-5">
      <AgentTimings agents={data.agents} />
      <Warnings items={data.warnings} />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-400/10 ring-1 ring-inset ring-violet-400/30">
            <Brain className="h-5 w-5 text-violet-300" aria-hidden />
          </span>
          <div>
            <div className="text-sm font-semibold text-zinc-100">
              {data.learnings_used.length} learning{data.learnings_used.length === 1 ? '' : 's'} retrieved from brand_kit
            </div>
            <div className="text-xs text-zinc-500">
              {data.learning_source ? `via ${data.learning_source}` : 'nothing retrieved'} · {changedCount} of {diff.length} segments adapted
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.learnings_used.map((l) => (
            <span key={l.cohort} className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
              <span className={cx('h-2 w-2 rounded-full', (COHORT[l.cohort] ?? COHORT_FALLBACK).bar)} />
              {l.cohort.replace(/_/g, ' ')} <VerdictBadge verdict={l.verdict} />
            </span>
          ))}
        </div>
      </Card>
      <FocusNote focus={focus} onFocus={onFocus} shown={shown.length} total={diff.length} />
      <div className="flex flex-col gap-4">
        {shown.length === 0 && <p className="text-sm text-zinc-500">No diff for this cohort in this run.</p>}
        {shown.map((d) => <DiffCard key={d.cohort} d={d} c1={c1} c2={data} />)}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Live audit log                                                      */
/* ------------------------------------------------------------------ */
function AuditLog({ status, loading }) {
  const [scope, setScope] = useState('all')
  const [errorsOnly, setErrorsOnly] = useState(false)
  const rows = status?.audit ?? []
  const summary = status?.audit_summary
  const shown = rows.filter((r) => (scope === 'all' || r.scope === scope) && (!errorsOnly || !r.ok))
  const maxMs = Math.max(summary?.max_ms ?? 0, 1)
  return (
    <section aria-label="Live Meko MCP audit and latency log">
      <SectionTitle
        icon={Terminal}
        aside={
          <span className="flex items-center gap-1.5 text-xs text-zinc-500">
            <span className={cx('h-2 w-2 rounded-full', loading ? 'animate-pulse bg-emerald-400' : 'bg-zinc-600')} />
            {loading ? 'Live · refreshing every second' : 'Idle · refreshing every 5s'}
          </span>
        }
      >
        Live Meko MCP Audit &amp; Latency
      </SectionTitle>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
          <div className="flex flex-wrap gap-4 text-xs text-zinc-400">
            <span><span className="font-mono tabular-nums text-zinc-100">{summary?.calls ?? 0}</span> calls</span>
            <span><span className={cx('font-mono tabular-nums', summary?.errors ? 'text-rose-300' : 'text-zinc-100')}>{summary?.errors ?? 0}</span> errors</span>
            <span><span className="font-mono tabular-nums text-zinc-100">{summary?.avg_ms ?? 0}</span> ms avg</span>
            <span><span className="font-mono tabular-nums text-zinc-100">{summary?.max_ms ?? 0}</span> ms max</span>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter audit stream">
            {['all', 'brand_kit', 'customer_crm'].map((s) => (
              <Pill key={s} aria-pressed={scope === s} active={scope === s} onClick={() => setScope(s)}>
                {s}
              </Pill>
            ))}
            <Pill aria-pressed={errorsOnly} active={errorsOnly} activeClass="bg-rose-500/15 text-rose-200 ring-rose-400/40" icon={AlertTriangle} onClick={() => setErrorsOnly((v) => !v)}>
              Errors only
            </Pill>
          </div>
        </div>
        <div className="max-h-96 overflow-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="sticky top-0 bg-zinc-900 text-[11px] uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Time</th>
                <th className="px-2 font-medium">Datapack</th>
                <th className="px-2 font-medium">Tool</th>
                <th className="px-2 font-medium">Detail</th>
                <th className="px-2 font-medium">Status</th>
                <th className="px-4 font-medium">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {shown.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-zinc-600">
                  {rows.length === 0 ? 'No Meko calls yet. Run Cycle 1 to see the audit trail.' : 'No calls match this filter.'}
                </td></tr>
              )}
              {shown.map((r, i) => (
                <tr key={`${r.ts}-${r.tool}-${i}`} className="text-zinc-300 transition hover:bg-white/[0.02]">
                  <td className="px-4 py-1.5 font-mono text-zinc-500">{r.ts}</td>
                  <td className="px-2"><Badge className={SCOPE[r.scope]?.cls ?? SCOPE.brand_kit.cls}>{r.scope}</Badge></td>
                  <td className="px-2"><span className={cx('rounded px-1.5 py-0.5 font-mono', TOOL[r.tool] ?? TOOL.conversation_create)}>{r.tool}</span></td>
                  <td className="max-w-xs truncate px-2 text-zinc-500" title={r.error || JSON.stringify(r.args)}>{r.error || r.summary || '—'}</td>
                  <td className="px-2">
                    {r.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-label="ok" /> : <XCircle className="h-3.5 w-3.5 text-rose-400" aria-label="error" />}
                  </td>
                  <td className="px-4">
                    <div className="flex items-center gap-2">
                      <span className="w-14 text-right font-mono tabular-nums">{fmtInt(r.ms)} ms</span>
                      <div className="h-1 w-20 overflow-hidden rounded-full bg-zinc-800">
                        <div className={cx('h-full rounded-full', r.ok ? 'bg-sky-400' : 'bg-rose-400')} style={{ width: `${Math.max(3, (r.ms / maxMs) * 100)}%` }} />
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Page shell: navigation, overview, governance, results header        */
/* ------------------------------------------------------------------ */
const NAV = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'governance', label: 'Governance & Isolation', icon: ShieldCheck },
  { key: 'cycle1', label: 'Cycle 1 assets', icon: Megaphone },
  { key: 'analytics', label: 'Analytics & learning', icon: BarChart3 },
  { key: 'cycle2', label: 'Cycle 2 self-learning', icon: GitCompare },
  { key: 'audit', label: 'Audit Stream', icon: Terminal },
]

const VIEW_META = {
  cycle1: { title: 'Cycle 1 assets', icon: Megaphone, desc: 'Anonymized segments, brand-checked creative and channel plans from the baseline run.' },
  analytics: { title: 'Analytics & learning', icon: BarChart3, desc: 'Simulated results, the learnings written to Meko, and a what-if simulator for the Analyst rules.' },
  cycle2: { title: 'Cycle 2 self-learning', icon: GitCompare, desc: 'What changed after the agents retrieved the Cycle 1 learnings, and why.' },
}

function NavBar({ active, onGo, focus, onFocus, pipeline, loading, onRun, online, tabDone }) {
  const next = nextStep(pipeline)
  return (
    <nav aria-label="Sections" className="border-t border-zinc-800/60">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-6 py-2">
        <div className="-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 py-0.5 lg:flex-wrap lg:overflow-visible">
          {NAV.map((n) => (
            <Pill key={n.key} icon={n.icon} active={active === n.key} aria-current={active === n.key ? 'true' : undefined} onClick={() => onGo(n.key)}>
              {n.label}
              {tabDone[n.key] && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-400" title="Complete" />}
            </Pill>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {focus !== 'all' && (
            <Pill active activeClass={COHORT[focus]?.pillOn} icon={COHORT[focus]?.icon} aria-label="Clear cohort focus" title={`Cohort focus: ${focus} (click to clear)`} className="hidden sm:inline-flex" onClick={() => onFocus('all')}>
              Focus<X className="h-3 w-3" aria-hidden />
            </Pill>
          )}
          {next ? (
            <PrimaryButton disabled={!online || Boolean(loading)} onClick={() => onRun(next.key)} aria-label={`Next step: ${next.label}`} className="whitespace-nowrap px-3 py-1.5 text-xs">
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Zap className="h-3.5 w-3.5" aria-hidden />}
              {loading ? 'Running…' : (<><span className="hidden sm:inline">Next:&nbsp;</span>{next.label}</>)}
            </PrimaryButton>
          ) : (
            <Badge className="bg-emerald-400/10 text-emerald-300 ring-emerald-400/30"><CheckCircle2 className="h-3 w-3" aria-hidden />All steps complete</Badge>
          )}
        </div>
      </div>
    </nav>
  )
}

function Kpi({ icon: Icon, label, value, sub, tone = 'text-zinc-100' }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
        <Icon className="h-3.5 w-3.5" aria-hidden />{label}
      </div>
      <div className={cx('mt-2 text-2xl font-semibold tabular-nums', tone)}>{value}</div>
      <div className="mt-0.5 text-xs text-zinc-500">{sub ?? '\u00a0'}</div>
    </Card>
  )
}

function Overview({ status, c1, analysis, c2, loading, onRun, online, onGo }) {
  const segs = c1?.segments ?? []
  const profiles = segs.reduce((s, x) => s + (x.size ?? 0), 0)
  const checks = [...(c1?.creative ?? []), ...(c2?.creative ?? [])].flatMap((a) => a.compliance ?? [])
  const passed = checks.filter((x) => x.ok).length
  const promoted = analysis?.promoted_ids?.length
  const diff = c2?.diff ?? []
  const adapted = diff.filter((d) => d.changed).length
  const audit = status?.audit_summary
  const leaks = status?.leaks_blocked ?? 0
  const dash = <span className="text-zinc-600">—</span>
  return (
    <div className="flex flex-col gap-6">
      <div className="relative overflow-hidden rounded-3xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-zinc-900 to-violet-950/40 p-6 sm:p-8">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-violet-500/10 blur-3xl" />
        <Badge className="bg-violet-500/10 text-violet-200 ring-violet-400/30"><Sparkles className="h-3 w-3" aria-hidden />ContextCon Challenge 04</Badge>
        <h2 className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Governed agents.{' '}
          <span className="bg-gradient-to-r from-violet-300 to-cyan-300 bg-clip-text text-transparent">Closed-loop campaigns.</span>
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Four agents on two Meko datapacks. Customer data never reaches the creative agents, only anonymized briefs do, and what Cycle 1 learns is written back to Meko and retrieved by Cycle 2.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Pill icon={ShieldCheck} onClick={() => onGo('governance')}>Scoped datapacks</Pill>
          <Pill icon={Brain} onClick={() => onGo('analytics')}>What-if rules</Pill>
          <Pill icon={GitCompare} onClick={() => onGo('cycle2')}>Self-learning diff</Pill>
          <Pill icon={Terminal} onClick={() => onGo('audit')}>Live audit stream</Pill>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Kpi icon={ShieldCheck} label="Leaks blocked" value={leaks} tone={leaks === 0 ? 'text-emerald-300' : 'text-amber-300'} sub="cross-datapack results dropped" />
        <Kpi icon={Users} label="Anonymized segments" value={c1 ? segs.length : dash} sub={c1 ? `${profiles} profiles → briefs only` : 'run Cycle 1'} />
        <Kpi icon={ListChecks} label="Brand checks passed" value={checks.length ? `${passed}/${checks.length}` : dash} tone={checks.length && passed === checks.length ? 'text-emerald-300' : 'text-zinc-100'} sub="on generated copy" />
        <Kpi icon={Brain} label="Learnings promoted" value={analysis ? (promoted ?? 0) : dash} sub={analysis ? `run ${analysis.run}` : 'run Analyze & learn'} />
        <Kpi icon={GitCompare} label="Segments adapted" value={c2 ? `${adapted} of ${diff.length}` : dash} sub={c2 ? 'in Cycle 2' : 'run Cycle 2'} />
        <Kpi icon={Activity} label="Meko calls" value={audit?.calls ?? 0} sub={audit ? `${audit.avg_ms} ms avg · ${audit.errors} errors` : undefined} />
      </div>

      <PipelineBar
        pipeline={status?.pipeline}
        loading={loading}
        onRun={onRun}
        online={online}
        recent={(status?.audit ?? []).slice(0, 4)}
        onOpenAudit={() => onGo('audit')}
      />
    </div>
  )
}

function GuardsPanel({ status, c1, c2 }) {
  const leaks = status?.leaks_blocked ?? 0
  const checks = [...(c1?.creative ?? []), ...(c2?.creative ?? [])].flatMap((a) => a.compliance ?? [])
  const passed = checks.filter((x) => x.ok).length
  const calls = status?.audit_summary?.calls ?? 0
  const guards = [
    { icon: Lock, title: 'One scoped client per agent', text: 'Each agent is built with a single datapack client. The hub is never passed in.' },
    { icon: Database, title: 'Datapack ID injected by the client', text: 'A call that tries to set its own datapack_id raises a scope error (HTTP 403).' },
    { icon: Users, title: 'Conversation ownership', text: 'A client only accepts conversations it created itself.' },
    { icon: ShieldCheck, title: 'Leak guard', text: 'Results tagged with another datapack are dropped before any agent sees them.', stat: `${leaks} blocked`, ok: leaks === 0 },
    { icon: EyeOff, title: 'Anonymized hand-off', text: 'Briefs containing IDs, names, emails or phone numbers are rejected before they leave SegmentationAgent.' },
    { icon: Lock, title: 'brand_kit write guard', text: 'Memories that look like customer data are refused before they are stored in brand_kit.' },
    { icon: ListChecks, title: 'Brand compliance on every draft', text: 'Copy is checked against the rules retrieved from Meko; failing drafts are replaced.', stat: checks.length ? `${passed}/${checks.length} passed` : null, ok: checks.length > 0 && passed === checks.length },
    { icon: Activity, title: 'Full audit trail', text: 'Every Meko call is logged with datapack, status and latency.', stat: `${calls} calls` },
  ]
  return (
    <div className="mt-6">
      <SectionTitle icon={Lock}>Guards in force</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        {guards.map((g) => {
          const Icon = g.icon
          return (
            <Card key={g.title} className="flex items-start gap-3 p-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-800/80 ring-1 ring-inset ring-white/5">
                <Icon className="h-4 w-4 text-violet-300" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-medium text-zinc-100">{g.title}</div>
                  {g.stat && (
                    <Badge className={g.ok === false ? 'bg-amber-400/10 text-amber-300 ring-amber-400/30' : 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'}>{g.stat}</Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">{g.text}</p>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

function ResultsHeader({ tab, focus, onFocus, tabDone }) {
  const m = VIEW_META[tab]
  const Icon = m.icon
  return (
    <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-white">
          <Icon className="h-5 w-5 text-violet-300" aria-hidden />
          {m.title}
          {tabDone[tab] && <span aria-hidden title="Complete" className="h-2 w-2 rounded-full bg-emerald-400" />}
        </h2>
        <p className="mt-1 text-sm text-zinc-500">{m.desc}</p>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Cohort focus</div>
        <CohortPills focus={focus} onFocus={onFocus} />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */
export default function App() {
  const [status, setStatus] = useState(null)
  const [online, setOnline] = useState(true)
  const [c1, setC1] = useState(null)
  const [analysis, setAnalysis] = useState(null)
  const [c2, setC2] = useState(null)
  const [loading, setLoading] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [tab, setTab] = useState('cycle1')
  const [focus, setFocus] = useState('all')
  const [active, setActive] = useState('overview')
  const lockRef = useRef(0)
  const tabRef = useRef(tab)
  tabRef.current = tab

  const refresh = useCallback(async () => {
    try {
      setStatus(await api('/api/status'))
      setOnline(true)
    } catch {
      setOnline(false)
    }
  }, [])

  useEffect(() => {
    refresh()
    const id = setInterval(refresh, loading ? 1000 : 5000)
    return () => clearInterval(id)
  }, [refresh, loading])

  // The server keeps results in memory; if it restarted, drop the stale local copies.
  useEffect(() => {
    if (status && c1 && !status.pipeline.cycle1 && !loading) {
      setC1(null)
      setAnalysis(null)
      setC2(null)
      setNotice('The backend restarted and lost its in-memory results. Run Cycle 1 again.')
    }
  }, [status, c1, loading])

  // Quick-jump navigation: result pills switch the view, then everything scrolls to its section.
  const go = useCallback((key) => {
    const isResult = key === 'cycle1' || key === 'analytics' || key === 'cycle2'
    setActive(key)
    if (isResult) setTab(key)
    lockRef.current = Date.now() + 900
    const raf = window.requestAnimationFrame ?? ((f) => setTimeout(f, 0))
    raf(() => {
      const el = document.getElementById(isResult ? 'results' : key)
      const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
      el?.scrollIntoView?.({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
    })
  }, [])

  // Highlight the pill of the section that is currently on screen.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const els = ['overview', 'governance', 'results', 'audit'].map((id) => document.getElementById(id)).filter(Boolean)
    const io = new IntersectionObserver(
      (entries) => {
        if (Date.now() < lockRef.current) return
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (hit) setActive(hit.target.id === 'results' ? tabRef.current : hit.target.id)
      },
      { rootMargin: '-30% 0px -60% 0px', threshold: [0, 0.1, 0.5, 1] },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  const run = useCallback(async (key) => {
    setError(null)
    setNotice(null)
    setLoading(key)
    try {
      if (key === 'cycle1') {
        const d = await api('/api/run-cycle-1', 'POST')
        setC1(d); setAnalysis(null); setC2(null); go('cycle1')
      } else if (key === 'analyze') {
        const d = await api('/api/analyze-and-learn', 'POST')
        setAnalysis(d); setC2(null); go('analytics')
      } else {
        const d = await api('/api/run-cycle-2', 'POST')
        setC2(d); go('cycle2')
      }
    } catch (e) {
      setError(e)
    } finally {
      setLoading(null)
      refresh()
    }
  }, [refresh, go])

  const pipeline = status?.pipeline
  const canAct = online && !loading
  const tabDone = useMemo(() => ({ cycle1: Boolean(c1), analytics: Boolean(analysis), cycle2: Boolean(c2) }), [c1, analysis, c2])
  const offers = useMemo(() => Object.fromEntries((c1?.creative ?? []).map((a) => [a.cohort, a.offer])), [c1])

  return (
    <div className="relative min-h-screen overflow-x-clip bg-zinc-950 text-zinc-200 antialiased selection:bg-violet-500/30">
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-48 left-1/2 h-[28rem] w-[60rem] -translate-x-1/2 rounded-full bg-violet-600/10 blur-3xl" />
        <div className="absolute -right-40 top-1/3 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
      </div>

      <div className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl">
        <Header status={status} online={online} />
        <NavBar active={active} onGo={go} focus={focus} onFocus={setFocus} pipeline={pipeline} loading={loading} onRun={run} online={online} tabDone={tabDone} />
      </div>

      <main className="relative z-10 mx-auto flex max-w-7xl flex-col gap-12 px-6 py-8">
        {error && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
            <div className="flex items-start gap-2">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div>
                <div className="font-medium">{ERROR_TITLES[error.code] ?? 'Request failed'}</div>
                <div className="text-rose-200/80">{error.message}</div>
              </div>
            </div>
            <button type="button" onClick={() => setError(null)} className="text-xs text-rose-300 hover:text-white">Dismiss</button>
          </div>
        )}
        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm text-sky-200">
            <Info className="h-4 w-4 shrink-0" aria-hidden />{notice}
          </div>
        )}
        {!online && !error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
            Cannot reach {API_BASE}. Start it with: uvicorn api:app --reload --port 8000
          </div>
        )}

        <div id="overview" className="scroll-mt-40">
          <Overview status={status} c1={c1} analysis={analysis} c2={c2} loading={loading} onRun={run} online={online} onGo={go} />
        </div>

        <div id="governance" className="scroll-mt-40">
          <IsolationPanel status={status} />
          <GuardsPanel status={status} c1={c1} c2={c2} />
        </div>

        <section id="results" aria-label="Campaign results" className="scroll-mt-40">
          <ResultsHeader tab={tab} focus={focus} onFocus={setFocus} tabDone={tabDone} />
          {tab === 'cycle1' && <Cycle1View data={c1} onRun={() => run('cycle1')} canRun={canAct} busy={loading === 'cycle1'} focus={focus} onFocus={setFocus} />}
          {tab === 'analytics' && (
            <AnalyticsView data={analysis} onRun={() => run('analyze')} canRun={canAct && Boolean(pipeline?.cycle1)} busy={loading === 'analyze'} focus={focus} onFocus={setFocus} offers={offers} />
          )}
          {tab === 'cycle2' && (
            <Cycle2View data={c2} c1={c1} onRun={() => run('cycle2')} canRun={canAct && Boolean(pipeline?.cycle1)} busy={loading === 'cycle2'} focus={focus} onFocus={setFocus} />
          )}
        </section>

        <div id="audit" className="scroll-mt-40">
          <AuditLog status={status} loading={Boolean(loading)} />
        </div>

        <footer className="pb-6 text-center text-[11px] text-zinc-600">
          Campaign metrics are simulated. Copy is checked against the brand rules retrieved from Meko before it is shown.
        </footer>
      </main>
    </div>
  )
}
