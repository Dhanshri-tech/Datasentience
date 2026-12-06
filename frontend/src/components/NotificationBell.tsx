import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertOctagon, Bell, CalendarClock, ClockAlert, ShieldCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiGet, apiPost } from "@/lib/api";
import { fmtAgo, fmtTime } from "@/lib/format";
import type { Notifications } from "@/lib/types";

const ICON = { critical_alert: AlertOctagon, sla_overdue: ClockAlert, pending_approval: ShieldCheck, maintenance: CalendarClock };
const COLOR = { critical_alert: "text-rose-400", sla_overdue: "text-amber-400", pending_approval: "text-sky-400", maintenance: "text-slate-400" };

export default function NotificationBell() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["notifications"], queryFn: () => apiGet<Notifications>("/notifications"), refetchInterval: 20_000 });
  const seen = useMutation({ mutationFn: () => apiPost("/notifications/seen"), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o && data?.unread) seen.mutate(); }}>
      <PopoverTrigger data-testid="notification-bell" className="relative inline-flex size-9 items-center justify-center rounded-md border border-line bg-panel text-slate-300 transition-colors hover:border-line-2 hover:text-white">
        <Bell className="size-4" />
        {!!data?.unread && (
          <span data-testid="notification-unread-count" className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-rose-500 px-1 text-center font-mono text-[10px] font-bold leading-[18px] text-white">
            {data.unread > 99 ? "99+" : data.unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[380px] border-line bg-panel-2 p-0">
        <div className="border-b border-line px-4 py-3 font-heading text-sm font-semibold">Notifications</div>
        <div className="max-h-[420px] overflow-y-auto" data-testid="notification-list">
          {!data?.items.length && <div className="px-4 py-8 text-center text-sm text-slate-500">You're all caught up.</div>}
          {data?.items.map((n) => {
            const Icon = ICON[n.kind];
            return (
              <Link key={n.id} to={n.link} onClick={() => setOpen(false)} data-testid={`notification-item-${n.kind}`}
                className="flex gap-3 border-b border-line/60 px-4 py-3 transition-colors hover:bg-panel">
                <Icon className={`mt-0.5 size-4 shrink-0 ${COLOR[n.kind]}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                    <span className="truncate">{n.title}</span>
                    {n.unread && <span className="size-1.5 shrink-0 rounded-full bg-sky-400" />}
                  </div>
                  <div className="line-clamp-2 text-xs text-slate-400">{n.detail}</div>
                  <div className="mt-1 font-mono text-[10px] text-slate-500">{n.kind === "maintenance" ? fmtTime(n.ts) : fmtAgo(n.ts)}</div>
                </div>
              </Link>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
