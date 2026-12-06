import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FlaskConical, Timer } from "lucide-react";
import { useFacility } from "@/components/FacilityContext";
import { Empty, Kpi, PageHeader, Panel, Pill, StatusBadge, SyntheticBadge } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiGet, apiPost, errorMessage } from "@/lib/api";
import { scoreColor } from "@/lib/format";
import type { Equipment, WhatIfResult } from "@/lib/types";
import { cn } from "@/lib/utils";

const PRESETS = [
  { label: "+20% IT load", load: 20, airflow: 0 },
  { label: "−15% airflow", load: 0, airflow: -15 },
  { label: "+20% load & −15% airflow", load: 20, airflow: -15 },
  { label: "Peak: +40% load", load: 40, airflow: 0 },
];

const fmtMins = (m: number) => (m === 0 ? "already critical" : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);

function Slider({ label, value, min, max, onChange, testId }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; testId: string }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between"><Label>{label}</Label><span className={cn("font-mono text-sm font-semibold", value > 0 ? "text-amber-300" : value < 0 ? "text-sky-300" : "text-slate-400")}>{value > 0 ? "+" : ""}{value}%</span></div>
      <input type="range" min={min} max={max} step={5} value={value} onChange={(e) => onChange(Number(e.target.value))} data-testid={testId} className="w-full accent-sky-500" />
    </div>
  );
}

export default function WhatIf() {
  const { facilityId, current } = useFacility();
  const [load, setLoad] = useState(20);
  const [airflow, setAirflow] = useState(-15);
  const [ramp, setRamp] = useState("60");
  const [offline, setOffline] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const { data: eqs = [] } = useQuery({ queryKey: ["equipment-list"], queryFn: () => apiGet<Equipment[]>("/equipment") });
  const cracs = eqs.filter((e) => e.facility_id === facilityId && e.type === "crac");
  const run = useMutation({
    mutationFn: () => apiPost<WhatIfResult>("/what-if", { facility_id: facilityId, load_pct: load, airflow_pct: airflow, offline_crac_ids: offline, ramp_minutes: Number(ramp) || 60 }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const res = run.data;
  const failing = res?.results.filter((r) => r.minutes_to_critical != null) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="What-If Simulator" sub={<span className="flex items-center gap-2">Test a scenario against {current?.code ?? "the facility"}'s current readings and see which equipment fails first. Nothing changes in the live system. <SyntheticBadge /></span>} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <Panel className="xl:col-span-4" title="Scenario" testId="whatif-scenario-panel">
          <div className="grid gap-5">
            <div className="flex flex-wrap gap-1.5">{PRESETS.map((p) => (
              <button key={p.label} onClick={() => { setLoad(p.load); setAirflow(p.airflow); }} data-testid="whatif-preset"
                className="rounded-full border border-line-2 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-sky-600 hover:text-sky-200">{p.label}</button>
            ))}</div>
            <Slider label="IT load change" value={load} min={-50} max={100} onChange={setLoad} testId="whatif-load-slider" />
            <Slider label="Cooling airflow change" value={airflow} min={-80} max={50} onChange={setAirflow} testId="whatif-airflow-slider" />
            <div className="grid gap-1.5"><Label>CRAC units offline</Label>
              <div className="flex flex-wrap gap-3">{cracs.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5 font-mono text-sm"><Checkbox checked={offline.includes(c.id)} data-testid={`whatif-offline-${c.tag}`}
                  onCheckedChange={(v) => setOffline((o) => (v ? [...o, c.id] : o.filter((x) => x !== c.id)))} />{c.tag}</label>
              ))}</div></div>
            <div className="grid gap-1.5"><Label>Change ramps in over (minutes)</Label><Input type="number" min="5" max="1440" value={ramp} onChange={(e) => setRamp(e.target.value)} data-testid="whatif-ramp-input" /></div>
            <Button disabled={!facilityId || run.isPending} onClick={() => run.mutate()} data-testid="whatif-run-button"><FlaskConical className="size-4" /> {run.isPending ? "Simulating…" : "Run scenario"}</Button>
            <p className="text-xs text-slate-500">Rule-based model: load scales power and heat; less airflow raises supply, inlet and CPU temperatures on the racks each CRAC cools. Time to critical assumes the change ramps in linearly.</p>
          </div>
        </Panel>
        <div className="space-y-5 xl:col-span-8">
          {!res ? <Empty testId="whatif-empty">Choose a scenario and press Run to see the ranked failure list.</Empty> : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Kpi label="Would reach critical" value={res.failing} tone={res.failing ? "#F43F5E" : "#10B981"} testId="whatif-kpi-failing" />
                <Kpi label="First failure in" value={failing[0] ? fmtMins(failing[0].minutes_to_critical!) : "—"} sub={failing[0] ? `${failing[0].tag} · ${failing[0].failing_metric}` : "none within scenario"} testId="whatif-kpi-first" />
                <Kpi label="Warnings" value={res.warning} tone={res.warning ? "#F59E0B" : undefined} />
              </div>
              <Panel title="Ranked failure list" bodyClass="p-0" testId="whatif-results">
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500"><tr className="border-b border-line">{["#", "Equipment", "Time to critical", "Fails on", "Health now → projected", "Status"].map((h) => <th key={h} className="px-4 py-2.5 whitespace-nowrap">{h}</th>)}</tr></thead>
                  <tbody>{res.results.filter((r) => r.minutes_to_critical != null || r.projected_status !== "ok").map((r, i) => (
                    <Fragment key={r.equipment_id}>
                      <tr onClick={() => setOpen(open === r.equipment_id ? null : r.equipment_id)} data-testid={`whatif-row-${r.tag}`}
                        className={cn("cursor-pointer border-b border-line/60 transition-colors hover:bg-panel-2/60", r.minutes_to_critical != null && "bg-rose-950/10")}>
                        <td className="px-4 py-2 font-mono text-slate-500">{i + 1}</td>
                        <td className="px-4 py-2"><Link to={`/equipment/${r.equipment_id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-sky-300">{r.tag}</Link> <span className="text-xs text-slate-500">{r.type_label}</span></td>
                        <td className="px-4 py-2 font-mono" data-testid="whatif-time-to-critical">{r.minutes_to_critical != null ? <span className="flex items-center gap-1.5 text-rose-300"><Timer className="size-3.5" />{fmtMins(r.minutes_to_critical)}</span> : <span className="text-slate-500">—</span>}</td>
                        <td className="px-4 py-2 text-xs text-slate-300">{r.failing_metric ?? "—"}</td>
                        <td className="px-4 py-2 font-mono"><span style={{ color: scoreColor(r.current_health) }}>{r.current_health}</span> → <span style={{ color: scoreColor(r.projected_health) }}>{r.projected_health}</span></td>
                        <td className="px-4 py-2">{r.projected_status === "offline" ? <Pill tone="muted">offline</Pill> : <StatusBadge status={r.projected_status} />}</td>
                      </tr>
                      {open === r.equipment_id && (
                        <tr className="border-b border-line/60 bg-page/50"><td colSpan={6} className="px-6 py-3">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{r.changes.map((c) => (
                            <div key={c.metric} className="rounded-md border border-line px-3 py-2 text-xs">
                              <div className="text-slate-400">{c.label}</div>
                              <div className="font-mono text-slate-100">{c.current} → <span className={c.severity === "critical" ? "text-rose-300" : c.severity === "warning" ? "text-amber-300" : ""}>{c.projected}</span> {c.unit}</div>
                              {c.critical != null && <div className="font-mono text-[10px] text-slate-500">critical at {c.critical}</div>}
                            </div>
                          ))}</div>
                        </td></tr>
                      )}
                    </Fragment>
                  ))}</tbody>
                </table></div>
                {!res.results.some((r) => r.minutes_to_critical != null || r.projected_status !== "ok") && <div className="p-4"><Empty>All equipment stays within limits in this scenario.</Empty></div>}
              </Panel>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
