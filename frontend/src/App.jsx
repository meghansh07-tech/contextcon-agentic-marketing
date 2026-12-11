import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, AlertTriangle, ArrowRight, BarChart3, Brain, Camera, Check, CheckCircle2, ChevronDown,
  Clock, Compass, Copy, Cpu, Crown, Database, GitCompare, Hourglass, Info, Loader2, Lock, Mail,
  Megaphone, Palette, Play, Share2, ShieldAlert, ShieldCheck, Sparkles, Terminal, Users,
  Wifi, WifiOff, XCircle,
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
  high_ltv_vips: { icon: Crown, text: 'text-amber-300', soft: 'bg-amber-400/10 ring-amber-400/30', bar: 'bg-amber-400' },
  first_time_explorers: { icon: Compass, text: 'text-emerald-300', soft: 'bg-emerald-400/10 ring-emerald-400/30', bar: 'bg-emerald-400' },
  churned_at_risk: { icon: Hourglass, text: 'text-rose-300', soft: 'bg-rose-400/10 ring-rose-400/30', bar: 'bg-rose-400' },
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
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */
function Card({ className = '', children }) {
  return <div className={cx('rounded-xl border border-zinc-800 bg-zinc-900/60 shadow-sm', className)}>{children}</div>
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
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-zinc-300">
        {Icon && <Icon className="h-4 w-4 text-zinc-500" aria-hidden />}
        {children}
      </h2>
      {aside}
    </div>
  )
}

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-lg bg-zinc-950/60 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-0.5 text-base font-semibold text-zinc-100">{value}</div>
      {sub && <div className="text-[11px] text-zinc-500">{sub}</div>}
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

function Empty({ icon: Icon, title, text, action }) {
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <Icon className="h-8 w-8 text-zinc-600" aria-hidden />
      <div className="text-sm font-medium text-zinc-200">{title}</div>
      <p className="max-w-md text-sm text-zinc-500">{text}</p>
      {action}
    </Card>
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
    <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/85 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-cyan-400">
            <Sparkles className="h-5 w-5 text-zinc-950" aria-hidden />
          </div>
          <div>
            <h1 className="text-base font-semibold leading-tight text-white">AeroFlask Campaign Studio</h1>
            <p className="text-xs text-zinc-500">ContextCon Challenge 04 · Campaigns That Know the Customer</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            className={leaks === 0 ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' : 'bg-amber-400/10 text-amber-300 ring-amber-400/30'}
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
function PipelineBar({ pipeline, loading, onRun, online }) {
  const elapsed = useElapsed(Boolean(loading))
  const p = pipeline ?? { cycle1: false, learned: false, cycle2: false }
  const steps = [
    { key: 'cycle1', n: 1, title: 'Cycle 1 baseline', desc: 'Segmentation → Creative → Channel', icon: Play, done: p.cycle1, enabled: true, cta: p.cycle1 ? 'Re-run Cycle 1' : 'Run Cycle 1' },
    { key: 'analyze', n: 2, title: 'Analyze & learn', desc: 'Analyst scores simulated metrics, writes and promotes learnings to brand_kit', icon: Brain, done: p.learned, enabled: p.cycle1, cta: p.learned ? 'Analyze again' : 'Analyze & learn' },
    { key: 'cycle2', n: 3, title: 'Cycle 2 adapted', desc: 'Retrieves the learnings from Meko and adapts copy, offer and channels', icon: GitCompare, done: p.cycle2, enabled: p.cycle1, cta: p.cycle2 ? 'Re-run Cycle 2' : 'Run Cycle 2' },
  ]
  return (
    <section aria-label="Campaign pipeline">
      <SectionTitle
        icon={Activity}
        aside={loading ? (
          <span className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Running · {elapsed}s (Meko calls appear in the audit log below)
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
          return (
            <Card key={s.key} className={cx('flex flex-col gap-3 p-4', s.done && 'border-emerald-500/30')}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className={cx('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', s.done ? 'bg-emerald-400/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400')}>
                    {s.done ? <Check className="h-4 w-4" aria-hidden /> : s.n}
                  </span>
                  <div className="text-sm font-semibold text-zinc-100">{s.title}</div>
                </div>
                <Icon className="h-4 w-4 text-zinc-600" aria-hidden />
              </div>
              <p className="flex-1 text-xs text-zinc-500">{s.desc}</p>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRun(s.key)}
                className={cx(
                  'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition',
                  disabled ? 'cursor-not-allowed bg-zinc-800 text-zinc-500' : 'bg-violet-500 text-white hover:bg-violet-400',
                )}
              >
                {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
                {running ? 'Running…' : s.cta}
              </button>
              {s.key === 'cycle2' && p.cycle1 && !p.learned && (
                <p className="text-[11px] text-amber-300/80">No promoted learnings yet. Cycle 2 would repeat the baseline.</p>
              )}
            </Card>
          )
        })}
      </div>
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
      <p className="text-xs text-zinc-500">{seg.traits || 'No trait summary returned.'}</p>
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

function Cycle1View({ data, onRun, canRun }) {
  if (!data) {
    return (
      <Empty
        icon={Users}
        title="No Cycle 1 campaign yet"
        text="Run Cycle 1 to segment the synthetic CRM, write brand-compliant creative and plan channels."
        action={
          <button type="button" disabled={!canRun} onClick={onRun} className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-medium text-white hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500">
            Run Cycle 1
          </button>
        }
      />
    )
  }
  const creative = byCohort(data.creative)
  const channels = byCohort(data.channels)
  return (
    <div className="flex flex-col gap-5">
      <AgentTimings agents={data.agents} />
      <Warnings items={data.warnings} />
      <BrandRulesCard rules={data.brand_rules} llm={data.llm} />
      <div>
        <SectionTitle icon={Users}>Segments (anonymized)</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-3">
          {data.segments.map((s) => <SegmentCard key={s.cohort} seg={s} />)}
        </div>
      </div>
      <div>
        <SectionTitle icon={Megaphone}>Campaign assets and channel plan</SectionTitle>
        <div className="flex flex-col gap-4">
          {COHORT_ORDER.filter((c) => creative[c]).map((c) => (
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

function AnalyticsView({ data, onRun, canRun }) {
  if (!data) {
    return (
      <Empty
        icon={BarChart3}
        title="No analysis yet"
        text="After Cycle 1, the AnalystAgent scores simulated campaign metrics and writes structured learnings back to brand_kit."
        action={
          <button type="button" disabled={!canRun} onClick={onRun} className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-medium text-white hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500">
            Analyze &amp; learn
          </button>
        }
      />
    )
  }
  const metrics = Array.isArray(data?.metrics) ? data.metrics : []
  if (!metrics.length) {
    return (
      <Card className="p-4 text-sm text-zinc-400">
        No simulated metrics were returned. Run Cycle 1 so segments are generated first, then run Analyze &amp; learn again.
      </Card>
    )
  }
  const t = data.thresholds ?? { scale_roas: 3, target_roas: 2, floor_roas: 1, min_ctr: 0.02, low_cvr: 0.02 }
  const spend = metrics.reduce((s, r) => s + (r.spend_usd ?? 0), 0)
  const revenue = metrics.reduce((s, r) => s + (r.revenue_usd ?? 0), 0)
  const best = metrics.reduce((a, b) => ((b.roas ?? 0) > (a.roas ?? 0) ? b : a))
  const metricsByCohort = metrics.reduce((acc, r) => ({ ...acc, [r.cohort]: [...(acc[r.cohort] ?? []), r] }), {})
  const learnings = byCohort(data.learnings)
  return (
    <div className="flex flex-col gap-5">
      <AgentTimings agents={data.agents} />
      <Warnings items={data.warnings} />
      <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>Simulated metrics. These numbers come from a fixed scenario table with seeded jitter, not from real ad platforms.</span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Simulated spend" value={fmtMoney(spend)} />
        <Stat label="Simulated revenue" value={fmtMoney(revenue)} />
        <Stat label="Blended ROAS" value={spend > 0 ? `${(revenue / spend).toFixed(1)}x` : '0.0x'} />
        <Stat label="Best channel" value={<span className="text-sm">{best.channel} · {best.cohort.replace(/_/g, ' ')}</span>} sub={`${best.roas.toFixed(1)}x ROAS`} />
      </div>

      <div className="grid gap-4">
        {COHORT_ORDER.filter((c) => metricsByCohort[c]).map((c) => (
          <Card key={c} className="p-4">
            <CohortHeader cohort={c} label={c.replace(/_/g, ' ')} right={learnings[c] && <VerdictBadge verdict={learnings[c].verdict} />} />
            <div className="mt-3"><MetricsTable rows={metricsByCohort[c]} t={t} /></div>
          </Card>
        ))}
      </div>
      <p className="text-[11px] text-zinc-500">
        Decision rules: ROAS ≥ {t.scale_roas} scale · CTR ≥ {fmtPct(t.min_ctr)} with CVR &lt; {fmtPct(t.low_cvr)} fix conversion · ROAS &lt; {t.target_roas} on a discount fix offer economics · ROAS &lt; {t.floor_roas} drop the channel.
      </p>

      <div>
        <SectionTitle icon={Brain}>Learnings written to Meko</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-3">
          {COHORT_ORDER.filter((c) => learnings[c]).map((c) => <LearningCard key={c} l={learnings[c]} />)}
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
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Cycle 2 self-learning diff                                          */
/* ------------------------------------------------------------------ */
function SideBySide({ c1, c2, p1, p2, changed }) {
  const rows = [
    { f: 'Headline', a: c1.headline, b: c2.headline, key: 'Headline' },
    { f: 'Body copy', a: c1.body, b: c2.body, key: 'Body copy' },
    { f: 'CTA', a: c1.cta, b: c2.cta, key: 'CTA' },
    { f: 'Offer', a: offerLabel(c1.offer), b: offerLabel(c2.offer), key: 'Offer' },
    { f: 'Channels', a: [p1.primary, p1.secondary].filter(Boolean).join(' + '), b: [p2.primary, p2.secondary].filter(Boolean).join(' + '), key: 'Primary channel' },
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
        <ul className="mt-3 space-y-1.5 text-xs">
          {d.changes.map((c) => (
            <li key={c.field} className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <span className="w-28 shrink-0 text-zinc-500">{c.field}</span>
              <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-300 line-through decoration-rose-400/50">{c.before}</span>
              <ArrowRight className="mt-0.5 h-3 w-3 text-zinc-600" aria-hidden />
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">{c.after}</span>
            </li>
          ))}
        </ul>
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

function Cycle2View({ data, c1, onRun, canRun }) {
  if (!data) {
    return (
      <Empty
        icon={GitCompare}
        title="No Cycle 2 yet"
        text="Cycle 2 re-runs the pipeline, but this time the agents retrieve the Cycle 1 learnings from brand_kit and adapt copy, offers and channels."
        action={
          <button type="button" disabled={!canRun} onClick={onRun} className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-medium text-white hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500">
            Run Cycle 2
          </button>
        }
      />
    )
  }
  const changedCount = data.diff.filter((d) => d.changed).length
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
              {data.learning_source ? `via ${data.learning_source}` : 'nothing retrieved'} · {changedCount} of {data.diff.length} segments adapted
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
      <div className="flex flex-col gap-4">
        {data.diff.map((d) => <DiffCard key={d.cohort} d={d} c1={c1} c2={data} />)}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Live audit log                                                      */
/* ------------------------------------------------------------------ */
function AuditLog({ status, loading }) {
  const [scope, setScope] = useState('all')
  const rows = status?.audit ?? []
  const summary = status?.audit_summary
  const shown = scope === 'all' ? rows : rows.filter((r) => r.scope === scope)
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
            <span><span className="font-mono text-zinc-100">{summary?.calls ?? 0}</span> calls</span>
            <span><span className={cx('font-mono', summary?.errors ? 'text-rose-300' : 'text-zinc-100')}>{summary?.errors ?? 0}</span> errors</span>
            <span><span className="font-mono text-zinc-100">{summary?.avg_ms ?? 0}</span> ms avg</span>
            <span><span className="font-mono text-zinc-100">{summary?.max_ms ?? 0}</span> ms max</span>
          </div>
          <div className="flex gap-1" role="group" aria-label="Filter by datapack">
            {['all', 'brand_kit', 'customer_crm'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={cx('rounded-md px-2 py-1 text-xs', scope === s ? 'bg-zinc-700 text-white' : 'text-zinc-500 hover:text-zinc-200')}
              >
                {s}
              </button>
            ))}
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
                <tr><td colSpan={6} className="px-4 py-8 text-center text-zinc-600">No Meko calls yet. Run Cycle 1 to see the audit trail.</td></tr>
              )}
              {shown.map((r, i) => (
                <tr key={`${r.ts}-${r.tool}-${i}`} className="text-zinc-300">
                  <td className="px-4 py-1.5 font-mono text-zinc-500">{r.ts}</td>
                  <td className="px-2"><Badge className={SCOPE[r.scope]?.cls ?? SCOPE.brand_kit.cls}>{r.scope}</Badge></td>
                  <td className="px-2"><span className={cx('rounded px-1.5 py-0.5 font-mono', TOOL[r.tool] ?? TOOL.conversation_create)}>{r.tool}</span></td>
                  <td className="max-w-xs truncate px-2 text-zinc-500" title={r.error || JSON.stringify(r.args)}>{r.error || r.summary || '—'}</td>
                  <td className="px-2">
                    {r.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-label="ok" /> : <XCircle className="h-3.5 w-3.5 text-rose-400" aria-label="error" />}
                  </td>
                  <td className="px-4">
                    <div className="flex items-center gap-2">
                      <span className="w-14 text-right font-mono">{fmtInt(r.ms)} ms</span>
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
/* App                                                                 */
/* ------------------------------------------------------------------ */
const TABS = [
  { key: 'cycle1', label: 'Cycle 1 assets', icon: Megaphone },
  { key: 'analytics', label: 'Analytics & learning', icon: BarChart3 },
  { key: 'cycle2', label: 'Cycle 2 self-learning', icon: GitCompare },
]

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

  const run = useCallback(async (key) => {
    setError(null)
    setNotice(null)
    setLoading(key)
    try {
      if (key === 'cycle1') {
        const d = await api('/api/run-cycle-1', 'POST')
        setC1(d); setAnalysis(null); setC2(null); setTab('cycle1')
      } else if (key === 'analyze') {
        const d = await api('/api/analyze-and-learn', 'POST')
        setAnalysis(d); setC2(null); setTab('analytics')
      } else {
        const d = await api('/api/run-cycle-2', 'POST')
        setC2(d); setTab('cycle2')
      }
    } catch (e) {
      setError(e)
    } finally {
      setLoading(null)
      refresh()
    }
  }, [refresh])

  const pipeline = status?.pipeline
  const canAct = online && !loading
  const tabDone = useMemo(() => ({ cycle1: Boolean(c1), analytics: Boolean(analysis), cycle2: Boolean(c2) }), [c1, analysis, c2])

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-200 antialiased">
      <Header status={status} online={online} />
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-6">
        {error && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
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
          <div className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-sm text-sky-200">
            <Info className="h-4 w-4 shrink-0" aria-hidden />{notice}
          </div>
        )}
        {!online && !error && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
            Cannot reach {API_BASE}. Start it with: uvicorn api:app --reload --port 8000
          </div>
        )}

        <IsolationPanel status={status} />
        <PipelineBar pipeline={pipeline} loading={loading} onRun={run} online={online} />

        <section aria-label="Campaign results">
          <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-zinc-800">
            {TABS.map((t) => {
              const Icon = t.icon
              const active = tab === t.key
              return (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={cx(
                    '-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition',
                    active ? 'border-violet-400 text-white' : 'border-transparent text-zinc-500 hover:text-zinc-200',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                  {t.label}
                  {tabDone[t.key] && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-label="complete" />}
                </button>
              )
            })}
          </div>
          {tab === 'cycle1' && <Cycle1View data={c1} onRun={() => run('cycle1')} canRun={canAct} />}
          {tab === 'analytics' && <AnalyticsView data={analysis} onRun={() => run('analyze')} canRun={canAct && Boolean(pipeline?.cycle1)} />}
          {tab === 'cycle2' && <Cycle2View data={c2} c1={c1} onRun={() => run('cycle2')} canRun={canAct && Boolean(pipeline?.cycle1)} />}
        </section>

        <AuditLog status={status} loading={Boolean(loading)} />

        <footer className="pb-6 text-center text-[11px] text-zinc-600">
          Campaign metrics are simulated. Copy is checked against the brand rules retrieved from Meko before it is shown.
        </footer>
      </main>
    </div>
  )
}