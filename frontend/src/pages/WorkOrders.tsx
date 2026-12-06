import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useFacility, useMe } from "@/components/FacilityContext";
import { Empty, PageHeader, Panel, Pill, StateBadge } from "@/components/ds";
import WorkOrderDialog from "@/components/WorkOrderDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPatch, apiPost, errorMessage } from "@/lib/api";
import { can, fmtTime, usd } from "@/lib/format";
import type { WorkOrder } from "@/lib/types";

export default function WorkOrders() {
  const { data: me } = useMe();
  const { facilityId } = useFacility();
  const qc = useQueryClient();
  const [status, setStatus] = useState("open");
  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState<WorkOrder | null>(null);
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const tech = me?.role === "technician";
  const { data: rows = [], isError } = useQuery({
    queryKey: ["work-orders", tech ? "mine" : facilityId, status],
    queryFn: () => apiGet<WorkOrder[]>(`/work-orders?${tech ? "" : `facility_id=${facilityId}&`}${status === "all" ? "" : `status=${status}`}`),
    enabled: !!me && (tech || !!facilityId), refetchInterval: 20_000,
  });
  const inv = () => ["work-orders", "notifications", "incident"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const patch = useMutation({
    mutationFn: (v: { id: string; status?: string; cost_actual?: number; note?: string }) => apiPatch<WorkOrder>(`/work-orders/${v.id}`, v),
    onSuccess: (w) => { toast.success(`WO-${w.number} updated`); setCompleting(null); setCost(""); setNote(""); inv(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const approve = useMutation({ mutationFn: (id: string) => apiPost(`/work-orders/${id}/approve`), onSuccess: () => { toast.success("Approved"); inv(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <div className="space-y-6">
      <PageHeader title={tech ? "My Work Orders" : "Work Orders"} sub={tech ? "Work assigned to you. Update status as you go." : "Reactive and preventive work, assignments, approvals and costs (USD)."}
        actions={!tech && <Button onClick={() => setCreating(true)} data-testid="new-work-order-button"><Plus className="size-4" /> New work order</Button>} />
      <div className="flex gap-2">
        {[["open", "Open"], ["completed", "Completed"], ["all", "All"]].map(([v, l]) => (
          <Button key={v} size="sm" variant={status === v ? "default" : "outline"} onClick={() => setStatus(v)} data-testid={`wo-filter-${v}`}>{l}</Button>
        ))}
      </div>
      {isError && <Empty>Work orders are unavailable right now.</Empty>}
      <Panel bodyClass="p-0" testId="work-orders-table">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
              <tr className="border-b border-line">{["WO", "Title", "Equipment", "Priority", "Assignee", "Scheduled", "Cost est / actual", "Status", ""].map((h) => <th key={h} className="px-4 py-2.5 whitespace-nowrap">{h}</th>)}</tr>
            </thead>
            <tbody>
              {!rows.length && <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-500" data-testid="work-orders-empty">No work orders in this view.</td></tr>}
              {rows.map((w) => (
                <tr key={w.id} className="border-b border-line/60 align-top" data-testid={`wo-row-${w.number}`}>
                  <td className="px-4 py-2.5 font-mono text-slate-400">WO-{w.number}</td>
                  <td className="px-4 py-2.5"><div className="text-slate-100">{w.title}</div>
                    <div className="text-xs text-slate-500">{w.kind}{w.recurrence_months ? ` · repeats every ${w.recurrence_months} mo` : ""}{w.incident_id && !tech ? <> · <Link className="text-sky-400" to={`/incidents/${w.incident_id}`}>incident</Link></> : ""}</div>
                    {w.notes.slice(-1).map((n) => <div key={n.ts} className="mt-1 text-xs text-slate-400">“{n.text}” — {n.by}</div>)}</td>
                  <td className="px-4 py-2.5 font-mono text-sky-300"><Link to={`/equipment/${w.equipment_id}`}>{w.equipment_tag}</Link></td>
                  <td className="px-4 py-2.5"><Pill tone={w.priority === "P1" ? "critical" : w.priority === "P2" ? "warning" : "muted"}>{w.priority}</Pill></td>
                  <td className="px-4 py-2.5 text-slate-300">{w.assignee_name}<div className="text-xs text-slate-500">{w.assignee_type}</div></td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-400 whitespace-nowrap">{fmtTime(w.scheduled_for)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-300 whitespace-nowrap">{usd(w.cost_estimate)} / {usd(w.cost_actual)}</td>
                  <td className="px-4 py-2.5"><StateBadge state={w.status} testId={`wo-status-${w.number}`} /></td>
                  <td className="space-x-1.5 px-4 py-2.5 text-right whitespace-nowrap">
                    {w.status === "pending_approval" && can.approveCritical(me?.role) && <Button size="xs" onClick={() => approve.mutate(w.id)} data-testid="wo-approve-button">Approve</Button>}
                    {w.status === "scheduled" && <Button size="xs" variant="outline" onClick={() => patch.mutate({ id: w.id, status: "in_progress" })} data-testid="wo-start-button">Start</Button>}
                    {(w.status === "scheduled" || w.status === "in_progress") && <Button size="xs" onClick={() => { setCompleting(w); setCost(String(w.cost_estimate || "")); }} data-testid="wo-complete-button">Complete</Button>}
                    {!tech && (w.status === "scheduled" || w.status === "pending_approval") && <Button size="xs" variant="ghost" onClick={() => patch.mutate({ id: w.id, status: "cancelled" })} data-testid="wo-cancel-button">Cancel</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {creating && <WorkOrderDialog open onClose={() => setCreating(false)} defaults={{}} />}
      <Dialog open={!!completing} onOpenChange={(o) => !o && setCompleting(null)}>
        <DialogContent className="border-line bg-panel-2" data-testid="wo-complete-dialog">
          <DialogHeader><DialogTitle>Complete WO-{completing?.number}</DialogTitle></DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5"><Label>Actual cost (USD)</Label><Input type="number" min="0" value={cost} onChange={(e) => setCost(e.target.value)} data-testid="wo-actual-cost-input" /></div>
            <div className="grid gap-1.5"><Label>Completion note</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} data-testid="wo-note-input" /></div>
            {completing?.recurrence_months && <p className="text-xs text-sky-300">The next occurrence will be scheduled in {completing.recurrence_months} months.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCompleting(null)}>Cancel</Button>
            <Button disabled={patch.isPending} onClick={() => completing && patch.mutate({ id: completing.id, status: "completed", cost_actual: cost ? Number(cost) : undefined, note: note || undefined })} data-testid="wo-complete-confirm">Mark completed</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
