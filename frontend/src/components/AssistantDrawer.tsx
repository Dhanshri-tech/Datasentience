import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Bot, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiPost, errorMessage } from "@/lib/api";
import type { AssistantReply } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Msg { role: "user" | "bot"; text: string; sources?: string[]; answered?: boolean }
const CHIPS = ["Current PUE for DC-A", "Highest-risk equipment", "Open alerts", "Explain incident #7", "Suggest maintenance for CRAC-04"];

export default function AssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "bot", text: "Operations assistant. I answer from live (synthetic) data only — and say so when I can't. Try a question below." },
  ]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const ask = useMutation({
    mutationFn: (q: string) => apiPost<AssistantReply>("/assistant", { message: q }),
    onSuccess: (r) => setMsgs((m) => [...m, { role: "bot", text: r.answer, sources: r.sources, answered: r.answered }]),
    onError: (e) => setMsgs((m) => [...m, { role: "bot", text: errorMessage(e), answered: false }]),
  });
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);
  const submit = (q: string) => {
    if (!q.trim() || ask.isPending) return;
    setMsgs((m) => [...m, { role: "user", text: q }]);
    setText("");
    ask.mutate(q);
  };
  return (
    <aside data-testid="assistant-drawer"
      className={cn("fixed right-0 top-0 z-40 flex h-screen w-full max-w-[400px] flex-col border-l border-line bg-[#0D131F]/95 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-in-out",
        open ? "translate-x-0" : "translate-x-full")} aria-hidden={!open}>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-md bg-sky-500/15 text-sky-400"><Bot className="size-4" /></span>
          <div>
            <div className="font-heading text-sm font-semibold">Operations Assistant</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Rule-based · Phase 1</div>
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} data-testid="assistant-close-button"><X className="size-4" /></Button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" data-testid="assistant-messages">
        {msgs.map((m, i) => (
          <div key={i} className={cn("max-w-[90%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap", m.role === "user"
            ? "ml-auto bg-sky-600/90 text-white" : m.answered === false ? "border border-amber-800/50 bg-amber-950/30 text-amber-100" : "border border-line bg-panel text-slate-200")}
            data-testid={m.role === "bot" ? "assistant-bot-message" : "assistant-user-message"}>
            {m.text}
            {!!m.sources?.length && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {m.sources.map((s) => (
                  <Link key={s} to={s} onClick={onClose} className="rounded border border-line-2 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:bg-line">Open ↗</Link>
                ))}
              </div>
            )}
          </div>
        ))}
        {ask.isPending && <div className="font-mono text-xs text-slate-500">querying live data<span className="animate-blink">_</span></div>}
        <div ref={end} />
      </div>
      <div className="border-t border-line p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {CHIPS.map((c) => (
            <button key={c} onClick={() => submit(c)} data-testid="assistant-chip"
              className="rounded-full border border-line-2 bg-panel px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-sky-600 hover:text-sky-200">{c}</button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about PUE, risk, incidents…" data-testid="assistant-input" />
          <Button type="submit" size="icon" disabled={ask.isPending} data-testid="assistant-send-button"><Send className="size-4" /></Button>
        </form>
      </div>
    </aside>
  );
}
