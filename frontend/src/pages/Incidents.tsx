import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useFacility } from "@/components/FacilityContext";
import { Empty, PageHeader, Panel, Pill, StateBadge, StatusBadge, SyntheticBadge } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiGet, apiPost, errorMessage } from "@/lib/api";
import { fmtAgo, fmtTime } from "@/lib/format";
import type { Alert, Incident } from "@/lib/types";

export default function Incidents() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "incidents";
  const status = params.get("status") ?? "active";
  const { facilityId } = useFacility();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data: incidents = [] } = useQuery({
    queryKey: ["incidents", facilityId, status],
    queryFn: () => apiGet<Incident[]>(`/incidents?facility_id=${facilityId}${status === "all" ? "" : `&status=${status}`}`),
    enabled: !!facilityId, refetchInterval: 15_000,
  });
  const { data: alerts = [] } = useQuery({ queryKey: ["alerts", facilityId], queryFn: () => apiGet<Alert[]>(`/alerts?facility_id=${facilityId}`), enabled: !!facilityId, refetchInterval: 15_000 });
  const ack = useMutation({ mutationFn: (id: string) => apiPost(`/alerts/${id}/acknowledge`), onSuccess: () => qc.invalidateQueries({ queryKey: ["alerts"] }), onError: (e) => toast.error(errorMessage(e)) });
  const openInc = useMutation({
    mutationFn: (id: string) => apiPost<Incident>(`/alerts/${id}/incident`),
    onSuccess: (i) => { qc.invalidateQueries({ queryKey: ["incidents"] }); nav(`/incidents/${i.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); p.set(k, v); setParams(p); };
  return (
    <div className="space-y-6">
      <PageHeader title="Incidents & Alerts" sub={<span className="flex items-center gap-2">Detection groups related alerts into incidents; critical ones open automatically. <SyntheticBadge /></span>} />
      <Tabs value={tab} onValueChange={(v) => set("tab", v as string)}>
        <TabsList>
          <TabsTrigger value="incidents" data-testid="tab-incidents">Incidents</TabsTrigger>
          <TabsTrigger value="alerts" data-testid="tab-alerts">Alerts <span className="ml-1 font-mono text-xs text-slate-500">{alerts.length}</span></TabsTrigger>
        </TabsList>
        <TabsContent value="incidents" className="mt-4 space-y-3">
          <div className="flex gap-2">
            {["active", "resolved", "all"].map((s) => (
              <Button key={s} size="sm" variant={status === s ? "default" : "outline"} onClick={() => set("status", s)} data-testid={`incident-filter-${s}`} className="capitalize">{s}</Button>
            ))}
          </div>
          {!incidents.length && <Empty testId="incidents-empty">No incidents in this view.</Empty>}
          <div className="grid gap-3">
            {incidents.map((i) => (
              <Link key={i.id} to={`/incidents/${i.id}`} data-testid={`incident-row-${i.number}`}
                className={`group flex flex-wrap items-center gap-4 rounded-lg border bg-panel px-4 py-3 transition-colors hover:border-line-2 ${i.severity === "critical" && i.status !== "resolved" ? "animate-glow border-rose-900/70" : "border-line"}`}>
                <span className="font-mono text-lg font-semibold text-slate-500 group-hover:text-sky-300">#{i.number}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-heading font-semibold text-slate-100">{i.title}</div>
                  <div className="text-xs text-slate-500">{i.facility_code} · opened {fmtAgo(i.created_at)} · {i.alert_ids.length} alerts · {i.equipment_ids.length} equipment</div>
                </div>
                {i.root_causes[0] && <Pill tone="info" className="normal-case">{i.root_causes[0].confidence}% {i.root_causes[0].equipment_tag}</Pill>}
                <StatusBadge status={i.severity} />
                <StateBadge state={i.status} testId={`incident-status-${i.number}`} />
              </Link>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="alerts" className="mt-4">
          <Panel bodyClass="p-0" testId="alerts-table">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <tr className="border-b border-line"><th className="px-4 py-2.5">Severity</th><th className="px-4 py-2.5">Alert</th><th className="px-4 py-2.5">Kind</th><th className="px-4 py-2.5">Since</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5 text-right">Actions</th></tr>
                </thead>
                <tbody>
                  {!alerts.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No open alerts.</td></tr>}
                  {alerts.map((a) => (
                    <tr key={a.id} className="border-b border-line/60" data-testid={`alert-row-${a.equipment_tag}-${a.metric}`}>
                      <td className="px-4 py-2"><StatusBadge status={a.severity} /></td>
                      <td className="px-4 py-2"><Link to={`/equipment/${a.equipment_id}`} className="text-slate-200 hover:text-sky-300">{a.message}</Link></td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-400">{a.kind}</td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-400" title={fmtTime(a.created_at)}>{fmtAgo(a.created_at)}</td>
                      <td className="px-4 py-2"><StateBadge state={a.status} /></td>
                      <td className="space-x-2 whitespace-nowrap px-4 py-2 text-right">
                        {a.status === "open" && <Button size="xs" variant="outline" onClick={() => ack.mutate(a.id)} data-testid="alert-ack-button">Acknowledge</Button>}
                        {a.incident_id
                          ? <Link to={`/incidents/${a.incident_id}`} className="text-xs text-sky-400">View incident</Link>
                          : <Button size="xs" onClick={() => openInc.mutate(a.id)} data-testid="alert-open-incident-button">Open incident</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  );
}
