import { format, formatDistanceToNowStrict } from "date-fns";
import type { Role } from "./types";

export const fmtTime = (ts?: string | null) => (ts ? format(new Date(ts), "dd MMM yyyy, HH:mm") : "—");
export const fmtClock = (ts: string) => format(new Date(ts), "HH:mm");
export const fmtDate = (ts?: string | null) => (ts ? format(new Date(ts), "dd MMM yyyy") : "—");
export const fmtAgo = (ts?: string | null) => (ts ? `${formatDistanceToNowStrict(new Date(ts))} ago` : "—");
export const usd = (n?: number | null) => (n == null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`);

export const can = {
  dashboard: (r?: Role) => r === "admin" || r === "manager" || r === "operator",
  approveCritical: (r?: Role) => r === "admin" || r === "manager",
  sendEmail: (r?: Role) => r === "admin" || r === "manager",
  reports: (r?: Role) => r === "admin" || r === "manager",
  admin: (r?: Role) => r === "admin",
};

export function scoreColor(score: number) {
  return score >= 80 ? "#10B981" : score >= 60 ? "#F59E0B" : "#F43F5E";
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
