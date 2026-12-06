import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight, Plus, Repeat } from "lucide-react";
import { useFacility, useMe } from "@/components/FacilityContext";
import { PageHeader, Panel, StateBadge } from "@/components/ds";
import WorkOrderDialog from "@/components/WorkOrderDialog";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiGet } from "@/lib/api";
import { fmtTime, usd } from "@/lib/format";
import type { WorkOrder } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function Maintenance() {
  const { data: me } = useMe();
  const { facilityId } = useFacility();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [creating, setCreating] = useState(false);
  const tech = me?.role === "technician";
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const { data: rows = [] } = useQuery({
    queryKey: ["work-orders", "calendar", tech ? "mine" : facilityId, month.toISOString()],
    queryFn: () => apiGet<WorkOrder[]>(`/work-orders?${tech ? "" : `facility_id=${facilityId}&`}start=${encodeURIComponent(gridStart.toISOString())}&end=${encodeURIComponent(gridEnd.toISOString())}`),
    enabled: !!me && (tech || !!facilityId),
  });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });
  return (
    <div className="space-y-6">
      <PageHeader title="Maintenance Planner" sub="Reactive and preventive tasks. Preventive tasks repeat automatically when completed."
        actions={<>
          <Button variant="outline" size="icon" onClick={() => setMonth((m) => addMonths(m, -1))} data-testid="calendar-prev-button"><ChevronLeft className="size-4" /></Button>
          <span className="min-w-[140px] text-center font-heading font-semibold" data-testid="calendar-month-label">{format(month, "MMMM yyyy")}</span>
          <Button variant="outline" size="icon" onClick={() => setMonth((m) => addMonths(m, 1))} data-testid="calendar-next-button"><ChevronRight className="size-4" /></Button>
          {!tech && <Button onClick={() => setCreating(true)} data-testid="calendar-new-task-button"><Plus className="size-4" /> Plan task</Button>}
        </>} />
      <div className="flex gap-4 text-xs text-slate-400">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-violet-500" /> Preventive</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-rose-500" /> Reactive</span>
      </div>
      <Panel bodyClass="p-0" testId="maintenance-calendar">
        <div className="grid grid-cols-7 border-b border-line text-center text-[11px] uppercase tracking-wider text-slate-500">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const items = rows.filter((w) => isSameDay(new Date(w.scheduled_for), d));
            return (
              <div key={d.toISOString()} className={cn("min-h-[104px] border-b border-r border-line/70 p-1.5", !isSameMonth(d, month) && "bg-page/60 opacity-50")}>
                <div className={cn("mb-1 text-right font-mono text-[11px]", isSameDay(d, new Date()) ? "text-sky-300" : "text-slate-500")}>{format(d, "d")}</div>
                <div className="space-y-1">
                  {items.map((w) => (
                    <Popover key={w.id}>
                      <PopoverTrigger data-testid={`calendar-item-${w.number}`}
                        className={cn("block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] transition-opacity hover:opacity-80",
                          w.kind === "preventive" ? "bg-violet-500/20 text-violet-200" : "bg-rose-500/20 text-rose-200", w.status === "completed" && "line-through opacity-60")}>
                        {w.recurrence_months && <Repeat className="mr-1 inline size-2.5" />}{w.equipment_tag} · {w.title}
                      </PopoverTrigger>
                      <PopoverContent className="w-72 border-line bg-panel-2 text-sm">
                        <div className="font-medium">WO-{w.number} · {w.title}</div>
                        <div className="mt-1 text-xs text-slate-400">{fmtTime(w.scheduled_for)} · {w.assignee_name}</div>
                        <div className="mt-2 flex items-center gap-2"><StateBadge state={w.status} /><span className="text-xs text-slate-400">{w.kind}{w.recurrence_months ? ` · every ${w.recurrence_months} months` : ""} · {usd(w.cost_estimate)}</span></div>
                      </PopoverContent>
                    </Popover>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
      {creating && <WorkOrderDialog open onClose={() => setCreating(false)} defaults={{ kind: "preventive", priority: "P3", title: "Preventive maintenance" }} />}
    </div>
  );
}
