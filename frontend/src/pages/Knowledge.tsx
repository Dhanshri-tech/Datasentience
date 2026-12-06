import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, FileText, Search, Trash2, Upload } from "lucide-react";
import { useMe, useMeta } from "@/components/FacilityContext";
import { Empty, PageHeader, Panel, Pill } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiBlob, apiDelete, apiGet, apiUpload, errorMessage } from "@/lib/api";
import { can, fmtAgo } from "@/lib/format";
import type { EqType, KbCitation, KbDocument } from "@/lib/types";

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

async function openDoc(id: string, name: string) {
  try {
    const url = URL.createObjectURL(await apiBlob(`/kb/documents/${id}/file`));
    const a = document.createElement("a");
    a.href = url;
    if (!name.toLowerCase().endsWith(".pdf")) a.download = name;
    else a.target = "_blank";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export default function Knowledge() {
  const { data: me } = useMe();
  const { data: meta } = useMeta();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [eqType, setEqType] = useState("any");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { data: docs = [] } = useQuery({ queryKey: ["kb-docs"], queryFn: () => apiGet<KbDocument[]>("/kb/documents") });
  const { data: hits = [], isFetching } = useQuery({
    queryKey: ["kb-search", query], queryFn: () => apiGet<KbCitation[]>(`/kb/search?q=${encodeURIComponent(query)}`), enabled: query.length > 1,
  });
  const upload = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append("file", file!);
      form.append("title", title);
      form.append("equipment_type", eqType === "any" ? "" : eqType);
      return apiUpload<KbDocument>("/kb/documents", form);
    },
    onSuccess: (d) => {
      toast.success(`“${d.title}” indexed · ${d.passages} passages`);
      setFile(null); setTitle(""); if (input.current) input.current.value = "";
      qc.invalidateQueries({ queryKey: ["kb-docs"] }); qc.invalidateQueries({ queryKey: ["kb-search"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/kb/documents/${id}`),
    onSuccess: () => { toast.success("Document removed"); qc.invalidateQueries({ queryKey: ["kb-docs"] }); qc.invalidateQueries({ queryKey: ["kb-search"] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Manuals & SOPs" sub="Upload equipment manuals and procedures. The assistant answers from them with document and page citations." />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel className="lg:col-span-5" title="Upload a document" testId="kb-upload-panel">
          <div className="grid gap-3">
            <button type="button" onClick={() => input.current?.click()} data-testid="kb-file-dropzone"
              className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-2 bg-page/50 px-4 py-6 text-sm text-slate-400 transition-colors hover:border-sky-600 hover:text-sky-200">
              <Upload className="size-5" />
              {file ? <span className="text-slate-100">{file.name} · {kb(file.size)}</span> : <span>Choose a PDF or Word (.docx) file · max 20 MB</span>}
            </button>
            <input ref={input} type="file" accept=".pdf,.docx" className="hidden" data-testid="kb-file-input"
              onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.(pdf|docx)$/i, "")); }} />
            <div className="grid gap-1.5"><Label>Title</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Liebert DS-70 service manual" data-testid="kb-title-input" /></div>
            <div className="grid gap-1.5"><Label>Equipment type (optional)</Label>
              <Select value={eqType} onValueChange={(v: string) => setEqType(v)}>
                <SelectTrigger data-testid="kb-type-select"><SelectValue>{(v) => (v === "any" ? "All equipment" : meta?.types[v as EqType] ?? v)}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="any">All equipment</SelectItem>{Object.entries(meta?.types ?? {}).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select></div>
            <Button disabled={!file || upload.isPending} onClick={() => upload.mutate()} data-testid="kb-upload-button">{upload.isPending ? "Uploading & indexing…" : "Upload & index"}</Button>
            <p className="text-xs text-slate-500">Text is extracted per page (PDF) or per heading section (Word). Scanned PDFs without a text layer can't be searched yet.</p>
          </div>
        </Panel>
        <Panel className="lg:col-span-7" title="Search manuals" testId="kb-search-panel">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
            <div className="relative flex-1"><Search className="absolute left-3 top-2.5 size-4 text-slate-500" />
              <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. replace fan belt, battery impedance test" data-testid="kb-search-input" /></div>
            <Button type="submit" data-testid="kb-search-button">Search</Button>
          </form>
          <div className="mt-4 space-y-2.5" data-testid="kb-search-results">
            {query && !isFetching && !hits.length && <Empty>No passages match “{query}”.</Empty>}
            {hits.map((h, i) => (
              <div key={h.doc_id + h.location + i} className="rounded-md border border-line bg-panel-2/40 p-3" data-testid="kb-search-hit">
                <div className="mb-1 flex items-center gap-2 text-xs">
                  <span className="font-mono text-sky-300">[{i + 1}]</span>
                  <button className="font-medium text-slate-100 hover:text-sky-300" onClick={() => openDoc(h.doc_id, docs.find((d) => d.id === h.doc_id)?.original_filename ?? "document.pdf")}>{h.title}</button>
                  <Pill tone="info" className="normal-case">{h.location}</Pill>
                </div>
                <p className="text-sm leading-relaxed text-slate-300">{h.snippet}</p>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel title={`Library (${docs.length})`} bodyClass="p-0" testId="kb-library">
        {!docs.length ? <div className="p-4"><Empty testId="kb-empty"><BookOpen className="mx-auto mb-2 size-5" />No manuals yet. Upload the first one above.</Empty></div> : (
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500"><tr className="border-b border-line">{["Document", "Type", "Size", "Indexed", "Uploaded", ""].map((h) => <th key={h} className="px-4 py-2.5">{h}</th>)}</tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.id} className="border-b border-line/60" data-testid={`kb-doc-row-${d.id}`}>
                <td className="px-4 py-2"><button className="flex items-center gap-2 text-left text-slate-100 hover:text-sky-300" onClick={() => openDoc(d.id, d.original_filename)} data-testid="kb-doc-open">
                  <FileText className="size-4 text-slate-500" />{d.title}</button><div className="pl-6 font-mono text-[11px] text-slate-500">{d.original_filename}</div></td>
                <td className="px-4 py-2 text-xs text-slate-400">{d.equipment_type ? meta?.types[d.equipment_type] : "All"}</td>
                <td className="px-4 py-2 font-mono text-xs text-slate-400">{kb(d.size)}</td>
                <td className="px-4 py-2 font-mono text-xs text-slate-400">{d.pages} {d.content_type.includes("pdf") ? "pages" : "sections"} · {d.passages} passages</td>
                <td className="px-4 py-2 text-xs text-slate-400">{d.uploaded_by} · {fmtAgo(d.created_at)}</td>
                <td className="px-4 py-2 text-right">{can.approveCritical(me?.role) && <Button size="icon-sm" variant="ghost" onClick={() => remove.mutate(d.id)} data-testid="kb-doc-remove"><Trash2 className="size-3.5" /></Button>}</td>
              </tr>
            ))}</tbody>
          </table>)}
      </Panel>
    </div>
  );
}
