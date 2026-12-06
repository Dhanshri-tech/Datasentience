import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useFacility, useMeta } from "@/components/FacilityContext";
import { Empty, HealthGauge, Kpi, PageHeader, Panel, StateBadge, StatusBadge, SyntheticBadge } from "@/components/ds";
import { SeriesChart } from "@/components/charts";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiGet } from "@/lib/api";
import { fmtAgo, fmtTime, scoreColor } from "@/lib/format";
import type { EnvPoint, EqStatus, FacilityOverview } from "@/lib/types";

export default function FacilityPage() {
  const { facilityId, current } = useFacility();
  const { data: meta } = useMeta();
  const [filter, setFilter] = useState<"all" | EqStatus>("all");
  const { data } = useQuery({ queryKey: ["facility-overview", facilityId], queryFn: () => apiGet<FacilityOverview>(`/facilities/${facilityId}/overview`), enabled: !!facilityId, refetchInterval: 15_000 });
  const { data: env = [] } = useQuery({ queryKey: ["facility-env", facilityId], queryFn: () => apiGet<EnvPoint[]>(`/facilities/${facilityId}/environment`), enabled: !!facilityId, refetchInterval: 30_000 });
  const eqs = (data?.equipment_list ?? []).filter((e) => filter === "all" || e.status === filter);
  return (
    <div className="space-y-6">
      <PageHeader title={current?.name ?? "Facility"} sub={<span className="flex items-center gap-2">{current?.location} <SyntheticBadge /></span>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="col-span-2 row-span-2 flex items-center justify-center rounded-lg border border-line bg-panel p-3 md:col-span-1"><HealthGauge score={data?.scores.overall ?? 0} label="Health" testId="facility-health-gauge" /></div>
        <Kpi label="PUE" value={data?.pue.toFixed(2) ?? "—"} testId="facility-kpi-pue" />
        <Kpi label="IT load" value={`${data?.it_kw.toFixed(0) ?? "—"} kW`} testId="facility-kpi-it" />
        <Kpi label="Total power" value={`${data?.total_kw.toFixed(0) ?? "—"} kW`} />
        <Kpi label="Open incidents" value={data?.open_incidents ?? "—"} testId="facility-kpi-incidents" />
        <Kpi label="Cooling" value={data?.scores.cooling.score ?? "—"} tone={data ? scoreColor(data.scores.cooling.score) : undefined} />
        <Kpi label="Power" value={data?.scores.power.score ?? "—"} tone={data ? scoreColor(data.scores.power.score) : undefined} />
        <Kpi label="Environment" value={data?.scores.environment.score ?? "—"} tone={data ? scoreColor(data.scores.environment.score) : undefined} />
        <Kpi label="Alerts crit / warn" value={`${data?.alerts.critical ?? 0} / ${data?.alerts.warning ?? 0}`} />
        <Kpi label="Uptime 30d" value={`${data?.uptime.toFixed(2) ?? "—"}%`} />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Rack inlet temperature (°C) · last hour" testId="facility-temp-chart">
          <SeriesChart data={env as unknown as Record<string, unknown>[]} lines={[{ key: "max_inlet_temp", color: "#F43F5E", name: "Hottest rack" }, { key: "inlet_temp", color: "#06B6D4", name: "Average" }]} />
        </Panel>
        <Panel title="Power (kW) · last hour" testId="facility-power-chart">
          <SeriesChart data={(data?.power_series ?? []) as unknown as Record<string, unknown>[]} lines={[{ key: "total_kw", color: "#3B82F6", name: "Total" }, { key: "it_kw", color: "#8B5CF6", name: "IT" }]} />
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <Panel className="xl:col-span-8" title="Equipment" bodyClass="p-0" testId="equipment-table"
          action={
            <Tabs value={filter} onValueChange={(v) => setFilter(v as "all" | EqStatus)}>
              <TabsList>
                {(["all", "ok", "warning", "critical"] as const).map((f) => (
                  <TabsTrigger key={f} value={f} data-testid={`equipment-filter-${f}`} className="text-xs capitalize">{f === "ok" ? "OK" : f}</TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                <tr className="border-b border-line"><th className="px-4 py-2.5">Tag</th><th className="px-4 py-2.5">Type</th><th className="px-4 py-2.5">Health</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Latest readings</th></tr>
              </thead>
              <tbody>
                {eqs.map((e) => (
                  <tr key={e.id} className="border-b border-line/60 transition-colors hover:bg-panel-2/60" data-testid={`equipment-row-${e.tag}`}>
                    <td className="px-4 py-2"><Link to={`/equipment/${e.id}`} className="font-mono text-sky-300 hover:underline">{e.tag}</Link></td>
                    <td className="px-4 py-2 text-slate-400">{meta?.types[e.type]}</td>
                    <td className="px-4 py-2 font-mono font-semibold" style={{ color: scoreColor(e.health) }}>{e.health}</td>
                    <td className="px-4 py-2"><StatusBadge status={e.status} /></td>
                    <td className="px-4 py-2 font-mono text-xs text-slate-400">
                      {Object.entries(e.last ?? {}).map(([m, v]) => `${meta?.metrics[m]?.label.split(" ")[0] ?? m} ${v}${meta?.metrics[m]?.unit === "%" ? "%" : ""}`).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <div className="space-y-5 xl:col-span-4">
          <Panel title="Current alerts" testId="facility-alerts">
            <div className="max-h-[340px] space-y-2 overflow-y-auto">
              {!data?.alert_list.length && <Empty>No open alerts.</Empty>}
              {data?.alert_list.map((a) => (
                <Link key={a.id} to={a.incident_id ? `/incidents/${a.incident_id}` : `/equipment/${a.equipment_id}`} className="block rounded-md border border-line bg-panel-2/40 px-3 py-2 hover:bg-panel-2">
                  <div className="flex items-center gap-2"><StatusBadge status={a.severity} /><span className="font-mono text-[11px] text-slate-500">{fmtAgo(a.created_at)}</span></div>
                  <div className="mt-1 text-xs text-slate-300">{a.message}</div>
                </Link>
              ))}
            </div>
          </Panel>
          <Panel title="Upcoming maintenance" testId="facility-maintenance">
            <div className="space-y-2">
              {!data?.maintenance.length && <Empty>Nothing scheduled.</Empty>}
              {data?.maintenance.map((w) => (
                <div key={w.id} className="flex items-start justify-between gap-2 rounded-md border border-line px-3 py-2">
                  <div className="min-w-0"><div className="truncate text-sm">{w.title}</div><div className="font-mono text-[11px] text-slate-500">{fmtTime(w.scheduled_for)} · {w.assignee_name}</div></div>
                  <StateBadge state={w.status} />
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
