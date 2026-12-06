import { cn } from "@/lib/utils";
import { scoreColor } from "@/lib/format";
import type { EqStatus, Severity } from "@/lib/types";

const SEV: Record<string, string> = {
  critical: "bg-rose-950/80 text-rose-300 border-rose-800/60",
  warning: "bg-amber-950/80 text-amber-300 border-amber-800/60",
  ok: "bg-emerald-950/80 text-emerald-300 border-emerald-800/60",
  info: "bg-sky-950/70 text-sky-300 border-sky-800/50",
  muted: "bg-slate-800/60 text-slate-300 border-slate-700/60",
};
const DOT: Record<string, string> = { critical: "bg-rose-400", warning: "bg-amber-400", ok: "bg-emerald-400", info: "bg-sky-400", muted: "bg-slate-400" };

export function Pill({ tone, children, testId, className }: { tone: keyof typeof SEV | string; children: React.ReactNode; testId?: string; className?: string }) {
  const t = SEV[tone] ? tone : "muted";
  return (
    <span data-testid={testId} className={cn("inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide whitespace-nowrap", SEV[t], className)}>
      <span className={cn("size-1.5 rounded-full", DOT[t])} />
      {children}
    </span>
  );
}

export const StatusBadge = ({ status, testId }: { status: EqStatus | Severity; testId?: string }) => (
  <Pill tone={status} testId={testId}>{status === "ok" ? "OK" : status}</Pill>
);

const STATUS_TONE: Record<string, string> = {
  open: "critical", investigating: "warning", waiting_vendor: "info", resolved: "ok", pending: "warning", approved: "ok",
  rejected: "muted", pending_approval: "warning", scheduled: "info", in_progress: "warning", completed: "ok", cancelled: "muted",
  draft: "muted", sent: "info", replied: "ok", acknowledged: "info", cleared: "ok", failed: "critical", skipped: "muted",
};
export const StateBadge = ({ state, testId }: { state: string; testId?: string }) => (
  <Pill tone={STATUS_TONE[state] ?? "muted"} testId={testId}>{state.replace(/_/g, " ")}</Pill>
);

export const SyntheticBadge = () => (
  <span data-testid="synthetic-data-badge" className="rounded border border-blue-800/40 bg-blue-950/60 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-blue-300">
    Synthetic demo data
  </span>
);

export function Panel({ title, action, children, className, testId, bodyClass }: {
  title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; testId?: string; bodyClass?: string;
}) {
  return (
    <section data-testid={testId} className={cn("rounded-lg border border-line bg-panel transition-colors duration-150 hover:border-line-2", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h3 className="font-heading text-[13px] font-semibold uppercase tracking-[0.08em] text-slate-300">{title}</h3>
          {action}
        </header>
      )}
      <div className={cn("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

export function HealthGauge({ score, size = 132, label, testId }: { score: number; size?: number; label?: string; testId?: string }) {
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75;
  const color = scoreColor(score);
  return (
    <div data-testid={testId} className="relative inline-flex flex-col items-center" style={{ width: size, height: size * 0.86 }}>
      <svg width={size} height={size} className="rotate-[135deg]">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#1E293B" strokeWidth={9} strokeDasharray={`${arc} ${c}`} strokeLinecap="round" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={9} strokeLinecap="round"
          strokeDasharray={`${(arc * Math.max(0, Math.min(100, score))) / 100} ${c}`}
          style={{ transition: "stroke-dasharray 600ms ease, stroke 300ms ease", filter: `drop-shadow(0 0 6px ${color}55)` }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pb-2">
        <span className="font-mono text-3xl font-semibold tabular-nums" style={{ color }}>{score}</span>
        {label && <span className="mt-0.5 text-[10px] uppercase tracking-[0.14em] text-slate-400">{label}</span>}
      </div>
    </div>
  );
}

export function MiniBar({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${value}%`, background: scoreColor(value) }} />
    </div>
  );
}

export function Kpi({ label, value, sub, testId, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; testId?: string; tone?: string }) {
  return (
    <div data-testid={testId} className="rounded-lg border border-line bg-panel px-4 py-3">
      <div className="text-[11px] uppercase tracking-[0.12em] text-slate-400">{label}</div>
      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums" style={tone ? { color: tone } : undefined}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export const Empty = ({ children, testId }: { children: React.ReactNode; testId?: string }) => (
  <div data-testid={testId} className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-slate-500">{children}</div>
);

export const PageHeader = ({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) => (
  <div className="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-50 md:text-[28px]">{title}</h1>
      {sub && <div className="mt-1 text-sm text-slate-400">{sub}</div>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
