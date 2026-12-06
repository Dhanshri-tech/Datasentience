import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useFacility, useMe } from "@/components/FacilityContext";
import { Empty, HealthGauge, Kpi, MiniBar, PageHeader, Panel, StatusBadge, SyntheticBadge } from "@/components/ds";
import { SeriesChart } from "@/components/charts";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiGet } from "@/lib/api";
import { fmtAgo, scoreColor } from "@/lib/format";
import type { Dashboard as DashboardT, FacilityOverview, FacilitySummary, SubScore } from "@/lib/types";

const SUBS = ["cooling", "power", "environment"] as const;

function FacilityCard({ s, onExplain }: { s: FacilitySummary; onExplain: (title: string, sub: SubScore) => void }) {
  const code = s.facility.code;
  return (
    <Panel testId={`facility-health-card-${code}`} title={<span>{s.facility.name}</span>}
      action={<Link to="/facility" className="text-xs text-sky-400 hover:text-sky-300">Open ↗</Link>}>
      <div className="flex flex-wrap items-center gap-6">
        <button onClick={() => onExplain(`${code} overall health`, { score: s.scores.overall, explain: [s.scores.formula,
          ...SUBS.map((k) => `${k[0].toUpperCase() + k.slice(1)}: ${s.scores[k].score}`)] })} data-testid={`health-gauge-overall-${code}`}>
          <HealthGauge score={s.scores.overall} label="Health" />
        </button>
        <div className="min-w-[180px] flex-1 space-y-3">
          {SUBS.map((k) => (
            <button key={k} className="block w-full text-left group" onClick={() => onExplain(`${code} ${k} score`, s.scores[k])}
              data-testid={`subscore-${k}-${code}`}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="capitalize text-slate-400 group-hover:text-sky-300 transition-colors">{k} <span className="text-slate-600">· how?</span></span>
                <span className="font-mono font-semibold" style={{ color: scoreColor(s.scores[k].score) }}>{s.scores[k].score}</span>
              </div>
              <MiniBar value={s.scores[k].score} />
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi label="PUE" value={s.pue.toFixed(2)} sub={`${s.total_kw.toFixed(0)} / ${s.it_kw.toFixed(0)} kW`} testId={`kpi-pue-${code}`} />
        <Kpi label="Uptime 30d" value={`${s.uptime.toFixed(2)}%`} testId={`kpi-uptime-${code}`} />
        <Kpi label="Critical" value={s.alerts.critical} tone={s.alerts.critical ? "#F43F5E" : undefined} sub="open alerts" testId={`kpi-critical-${code}`} />
        <Kpi label="Warning" value={s.alerts.warning} tone={s.alerts.warning ? "#F59E0B" : undefined} sub="open alerts" testId={`kpi-warning-${code}`} />
      </div>
    </Panel>
  );
}

export default function Dashboard() {
  const { data: me } = useMe();
  const { facilityId, current } = useFacility();
  const [explain, setExplain] = useState<{ title: string; sub: SubScore } | null>(null);
  const { data, isError } = useQuery({ queryKey: ["dashboard"], queryFn: () => apiGet<DashboardT>("/dashboard"), refetchInterval: 15_000, enabled: me?.role !== "technician" });
  const { data: ov } = useQuery({
    queryKey: ["facility-overview", facilityId], queryFn: () => apiGet<FacilityOverview>(`/facilities/${facilityId}/overview`),
    enabled: !!facilityId && me?.role !== "technician", refetchInterval: 15_000,
  });
  if (me?.role === "technician") return <Navigate to="/work-orders" replace />;
  const facs = data?.facilities ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="Operations Dashboard" sub={<span className="flex items-center gap-2">Health across all facilities · refreshed {data ? fmtAgo(data.generated_at) : "—"} <SyntheticBadge /></span>} />
      {isError && <Empty testId="dashboard-error">Live data is unavailable right now. It will reappear when the service is back.</Empty>}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {facs.map((s) => <FacilityCard key={s.facility.id} s={s} onExplain={(title, sub) => setExplain({ title, sub })} />)}
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel className="lg:col-span-7" title={`Live power & PUE · ${current?.code ?? ""}`} testId="dashboard-power-chart">
          <SeriesChart data={(ov?.power_series ?? []) as unknown as Record<string, unknown>[]} lines={[{ key: "total_kw", color: "#3B82F6", name: "Total kW" }, { key: "it_kw", color: "#06B6D4", name: "IT kW" }]} />
        </Panel>
        <Panel className="lg:col-span-5" title="Top at-risk equipment" testId="at-risk-list">
          <div className="space-y-1">
            {data?.at_risk.map((e) => (
              <Link key={e.id} to={`/equipment/${e.id}`} data-testid={`at-risk-item-${e.tag}`}
                className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-panel-2">
                <span className="w-10 font-mono text-lg font-semibold tabular-nums" style={{ color: scoreColor(e.health) }}>{e.health}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-sm text-slate-100">{e.tag} <span className="text-slate-500">· {e.facility_code}</span></div>
                  <div className="truncate text-xs text-slate-500">{e.name}</div>
                </div>
                <StatusBadge status={e.status} />
                <ArrowUpRight className="size-3.5 text-slate-600" />
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel className="lg:col-span-7" title="Facility comparison" testId="facility-comparison" bodyClass="p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr className="border-b border-line"><th className="px-4 py-2.5">Metric</th>{facs.map((s) => <th key={s.facility.id} className="px-4 py-2.5 font-mono">{s.facility.code}</th>)}</tr>
            </thead>
            <tbody className="font-mono">
              {([
                ["Health", (s: FacilitySummary) => s.scores.overall],
                ["Cooling", (s: FacilitySummary) => s.scores.cooling.score],
                ["Power", (s: FacilitySummary) => s.scores.power.score],
                ["Environment", (s: FacilitySummary) => s.scores.environment.score],
                ["PUE", (s: FacilitySummary) => s.pue.toFixed(2)],
                ["IT load kW", (s: FacilitySummary) => s.it_kw.toFixed(0)],
                ["Open incidents", (s: FacilitySummary) => s.open_incidents],
                ["Equipment OK / Warn / Crit", (s: FacilitySummary) => `${s.equipment.ok} / ${s.equipment.warning} / ${s.equipment.critical}`],
              ] as const).map(([label, fn]) => (
                <tr key={label} className="border-b border-line/60 last:border-0">
                  <td className="px-4 py-2 font-sans text-slate-400">{label}</td>
                  {facs.map((s) => <td key={s.facility.id} className="px-4 py-2 text-slate-100">{fn(s)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel className="lg:col-span-5" title="Recent alerts" action={<Link to="/incidents?tab=alerts" className="text-xs text-sky-400">All ↗</Link>} testId="recent-alerts">
          <div className="space-y-2">
            {!data?.recent_alerts.length && <Empty>No open alerts.</Empty>}
            {data?.recent_alerts.map((a) => (
              <Link key={a.id} to={a.incident_id ? `/incidents/${a.incident_id}` : `/equipment/${a.equipment_id}`}
                className={`block rounded-md border bg-panel-2/50 px-3 py-2 transition-colors hover:bg-panel-2 ${a.severity === "critical" ? "border-rose-900/60" : "border-line"}`}>
                <div className="flex items-center gap-2"><StatusBadge status={a.severity} /><span className="font-mono text-xs text-slate-400">{a.facility_code} · {fmtAgo(a.created_at)}</span></div>
                <div className="mt-1 text-sm text-slate-200">{a.message}</div>
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <Dialog open={!!explain} onOpenChange={(o) => !o && setExplain(null)}>
        <DialogContent className="border-line bg-panel-2" data-testid="score-explain-dialog">
          <DialogHeader><DialogTitle className="capitalize">{explain?.title}: {explain?.sub.score}</DialogTitle></DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-300">
            {explain?.sub.explain.map((l) => <li key={l}>{l}</li>)}
          </ol>
          <p className="text-xs text-slate-500">Scores use thresholds an administrator can change. All readings are synthetic demo data.</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
