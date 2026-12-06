import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useFacility } from "@/components/FacilityContext";
import { apiGet, apiPost, errorMessage } from "@/lib/api";
import type { Equipment, Technician, Vendor, WorkOrder } from "@/lib/types";

export interface WoDefaults {
  title?: string; equipment_id?: string; incident_id?: string; recommendation_id?: string; priority?: "P1" | "P2" | "P3";
  assignee_type?: "vendor" | "technician"; kind?: "reactive" | "preventive";
}

function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function WorkOrderDialog({ open, onClose, defaults }: { open: boolean; onClose: () => void; defaults: WoDefaults }) {
  const qc = useQueryClient();
  const { facilityId } = useFacility();
  const { data: equipment = [] } = useQuery({ queryKey: ["equipment-list"], queryFn: () => apiGet<Equipment[]>("/equipment"), enabled: open });
  const { data: vendors = [] } = useQuery({ queryKey: ["vendors"], queryFn: () => apiGet<Vendor[]>("/vendors"), enabled: open });
  const { data: techs = [] } = useQuery({ queryKey: ["technicians"], queryFn: () => apiGet<Technician[]>("/technicians"), enabled: open });
  const [f, setF] = useState(() => ({
    title: defaults.title ?? "", description: "", equipment_id: defaults.equipment_id ?? "", priority: defaults.priority ?? "P2",
    kind: defaults.kind ?? "reactive", assignee_type: defaults.assignee_type ?? "vendor", assignee_id: "",
    scheduled_for: localInput(new Date(Date.now() + 2 * 3600_000)), cost_estimate: "0", recurrence_months: "",
  }));
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  const eqOptions = equipment.filter((e) => !facilityId || e.facility_id === facilityId || e.id === f.equipment_id);
  const eq = equipment.find((e) => e.id === f.equipment_id);
  const assignees = f.assignee_type === "vendor"
    ? [...vendors].sort((a, b) => Number(!!eq && b.services.includes(eq.type)) - Number(!!eq && a.services.includes(eq.type))).map((v) => ({ id: v.id, label: v.name }))
    : techs.map((t) => ({ id: t.user_id, label: t.name }));
  const create = useMutation({
    mutationFn: () => apiPost<WorkOrder>("/work-orders", {
      title: f.title, description: f.description, equipment_id: f.equipment_id, incident_id: defaults.incident_id ?? null,
      recommendation_id: defaults.recommendation_id ?? null, kind: f.kind, priority: f.priority, assignee_type: f.assignee_type,
      assignee_id: f.assignee_id, scheduled_for: new Date(f.scheduled_for).toISOString(), cost_estimate: Number(f.cost_estimate) || 0,
      recurrence_months: f.kind === "preventive" && f.recurrence_months ? Number(f.recurrence_months) : null,
    }),
    onSuccess: (w) => {
      toast.success(`WO-${w.number} created${w.status === "pending_approval" ? " — awaiting manager approval" : ""}`);
      ["work-orders", "incident", "notifications", "equipment"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const ready = f.title && f.equipment_id && f.assignee_id && f.scheduled_for;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-line bg-panel-2 sm:max-w-lg" data-testid="work-order-dialog">
        <DialogHeader><DialogTitle>New work order</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5"><Label>Title</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} data-testid="wo-title-input" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label>Equipment</Label>
              <Select value={f.equipment_id} onValueChange={(v: string) => set("equipment_id", v)}>
                <SelectTrigger data-testid="wo-equipment-select"><SelectValue>{(v) => equipment.find((e) => e.id === v)?.tag ?? "Select"}</SelectValue></SelectTrigger>
                <SelectContent>{eqOptions.map((e) => <SelectItem key={e.id} value={e.id}>{e.tag}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="grid gap-1.5"><Label>Priority</Label>
              <Select value={f.priority} onValueChange={(v: string) => set("priority", v)}>
                <SelectTrigger data-testid="wo-priority-select"><SelectValue /></SelectTrigger>
                <SelectContent>{["P1", "P2", "P3"].map((p) => <SelectItem key={p} value={p}>{p}{p === "P1" ? " · critical" : ""}</SelectItem>)}</SelectContent>
              </Select></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label>Assign to</Label>
              <Select value={f.assignee_type} onValueChange={(v: string) => setF((s) => ({ ...s, assignee_type: v as "vendor" | "technician", assignee_id: "" }))}>
                <SelectTrigger data-testid="wo-assignee-type-select"><SelectValue>{(v) => (v === "vendor" ? "Vendor" : "Technician")}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="vendor">Vendor</SelectItem><SelectItem value="technician">Technician</SelectItem></SelectContent>
              </Select></div>
            <div className="grid gap-1.5"><Label>{f.assignee_type === "vendor" ? "Vendor" : "Technician"}</Label>
              <Select value={f.assignee_id} onValueChange={(v: string) => set("assignee_id", v)}>
                <SelectTrigger data-testid="wo-assignee-select"><SelectValue>{(v) => assignees.find((a) => a.id === v)?.label ?? (assignees.length ? "Select" : "None available")}</SelectValue></SelectTrigger>
                <SelectContent>{assignees.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}</SelectContent>
              </Select></div>
          </div>
          {f.assignee_type === "technician" && !techs.length && <p className="text-xs text-amber-300">No technicians yet — an admin can give a user the Technician role.</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label>Scheduled for</Label><Input type="datetime-local" value={f.scheduled_for} onChange={(e) => set("scheduled_for", e.target.value)} data-testid="wo-schedule-input" /></div>
            <div className="grid gap-1.5"><Label>Cost estimate (USD)</Label><Input type="number" min="0" value={f.cost_estimate} onChange={(e) => set("cost_estimate", e.target.value)} data-testid="wo-cost-input" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label>Type</Label>
              <Select value={f.kind} onValueChange={(v: string) => set("kind", v)}>
                <SelectTrigger data-testid="wo-kind-select"><SelectValue>{(v) => (v === "preventive" ? "Preventive" : "Reactive")}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="reactive">Reactive</SelectItem><SelectItem value="preventive">Preventive</SelectItem></SelectContent>
              </Select></div>
            {f.kind === "preventive" && <div className="grid gap-1.5"><Label>Repeat every (months)</Label><Input type="number" min="1" value={f.recurrence_months} onChange={(e) => set("recurrence_months", e.target.value)} data-testid="wo-recurrence-input" /></div>}
          </div>
          <div className="grid gap-1.5"><Label>Notes</Label><Textarea rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} data-testid="wo-description-input" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || create.isPending} onClick={() => create.mutate()} data-testid="wo-submit-button">Create work order</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
