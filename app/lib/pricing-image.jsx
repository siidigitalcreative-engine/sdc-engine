/* Renders a price list as a PNG.

   Satori has no table element, so each product is a row of flex boxes: brand,
   product, then a column holding that product's tiers. The tier column is
   what makes brand and product appear to span their bands. */

const C = {
  page: "#17141A", card: "#231E27", col: "#1F1A23", border: "#332C3A",
  text: "#F2EEF5", text2: "#BDB3C7", muted: "#8C8398", faint: "#6A6175",
};

const PAD = 34;
const COL = { brand: 190, product: 260, pieces: 180, price: 150 };
const TABLE_W = COL.brand + COL.product + COL.pieces + COL.price;
const HEAD_ROW = 34;
const TIER_ROW = 38;

/* How many characters of this size fit across that width. Inter averages a
   little over half the type size per character; the same reckoning is used
   for cutting a line short and for wrapping one. */
const perLine = (width, size) => Math.max(1, Math.floor(Math.max(0, width) / (size * 0.54)));

/* Wrapping that breaks between words, not through the middle of them, and
   fills the width it is given. A word longer than the line is split, since
   there is nowhere else for it to go. */
function wrapText(value, width, size) {
  const limit = perLine(width, size);
  const out = [];
  for (const paragraph of String(value ?? "").split("\n")) {
    let line = "";
    const push = () => { out.push(line); line = ""; };
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= limit) line += ` ${word}`;
      else { push(); line = word; }
      while (line.length > limit) { out.push(line.slice(0, limit)); line = line.slice(limit); }
    }
    push();
  }
  return out.length ? out : [""];
}

/* A cell's text, wrapped on words and filling the height the row was given:
   as many lines as fit, and an ellipsis on the last only when there really is
   more below it. On screen the cell wraps and clips in the same way. */
const CELL_LINE = 18;
function cellLines(value, width, size, height) {
  const lines = wrapText(value, width, size);
  const room = Math.max(1, Math.floor(height / CELL_LINE));
  if (lines.length <= room) return lines;
  const shown = lines.slice(0, room);
  const last = shown[room - 1] ?? "";
  const limit = perLine(width, size);
  shown[room - 1] = `${last.slice(0, Math.max(0, limit - 1)).replace(/\s+$/, "")}…`;
  return shown;
}

// One line, cut to the column it sits in, since satori has no text-overflow.
function fit(text, width, size) {
  const value = String(text ?? "");
  const budget = perLine(width - 24, size);
  if (value.length <= budget) return value;
  return budget > 1 ? `${value.slice(0, budget - 1)}…` : "";
}

export function buildPricingImage(payload = {}) {
  const sheet = payload.sheet || {};
  if (payload.rowOnly && Array.isArray(sheet.columns)) return buildRecordImage(payload);
  if (Array.isArray(sheet.columns)) return buildGridImage(payload);
  const rows = (Array.isArray(sheet.rows) ? sheet.rows : [])
    .map((row) => ({ ...row, tiers: Array.isArray(row.tiers) && row.tiers.length ? row.tiers : [{ pieces: "", price: "" }] }));

  const noteLines = sheet.note ? Math.min(2, Math.ceil(String(sheet.note).length / 78)) : 0;
  const headH = 34 + 6 + (noteLines ? noteLines * 20 + 6 : 0) + 18;      // name, note, date
  const tableH = HEAD_ROW + rows.reduce((h, row) => h + row.tiers.length * TIER_ROW, 0);

  const width = TABLE_W + PAD * 2;
  const height = headH + tableH + PAD * 3;

  const cellText = { display: "flex", alignItems: "center", height: "100%" };

  const element = (
    <div style={{
      width, height, display: "flex", flexDirection: "column",
      background: C.page, color: C.text, fontFamily: "Inter, InterExt",
    }}>
      {/* the heading */}
      <div style={{ display: "flex", flexDirection: "column", padding: `${PAD}px ${PAD}px 0` }}>
        <div style={{ display: "flex", fontSize: 26, fontWeight: 700 }}>{sheet.name || "Price list"}</div>
        {sheet.note ? (
          <div style={{ display: "flex", fontSize: 14, color: C.text2, marginTop: 6, lineHeight: 1.4 }}>
            {String(sheet.note).slice(0, 156)}
          </div>
        ) : null}
        <div style={{ display: "flex", fontSize: 13, color: C.faint, marginTop: 6 }}>
          {payload.stamp ? `Updated ${payload.stamp}` : ""}
        </div>
      </div>

      {/* the table */}
      <div style={{
        display: "flex", flexDirection: "column", margin: `${PAD}px ${PAD}px ${PAD}px`,
        width: TABLE_W, border: `1px solid ${C.border}`, borderRadius: 14, overflow: "hidden",
        background: C.card,
      }}>
        <div style={{ display: "flex", height: HEAD_ROW, background: C.card, borderBottom: `1px solid ${C.border}` }}>
          {[["Brand", COL.brand], ["Product", COL.product], ["Pieces", COL.pieces], ["Price", COL.price]].map(([label, w], i) => (
            <div key={label} style={{
              display: "flex", alignItems: "center", width: w, padding: "0 12px",
              fontSize: 10, fontWeight: 700, letterSpacing: 1.4, textTransform: "uppercase", color: C.muted,
              borderRight: i < 3 ? `1px solid ${C.border}` : "none",
            }}>{label}</div>
          ))}
        </div>

        {rows.map((row, rowIndex) => {
          const blockH = row.tiers.length * TIER_ROW;
          const lastBlock = rowIndex === rows.length - 1;

          return (
            <div key={row.id || rowIndex} style={{
              display: "flex", height: blockH,
              borderBottom: lastBlock ? "none" : `1px solid ${C.border}`,
            }}>
              <div style={{
                display: "flex", width: COL.brand, padding: "0 12px", borderRight: `1px solid ${C.border}`,
                fontSize: 13.5, fontWeight: 600, alignItems: "flex-start", paddingTop: 11,
              }}>{fit(row.brand, COL.brand, 13.5)}</div>

              <div style={{
                display: "flex", width: COL.product, padding: "0 12px", borderRight: `1px solid ${C.border}`,
                fontSize: 13.5, alignItems: "flex-start", paddingTop: 11, color: C.text,
              }}>{fit(row.product, COL.product, 13.5)}</div>

              {/* the tiers, one line each, which is what the two cells span */}
              <div style={{ display: "flex", flexDirection: "column", width: COL.pieces + COL.price }}>
                {row.tiers.map((tier, tierIndex) => (
                  <div key={tier.id || tierIndex} style={{
                    display: "flex", height: TIER_ROW,
                    borderBottom: tierIndex === row.tiers.length - 1 ? "none" : `1px solid ${C.border}`,
                  }}>
                    <div style={{
                      ...cellText, width: COL.pieces, padding: "0 12px", fontSize: 13,
                      color: C.text2, borderRight: `1px solid ${C.border}`,
                    }}>{fit(tier.pieces, COL.pieces, 13)}</div>
                    <div style={{
                      ...cellText, width: COL.price, padding: "0 12px", fontSize: 13.5, fontWeight: 600,
                    }}>{fit(tier.price, COL.price, 13.5)}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}

        {!rows.length && (
          <div style={{ display: "flex", height: 60, alignItems: "center", justifyContent: "center", color: C.muted, fontSize: 13 }}>
            Nothing priced yet.
          </div>
        )}
      </div>
    </div>
  );

  return { element, width, height };
}

// Match the saved table's Single Option pill colors and rounded styling.
function optionPill(option, label, fontSize = 12) {
 const background = /^#[0-9a-f]{6}$/i.test(option?.color || "") ? option.color : "#64748b";
 return <div style={{display:"flex",alignSelf:"flex-start",alignItems:"center",background,color:"#fff",borderRadius:999,padding:"4px 8px",fontSize,lineHeight:1}}>{label}</div>;
}

function buildGridImage({sheet,stamp}) {
 const columns=sheet.columns,rows=sheet.rows||[];
 const widths=columns.map(c=>Math.max(80,Math.min(4000,Number(c.width)||180)));
 const heights=rows.map(r=>Math.max(32,Math.min(4000,Number(r.height)||42),...columns.map((c,i)=>{const v=r.cells?.[c.id];return Array.isArray(v)?16+v.reduce((n,f)=>n+4+(mediaPreview(f,widths[i]-16,240)?.height||18),0):0;})));
 const width=Math.max(360,widths.reduce((a,b)=>a+b,0)+68),height=156+heights.reduce((a,b)=>a+b,0);
 if(width>8192||height>8192||width*height>16000000) throw new Error("Table is too large for a single PNG. Reduce dimensions before exporting.");
 const box=(w,h)=>({display:"flex",width:w,height:h,padding:8,borderRight:`1px solid ${C.border}`,borderBottom:`1px solid ${C.border}`,overflow:"hidden",fontSize:13});
 const element=<div style={{display:"flex",flexDirection:"column",width,height,background:C.page,color:C.text,padding:34,fontFamily:"Inter, InterExt"}}><div style={{display:"flex",fontSize:24,fontWeight:700}}>{fit(sheet.name,width-68,24)}</div><div style={{display:"flex",fontSize:12,color:C.muted,marginTop:6,marginBottom:12}}>{fit([sheet.note,stamp].filter(Boolean).join(" · "),width-68,12)}</div><div style={{display:"flex",background:C.card}}>{columns.map((c,i)=><div key={c.id} style={{...box(widths[i],34),fontWeight:700}}>{fit(c.name,widths[i],13)}</div>)}</div>{rows.map((r,j)=><div key={r.id} style={{display:"flex",background:C.card}}>{columns.map((c,i)=>{let v=r.cells?.[c.id];const option=c.type==="single"?(c.options||[]).find(o=>o.id===v):null;if(c.type==="single")v=option?.label||"";if(c.type==="date"&&/^\d{4}-\d{2}-\d{2}$/.test(v||"")){const [y,m,d]=v.split("-");v=(c.dateFormat||"YYYY/MM/DD").replace("YYYY",y).replace("MM",m).replace("DD",d);}return <div key={c.id} style={{...box(widths[i],heights[j]),flexDirection:"column"}}>{Array.isArray(v)?v.map((f,k)=>{const image=mediaPreview(f,widths[i]-16,240);return <div key={k} style={{display:"flex",flexDirection:"column",marginBottom:4}}>{image?<img src={image.src} width={image.width} height={image.height}/>:<div style={{display:"flex",height:18}}>Preview unavailable</div>}</div>}):option?optionPill(option,fit(v,widths[i]-16,12)):cellLines(v,widths[i]-16,13,heights[j]-16).map((line,k)=><div key={k} style={{display:"flex",height:CELL_LINE}}>{line}</div>)}</div>;})}</div>)}</div>;
 return {element,width,height};
}

function mediaPreview(f, maxW, maxH) {
 if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f?.preview || "") || f.preview.length > 1000000) return null;
 const w=Number(f.previewWidth),h=Number(f.previewHeight);
 if (!(w>0 && h>0 && w<=560 && h<=360)) return null;
 const scale=Math.min(1,maxW/w,maxH/h);
 return {src:f.preview,width:Math.max(1,Math.floor(w*scale)),height:Math.max(1,Math.floor(h*scale))};
}

function buildRecordImage({sheet,stamp}) {
 const row=sheet.rows?.[0] || {};
 /* The card is 720 wide: 652 inside the page padding, 628 inside a field's
    own padding. Lines are wrapped to that, so they run the full width of the
    card instead of stopping a third of the way across. */
 const CARD=652, FIELD=628;
 const populatedFields=sheet.columns.map(c=>{
  let v=row.cells?.[c.id];
  const option=c.type==="single"?(c.options||[]).find(o=>o.id===v):null;
  if(c.type==="single")v=option?.label||"";
  if(c.type==="date"&&/^\d{4}-\d{2}-\d{2}$/.test(v||"")){const [y,m,d]=v.split("-");v=(c.dateFormat||"YYYY/MM/DD").replace("YYYY",y).replace("MM",m).replace("DD",d);}
  const media=Array.isArray(v)?v.map(f=>({label:f.type?.startsWith("video/")?"Video attachment":"Image attachment",image:mediaPreview(f,560,360)})):[];
  if(Array.isArray(v))v="";
  if (!media.length && !String(v ?? "").trim()) return null;
  const labels=wrapText(c.name,FIELD,14),lines=media.length?[]:wrapText(v,FIELD,18);
  for(const m of media)m.lines=m.image?[]:wrapText("Preview unavailable",FIELD,18);
  return {id:c.id,option,name:c.name,value:String(v ?? ""),labels,lines,media,height:24+labels.length*20+lines.length*(option?28:24)+media.reduce((n,m)=>n+m.lines.length*24+(m.image?m.image.height+12:0)+8,0)};
 }).filter(Boolean);
 const first=populatedFields[0];
 const titleLabel=first?wrapText(first.name,CARD,14):[];
 const title=wrapText(first?(first.media.length?first.media[0].label:first.value):(sheet.name||"Table"),CARD,26);
 const fields=first&&!first.media.length?populatedFields.slice(1):populatedFields;
 const width=720,height=100+titleLabel.length*20+title.length*32+fields.reduce((n,f)=>n+f.height,0);
 if(height>8192)throw new Error("This record is too large for a single PNG.");
 const element=<div style={{display:"flex",flexDirection:"column",width,height,padding:34,background:C.page,color:C.text,fontFamily:"Inter, InterExt"}}>{titleLabel.map((line,j)=><div key={`label-${j}`} style={{display:"flex",fontSize:14,height:20,color:C.muted,fontWeight:700}}>{line}</div>)}{title.map((line,j)=><div key={j} style={{display:"flex",fontSize:26,height:32,fontWeight:700}}>{first?.option?optionPill(first.option,line,20):line}</div>)}<div style={{display:"flex",fontSize:13,color:C.muted,marginBottom:16}}>{stamp||""}</div>{fields.map(f=><div key={f.id} style={{display:"flex",flexDirection:"column",height:f.height,padding:12,background:C.card,borderBottom:`1px solid ${C.border}`}}>{f.labels.map((line,j)=><div key={j} style={{display:"flex",fontSize:14,height:20,color:C.muted,fontWeight:700}}>{line}</div>)}{f.lines.map((line,j)=><div key={j} style={{display:"flex",fontSize:18,height:f.option?28:24,alignItems:"center"}}>{f.option?optionPill(f.option,line,16):line}</div>)}{f.media.map((m,i)=><div key={i} style={{display:"flex",flexDirection:"column",marginBottom:8}}>{m.lines.map((line,j)=><div key={j} style={{display:"flex",fontSize:18,height:24}}>{line}</div>)}{m.image?<img src={m.image.src} width={m.image.width} height={m.image.height} style={{marginTop:6,marginBottom:6}}/>:null}</div>)}</div>)}</div>;
 return {element,width,height};
}
