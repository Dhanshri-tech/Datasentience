import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Mail, Pencil, Phone, Plus, Search } from "lucide-react";
import { useMe, useMeta } from "@/components/FacilityContext";
import { Empty, PageHeader, Pill } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiGet, apiPost, apiPut, errorMessage } from "@/lib/api";
import { can } from "@/lib/format";
import type { EqType, Vendor } from "@/lib/types";

const TYPES: EqType[] = ["crac", "ups", "pdu", "rack", "server"];
type Form = { name: string; contact_name: string; email: string; phone: string; services: EqType[]; sla_hours: string };
const blank: Form = { name: "", contact_name: "", email: "", phone: "", services: [], sla_hours: "8" };

export default function Vendors() {
  const { data: me } = useMe();
  const { data: meta } = useMeta();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<{ id?: string; f: Form } | null>(null);
  const { data: vendors = [] } = useQuery({ queryKey: ["vendors"], queryFn: () => apiGet<Vendor[]>("/vendors") });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...edit!.f, sla_hours: Number(edit!.f.sla_hours) || 8 };
      return edit!.id ? apiPut(`/vendors/${edit!.id}`, body) : apiPost("/vendors", body);
    },
    onSuccess: () => { toast.success("Vendor saved"); setEdit(null); qc.invalidateQueries({ queryKey: ["vendors"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const list = vendors.filter((v) => `${v.name} ${v.contact_name} ${v.services.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  const setF = (patch: Partial<Form>) => setEdit((e) => (e ? { ...e, f: { ...e.f, ...patch } } : e));
  return (
    <div className="space-y-6">
      <PageHeader title="Vendor Directory" sub="Service contacts and the equipment they cover. Vendor emails only go to the addresses stored here."
        actions={can.admin(me?.role) && <Button onClick={() => setEdit({ f: blank })} data-testid="vendor-add-button"><Plus className="size-4" /> Add vendor</Button>} />
      <div className="relative max-w-sm"><Search className="absolute left-3 top-2.5 size-4 text-slate-500" />
        <Input className="pl-9" placeholder="Search vendors or services" value={q} onChange={(e) => setQ(e.target.value)} data-testid="vendor-search-input" /></div>
      {!list.length && <Empty>No vendors found.</Empty>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list.map((v) => (
          <div key={v.id} className="rounded-lg border border-line bg-panel p-5 transition-colors hover:border-line-2" data-testid={`vendor-card-${v.name.split(" ")[0].toLowerCase()}`}>
            <div className="flex items-start justify-between gap-2">
              <div><div className="font-heading text-base font-semibold">{v.name}</div><div className="text-sm text-slate-400">{v.contact_name}</div></div>
              {can.admin(me?.role) && <Button size="icon-sm" variant="ghost" onClick={() => setEdit({ id: v.id, f: { ...v, sla_hours: String(v.sla_hours) } })} data-testid="vendor-edit-button"><Pencil className="size-3.5" /></Button>}
            </div>
            <div className="mt-3 space-y-1 text-sm">
              <div className="flex items-center gap-2 font-mono text-xs text-slate-300"><Mail className="size-3.5 text-slate-500" />{v.email}</div>
              <div className="flex items-center gap-2 font-mono text-xs text-slate-300"><Phone className="size-3.5 text-slate-500" />{v.phone || "—"}</div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">{v.services.map((s) => <Pill key={s} tone="info">{meta?.types[s] ?? s}</Pill>)}</div>
            <div className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-3 text-center">
              {[["SLA", `${v.sla_hours}h`], ["Equip.", v.equipment_count], ["Open WOs", v.open_work_orders], ["Emails", v.emails_sent]].map(([l, val]) => (
                <div key={l as string}><div className="font-mono text-base font-semibold">{val}</div><div className="text-[10px] uppercase tracking-wider text-slate-500">{l}</div></div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="border-line bg-panel-2" data-testid="vendor-dialog">
          <DialogHeader><DialogTitle>{edit?.id ? "Edit vendor" : "Add vendor"}</DialogTitle></DialogHeader>
          {edit && <div className="grid gap-3">
            <div className="grid gap-1.5"><Label>Company</Label><Input value={edit.f.name} onChange={(e) => setF({ name: e.target.value })} data-testid="vendor-name-input" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5"><Label>Contact</Label><Input value={edit.f.contact_name} onChange={(e) => setF({ contact_name: e.target.value })} data-testid="vendor-contact-input" /></div>
              <div className="grid gap-1.5"><Label>SLA (hours)</Label><Input type="number" min="1" value={edit.f.sla_hours} onChange={(e) => setF({ sla_hours: e.target.value })} data-testid="vendor-sla-input" /></div>
            </div>
            <div className="grid gap-1.5"><Label>Email</Label><Input type="email" value={edit.f.email} onChange={(e) => setF({ email: e.target.value })} data-testid="vendor-email-input" /></div>
            <div className="grid gap-1.5"><Label>Phone</Label><Input value={edit.f.phone} onChange={(e) => setF({ phone: e.target.value })} data-testid="vendor-phone-input" /></div>
            <div className="grid gap-1.5"><Label>Services</Label>
              <div className="flex flex-wrap gap-3">{TYPES.map((t) => (
                <label key={t} className="flex items-center gap-1.5 text-sm"><Checkbox checked={edit.f.services.includes(t)} data-testid={`vendor-service-${t}`}
                  onCheckedChange={(c) => setF({ services: c ? [...edit.f.services, t] : edit.f.services.filter((s) => s !== t) })} />{meta?.types[t]}</label>
              ))}</div></div>
          </div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button disabled={!edit?.f.name || !edit?.f.email || save.isPending} onClick={() => save.mutate()} data-testid="vendor-save-button">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
