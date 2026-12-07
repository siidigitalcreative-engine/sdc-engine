"use client";

import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import TableGrid from "../../../TableGrid";
import { useParams } from "next/navigation";

const cell = { borderBottom: "1px solid var(--border)", borderRight: "1px solid var(--border)", padding: "9px 14px", fontSize: 13.5 };
const head = {
  ...cell, background: "var(--card)", fontSize: 10, letterSpacing: ".07em", textTransform: "uppercase",
  fontWeight: 700, color: "var(--muted)", textAlign: "left", whiteSpace: "nowrap",
};

export default function PublicPricingPage() {
  const params = useParams();
  const token = params?.token;

  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState("");
  const [lightbox, setLightbox] = useState(null);
  useEffect(() => {
    if (!lightbox) return;
    const close = e => { if (e.key === "Escape") setLightbox(null); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [lightbox]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/public/pricing/${encodeURIComponent(token)}`, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That link is not available.");
      setSheet(body.sheet);
      setError("");
    } catch (e) {
      setSheet(null);
      setError(e.message);
    }
  }, [token]);

  /* Re-read when the tab comes back into view, and every 30 seconds while it
     is visible. Without this a link left open kept showing whatever it had
     when it was first opened, long after the page behind it changed. */
  useEffect(() => {
    if (!token) return undefined;
    load();

    const again = () => { if (document.visibilityState === "visible") load(); };
    const timer = setInterval(again, 5000);          // close enough to live
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", again);      // also when restored from the back/forward cache
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [token, load]);

  if (error) {
    return (
      <main style={shell}>
        <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 18, padding: 36, textAlign: "center", maxWidth: 420 }}>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{error}</h1>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 8 }}>
            The link may have been turned off, or the table removed.
          </p>
        </div>
      </main>
    );
  }

  if (!sheet) {
    return <main style={shell}><p style={{ fontSize: 13, color: "var(--muted)" }}>Loading…</p></main>;
  }

  const updated = sheet.updatedAt
    ? new Date(sheet.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : "";

  if (sheet.rowOnly) return <><PublicRecord sheet={sheet} updated={updated} onPreview={setLightbox}/><MediaPopup item={lightbox} onClose={()=>setLightbox(null)}/></>;

  return (
    <main style={{ ...shell, alignItems: "flex-start", paddingTop: 30 }}>
      <div style={{ width: "100%", maxWidth: 1400 }}>
        <header style={{ marginBottom: 14 }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{sheet.name}</h1>
          {sheet.note ? (
            <p style={{ fontSize: 13.5, color: "var(--text-2)", margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{sheet.note}</p>
          ) : null}
          {updated ? (
            <p style={{ fontSize: 12, color: "var(--faint)", margin: "6px 0 0" }}>Updated {updated}</p>
          ) : null}
        </header>

        <TableGrid data={sheet} onPreview={setLightbox} />

        <p style={{ fontSize: 11, color: "var(--faint)", textAlign: "center", margin: "16px 0 28px" }}>
          Shared from SDC Engine. 
        </p>
      </div>
      <MediaPopup item={lightbox} onClose={()=>setLightbox(null)}/>
    </main>
  );
}

const shell = {
  minHeight: "100dvh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  background: "var(--page)",
  color: "var(--text)",
};

function PublicRecord({sheet,updated,onPreview}) {
 const row=sheet.rows[0];
 const fields=sheet.columns.map(c=>{
  let value=row?.cells?.[c.id];
  const option=c.type==='single'?(c.options||[]).find(o=>o.id===value):null;
  if(c.type==='single')value=option?.label||'';
  if(c.type==='date'&&/^\d{4}-\d{2}-\d{2}$/.test(value||'')){const [y,m,d]=value.split('-');value=(c.dateFormat||'YYYY/MM/DD').replace('YYYY',y).replace('MM',m).replace('DD',d);}
  const media=Array.isArray(value)?value:[];
  return {c,value,option,media};
 }).filter(f=>f.media.length||(!Array.isArray(f.value)&&String(f.value??'').trim()));
 const first=fields[0];
 const renderValue=f=>f.media.length?f.media.map((m,i)=><button key={i} type="button" aria-label="Preview attachment" onClick={()=>onPreview(m)} style={{display:'block',maxWidth:'100%',padding:0,border:0,background:'transparent',cursor:'zoom-in',marginTop:6}}>{m.type?.startsWith('video/')?<video src={m.url} muted playsInline preload="metadata" style={{maxWidth:'100%',maxHeight:360,display:'block',pointerEvents:'none'}}/>:<img src={m.url} alt="Attachment" style={{maxWidth:'100%',maxHeight:360,display:'block',objectFit:'contain'}}/>}</button>):f.option?<span className="rounded-full px-2 py-1" style={{background:f.option.color,color:'#fff',display:'inline-block',fontSize:16}}>{f.value}</span>:<span style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{f.value}</span>;
 return <main style={{...shell,alignItems:'flex-start',padding:'24px 12px'}}><article style={{width:'100%',maxWidth:720,padding:'clamp(16px, 5vw, 34px)',background:'var(--page)',color:'var(--text)'}}><header style={{marginBottom:16}}>{first&&<div style={{fontSize:14,fontWeight:700,color:'var(--muted)'}}>{first.c.name}</div>}<h1 style={{fontSize:26,fontWeight:700,margin:0,overflowWrap:'anywhere'}}>{first&&!first.media.length?renderValue(first):first?'Attachment':sheet.name}</h1><div style={{fontSize:13,color:'var(--muted)'}}>{updated}</div></header>{(first&&!first.media.length?fields.slice(1):fields).map(f=><section key={f.c.id} style={{background:'var(--card)',borderBottom:'1px solid var(--border)',padding:12,fontSize:18}}><div style={{fontSize:14,fontWeight:700,color:'var(--muted)',marginBottom:4}}>{f.c.name}</div>{renderValue(f)}</section>)}</article></main>;
}

function MediaPopup({item,onClose}) {
 if(!item) return null;
 const pill={display:"inline-flex",alignItems:"center",gap:6,textDecoration:"none",background:"var(--card)",border:"1px solid var(--border)",color:"var(--text-2)",borderRadius:999,padding:"6px 12px",fontSize:12,cursor:"pointer",fontFamily:"inherit"};
 return <div role="dialog" aria-modal="true" aria-label="Attachment preview" onClick={onClose} style={{position:"fixed",inset:0,zIndex:100,background:"rgba(10,8,12,.86)",display:"flex",alignItems:"center",justifyContent:"center",padding:20,cursor:"zoom-out"}}><div onClick={e=>e.stopPropagation()} style={{textAlign:"center",maxWidth:"100%"}}>{item.type?.startsWith("video/")?<video src={item.url} controls autoPlay playsInline style={{maxWidth:"100%",maxHeight:"80dvh",borderRadius:12}}/>:<img src={item.url} alt="Attachment" style={{maxWidth:"100%",maxHeight:"80dvh",borderRadius:12,objectFit:"contain"}}/>}<div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:10,marginTop:12}}><a href={item.url} download={item.name||"attachment"} style={pill}><Download size={13}/> Download</a><button type="button" onClick={onClose} style={pill}>Close</button></div></div></div>;
}
