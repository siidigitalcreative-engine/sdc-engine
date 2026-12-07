"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { upload as uploadToBlob } from "@vercel/blob/client";
import TableGrid from "../../TableGrid";
import Link from "next/link";
import {
  Plus, Trash2, Globe2, Copy, ExternalLink, ArrowLeft, Tag, Send, Image as ImageIcon, Pencil, Check,
} from "lucide-react";
import PageAccess from "../../PageAccess";
import DepartmentView from "../../DepartmentView";
import { useAuth } from "../../auth";
import { useLarkSend } from "../../LarkSend";

const ACCENT = "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)";
const cell = { borderBottom: "1px solid var(--border)", borderRight: "1px solid var(--border)" };
const head = {
  ...cell, background: "var(--card)", fontSize: 10, letterSpacing: ".07em", textTransform: "uppercase",
  fontWeight: 700, color: "var(--muted)", padding: "9px 12px", textAlign: "left", whiteSpace: "nowrap",
};
const field = {
  width: "100%", background: "transparent", border: "none", outline: "none",
  color: "var(--text)", fontSize: 13, fontFamily: "inherit", padding: "7px 12px",
};

function PricingInner() {
  const { department } = useAuth();
  const { openLarkSend, larkPicker } = useLarkSend();
  const [sheets, setSheets] = useState([]);
  const [currentId, setCurrentId] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  /* Editing is a mode, not a running save. Changes go into a draft held here
     and reach the server once, when Save is pressed, which is why the table
     no longer fights a save that is still in flight. */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  useEffect(() => { editingRef.current = editing; }, [editing]);

  const startEdit = (current) => {
    setDraft({
      name: current.name,
      note: current.note || "",
      columns: current.columns,
      rows: current.rows,
    });
    setEditing(true);
  };
  const writeSeq = useRef(0);
  const busyRef = useRef(false);
  const editingRef = useRef(false);

  const [deptView, setDeptView] = useState("");
  useEffect(() => {
    if (!deptView && department?.id) setDeptView(department.id);
  }, [department, deptView]);

  const url = useCallback(
    () => `/api/pricing${deptView && deptView !== "all" ? `?department=${encodeURIComponent(deptView)}` : ""}`,
    [deptView]
  );

  const load = useCallback(async () => {
    if (!deptView) return;
    try {
      const res = await fetch(url(), { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to load the tables.");
      setSheets(body.sheets || []);
      setCurrentId((id) => (body.sheets?.some((s) => s.id === id) ? id : body.sheets?.[0]?.id || ""));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [url, deptView]);

  useEffect(() => { load(); }, [load]);

  /* Pick up anyone else's changes without a reload. A read is skipped while a
     save of our own is still in flight, so a slower answer cannot put back
     what was just typed. */
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (busyRef.current || editingRef.current) return;      // never overwrite a draft
      load();
    };
    const timer = setInterval(tick, 10000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [load]);

  /* Writes answer with the whole list for this department. Only the newest
     may apply its response, so a slower earlier save cannot undo a later one. */
  const send = async (method, payload) => {
    const seq = (writeSeq.current += 1);
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url(), {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That did not save.");
      if (seq === writeSeq.current && Array.isArray(body.sheets)) setSheets(body.sheets);
      return body;
    } catch (e) {
      if (seq === writeSeq.current) { setError(e.message); await load(); }
      return null;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const sheet = sheets.find((s) => s.id === currentId) || null;

  const [uploading,setUploading] = useState(false);
  const uid = () => crypto.randomUUID();
  const addRow = () => setDraft(d=>({...d,rows:[...d.rows,{id:uid(),height:42,cells:Object.fromEntries(d.columns.map(c=>[c.id,c.type==="attachment"?[]:c.defaultValue||""]))}]}));
  const uploadCell = async (rid,cid,files) => {
    setUploading(true); setError("");
    try {
      for(const file of files) {
        if(!/^(image|video)\//.test(file.type)) throw new Error("Choose an image or video.");
        const blob=await uploadToBlob(`sdc/tables/${uid()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,"_")}`,file,{access:"private",handleUploadUrl:"/api/upload-token",contentType:file.type,multipart:true});
        setDraft(d=>({...d,rows:d.rows.map(r=>r.id===rid?{...r,cells:{...r.cells,[cid]:[...(Array.isArray(r.cells[cid])?r.cells[cid]:[]),{url:`/api/attachments/${blob.pathname}`,type:file.type,name:file.name}]}}:r)}));
      }
    } catch(e){setError(e.message);} finally{setUploading(false);}
  };

  // One write, with everything in it.
  const saveEdits = async () => {
    if (!sheet || !draft) return;
    const body = await send("PATCH", {
      id: sheet.id,
      patch: { name: draft.name.trim() || sheet.name, note: draft.note, columns: draft.columns, rows: draft.rows },
    });
    if (body) { setEditing(false); setDraft(null); setNote("Saved."); setTimeout(() => setNote(""), 1600); }
  };

  const cancelEdits = async () => {
    setEditing(false);
    setDraft(null);
    setError("");
    await load();
  };

  const newSheet = async () => {
    const body = await send("POST", { sheet: { name: "Untitled table", columns: [{id:uid(),name:"Column 1",type:"text",width:180}], rows: [] } });
    if (body?.sheets?.[0]) setCurrentId(body.sheets[0].id);
  };

  /* The whole table as one picture, saved or sent to a Lark group. */
  const exportPayload = (row = null) => ({
    rowOnly: Boolean(row),
    sheet: {
      name: sheet?.name || "Price list",
      note: sheet?.note || "",
      columns: sheet?.columns || [],
      rows: row ? [row] : sheet?.rows || [],
    },
    stamp: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
    // only when sharing is on, so the link always leads somewhere
    shareUrl: row ? (row.share?.enabled ? `${window.location.origin}/public/pricing/${row.share.token}` : "") : sheet?.share?.enabled && typeof window !== "undefined"
      ? `${window.location.origin}/public/pricing/${sheet.share.token}`
      : "",
  });

  // Generate small, same-origin previews in the browser; never send video bytes.
  const prepareExport = async (row) => {
    const payload = exportPayload(row);
    const preview = async (file) => {
      if (!/^\/api\/attachments\/sdc\/tables\/[a-zA-Z0-9._-]+$/.test(file.url)) return file;
      const video = file.type?.startsWith("video/");
      const media = document.createElement(video ? "video" : "img");
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Preview timed out")), 12000);
          const finish = (error) => { clearTimeout(timer); error ? reject(error) : resolve(); };
          media.onerror = () => finish(new Error("Preview unavailable"));
          if (video) { media.muted = true; media.preload = "auto"; media.onloadeddata = () => finish(); }
          else media.onload = () => finish();
          media.src = file.url;
        });
        const w = video ? media.videoWidth : media.naturalWidth;
        const h = video ? media.videoHeight : media.naturalHeight;
        if (!w || !h) return file;
        const scale = Math.min(1, 560 / w, 360 / h);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
        return {...file, preview: canvas.toDataURL("image/jpeg", 0.72), previewWidth: canvas.width, previewHeight: canvas.height};
      } catch { return file; }
      finally { media.removeAttribute("src"); if (video) media.load(); }
    };
    // Process sequentially to keep memory usage bounded.
    const rows = [];
    for (const r of payload.sheet.rows) {
      const cells = {...r.cells};
      for (const c of payload.sheet.columns) if (c.type === "attachment" && Array.isArray(cells[c.id])) {
        const files = []; for (const f of cells[c.id]) files.push(await preview(f)); cells[c.id] = files;
      }
      rows.push({...r,cells});
    }
    return {...payload,sheet:{...payload.sheet,rows}};
  };

  const exportPng = async (row = null) => {
    if (!sheet?.rows?.length) { setError("Nothing priced yet to export."); return; }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/pricing-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(await prepareExport(row)),
      });
      if (!res.ok) throw new Error("Unable to render that table.");
      const link = document.createElement("a");
      const url = URL.createObjectURL(await res.blob());
      link.href = url;
      link.download = `${(sheet.name || "pricing").replace(/[^a-zA-Z0-9 ._-]+/g, "-").trim()}${row ? `-row-${sheet.rows.findIndex(r => r.id === row.id) + 1}` : ""}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleRowShare = async (row) => {
    if (!row.share?.enabled && !window.confirm("Make this record and its attachments accessible to anyone with the link?")) return;
    await send("PATCH", {id:sheet.id,rowShare:{rowId:row.id,enabled:!row.share?.enabled}});
  };
  const copyRowLink = async row => {
    const link = `${window.location.origin}/public/pricing/${row.share.token}`;
    try { await navigator.clipboard.writeText(link); setNote("Record link copied."); } catch { setError(link); }
  };
  const sendToLark = async (row = null) => {
    if (!sheet?.rows?.length) { setError("Nothing priced yet to send."); return; }
    setBusy(true); setError("");
    try {
    if (row && !row.share?.enabled) {
      if (!window.confirm("Enable a public link for this record before sending to Lark?")) return;
      const result = await send("PATCH", {id:sheet.id,rowShare:{rowId:row.id,enabled:true}});
      row = result?.sheets?.find(s=>s.id===sheet.id)?.rows?.find(r=>r.id===row.id);
      if (!row?.share?.enabled) return;
    }
    const payload = await prepareExport(row);
    openLarkSend("/api/lark/pricing-image", payload, {
      label: (row ? row.share?.enabled : sheet.share?.enabled)
        ? `${sheet.name || "this table"}, with its public link`
        : (sheet.name || "this table"),
    });
    } catch(e) { setError(e.message); } finally { setBusy(false); }
  };

  const copyLink = async () => {
    if (!sheet?.share?.enabled) { setError("Turn sharing on first."); return; }
    const link = `${window.location.origin}/public/pricing/${sheet.share.token}`;
    try {
      await navigator.clipboard.writeText(link);
      setNote("Link copied.");
      setTimeout(() => setNote(""), 1600);
    } catch {
      setError(link);          // clipboard blocked: show it to copy by hand
    }
  };

  return (
    <main className="flex-1 min-w-0 min-h-0 flex flex-col">
      <header className="px-4 sm:px-7 pt-5 sm:pt-6 pb-4 shrink-0 flex items-start gap-3 flex-wrap">
        <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: ACCENT, color: "var(--on-accent)" }}><Tag size={18} /></span>
        <div className="mr-auto min-w-0">
          <Link href="/print" className="text-xs inline-flex items-center gap-1" style={{ color: "var(--muted)" }}>
            <ArrowLeft size={12} /> Print Hub
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text)" }}>Tables</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Create flexible tables with text, images and videos, and share read-only links.
          </p>
        </div>
        <DepartmentView value={deptView} onChange={(v)=>{if(!editing && !busy) setDeptView(v);}} />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 pb-8">
        <div className="flex gap-4 items-start flex-col lg:flex-row">
          {/* the tables in this department */}
          <aside className="w-full lg:w-60 shrink-0">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--muted)" }}>Tables</span>
              <button onClick={newSheet} disabled={busy || uploading || editing}
                className="ml-auto rounded-full px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
                style={{ background: ACCENT, color: "var(--on-accent)" }}>
                <Plus size={13} /> New
              </button>
            </div>

            <div className="flex flex-col gap-1">
              {sheets.map((s) => {
                const on = s.id === currentId;
                return (
                  <button key={s.id} disabled={editing || busy} onClick={() => setCurrentId(s.id)}
                    className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left"
                    style={{ background: on ? "var(--col)" : "transparent", border: `1px solid ${on ? "var(--border)" : "transparent"}` }}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-semibold truncate" style={{ color: "var(--text)" }}>{s.name}</span>
                      <span className="block text-[10.5px]" style={{ color: "var(--muted)" }}>
                        {s.rows.length} row{s.rows.length === 1 ? "" : "s"}
                      </span>
                    </span>
                    {s.share?.enabled && <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: "#3FA37A" }} />}
                  </button>
                );
              })}
              {!sheets.length && (
                <p className="text-xs px-1 py-2" style={{ color: "var(--muted)" }}>
                  No tables yet. Create one.
                </p>
              )}
            </div>
          </aside>

          {/* the table */}
          <section className="flex-1 min-w-0 w-full">
            {!sheet ? (
              <div className="rounded-2xl p-10 text-center" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
                <p className="text-sm" style={{ color: "var(--muted)" }}>Pick a table, or create one.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  <div className="mr-auto min-w-0">
                    {editing ? (
                      <>
                        <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                          className="bg-transparent outline-none text-lg font-semibold w-full"
                          style={{ color: "var(--text)" }} />
                        <input value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
                          placeholder="Note shown on the shared page"
                          className="bg-transparent outline-none text-xs w-full"
                          style={{ color: "var(--muted)" }} />
                      </>
                    ) : (
                      <>
                        <h2 className="text-lg font-semibold truncate" style={{ color: "var(--text)" }}>{sheet.name}</h2>
                        <p className="text-xs truncate" style={{ color: "var(--muted)" }}>
                          {sheet.note || "No note on the shared page"}
                        </p>
                      </>
                    )}
                  </div>

                  {editing ? (
                    <>
                      <button onClick={addRow}
                        className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                        style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                        <Plus size={14} /> Add row
                      </button>
                      <button onClick={cancelEdits} disabled={busy || uploading}
                        className="tp-ib rounded-full px-3 py-2 text-sm font-medium"
                        style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                        Cancel
                      </button>
                      <button onClick={saveEdits} disabled={busy || uploading}
                        className="rounded-full px-4 py-2 text-sm font-semibold inline-flex items-center gap-1.5 shadow-md"
                        style={{ background: ACCENT, color: "var(--on-accent)" }}>
                        <Check size={14} /> {busy ? "Saving…" : "Save changes"}
                      </button>
                    </>
                  ) : (
                    <button onClick={() => startEdit(sheet)}
                      className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                      style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                      <Pencil size={14} /> Edit
                    </button>
                  )}
                  <button onClick={()=>exportPng()} disabled={busy || uploading || editing}
                    className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                    style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                    <ImageIcon size={14} /> Export PNG
                  </button>
                  <button onClick={()=>sendToLark()} disabled={busy || uploading || editing}
                    className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                    style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                    <Send size={14} /> Send to Lark
                  </button>
                  <button onClick={() => send("PATCH", { id: sheet.id, patch: { share: { ...sheet.share, enabled: !sheet.share?.enabled } } })}
                    disabled={busy || uploading || editing}
                    className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                    style={sheet.share?.enabled
                      ? { background: "#DEF1E7", color: "#2E8B63", border: "1px solid transparent" }
                      : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                    <Globe2 size={14} /> {sheet.share?.enabled ? "Shared" : "Share"}
                  </button>
                  {sheet.share?.enabled && (
                    <>
                      <button onClick={copyLink} title="Copy the link"
                        className="tp-ib rounded-full p-2" style={{ color: "var(--muted)" }}><Copy size={14} /></button>
                      <a href={`/public/pricing/${sheet.share.token}`} target="_blank" rel="noreferrer" title="Open the shared page"
                        className="tp-ib rounded-full p-2" style={{ color: "var(--muted)" }}><ExternalLink size={14} /></a>
                    </>
                  )}
                  <button onClick={() => send("DELETE", { id: sheet.id })} disabled={busy || uploading || editing} title="Delete this table"
                    className="tp-ib rounded-full p-2" style={{ color: "#E5536E" }}><Trash2 size={14} /></button>
                </div>

                {error && <p className="text-xs mb-2" style={{ color: "#E5536E" }}>{error}</p>}
                {note && <p className="text-xs mb-2" style={{ color: "#3FA37A" }}>{note}</p>}

                <TableGrid data={editing ? draft : sheet} editing={editing} disabled={busy || uploading} onChange={setDraft} onUpload={uploadCell} onExportRow={exportPng} onSendRow={sendToLark} onShareRow={toggleRowShare} onCopyRow={copyRowLink} />
                {editing && <div className="flex gap-3 mt-3 text-xs" style={{color:"var(--text-2)"}}>
                  <span>{uploading?"Uploading…":"Changes are saved when you press Save changes."}</span>
                </div>}

              </>
            )}
          </section>
        </div>
      </div>

      {larkPicker}
    </main>
  );
}

export default function PricingPage() {
  return (
    <PageAccess page="print">
      <PricingInner />
    </PageAccess>
  );
}
