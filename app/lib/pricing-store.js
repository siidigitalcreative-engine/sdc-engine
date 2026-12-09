import "server-only";
import { randomBytes } from "node:crypto";

import { BlobPreconditionFailedError, get, put } from "@vercel/blob";

const PATHNAME = "sdc/pricing.json";

/* A pricing sheet: products grouped by brand, each with its quantity tiers.
   One sheet per price list, with its own read-only link. */

const clean = (v, max = 160) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const newId = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const newToken = () =>
  `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const size = (v, fallback, min) => Math.max(min, Math.min(4000, Number(v) || fallback));
function normalizeSheet(sheet) {
  const legacy = !Array.isArray(sheet?.columns);
  const columns = (legacy ? [
    {id:"brand",name:"Brand",width:190},{id:"product",name:"Product",width:260},
    {id:"pieces",name:"Pieces",width:180},{id:"price",name:"Price",width:150},
    ...(sheet?.rows?.some(r=>r.tiers?.some(t=>t.note)) ? [{id:"note",name:"Note",width:180}] : [])
  ] : sheet.columns).map(c=>({id:clean(c.id,60)||newId("col"),name:clean(c.name,120)||"Column",type:["attachment","date","single"].includes(c.type)?c.type:"text",width:size(c.width,180,80),dateFormat:["YYYY/MM/DD","YYYY-MM-DD","MM/DD/YYYY","DD/MM/YYYY"].includes(c.dateFormat)?c.dateFormat:"YYYY/MM/DD",defaultValue:typeof c.defaultValue==="string"?c.defaultValue:"",options:Array.isArray(c.options)?c.options.map(o=>({id:clean(o.id,60)||newId("opt"),label:clean(o.label,120)||"Option",color:/^#[0-9a-f]{6}$/i.test(o.color)?o.color:"#64748b"})):[]}));
  const source = Array.isArray(sheet?.rows) ? sheet.rows : [];
  const rows = (legacy ? source.flatMap(r=>(r.tiers?.length?r.tiers:[{}]).map((t,i)=>({id:t.id||`${r.id}-${i}`,cells:{brand:r.brand,product:r.product,pieces:t.pieces,price:t.price,note:t.note}}))) : source).map(r=>({
    id:clean(r.id,60)||newId("rw"),height:size(r.height,42,32),share: { enabled: Boolean(r.share?.enabled && /^[a-f0-9]{48}$/.test(r.share?.token || "")), token: /^[a-f0-9]{48}$/.test(r.share?.token || "") ? r.share.token : "" },cells:Object.fromEntries(columns.map(c=>{
      const v=r.cells?.[c.id];
      if(c.type==="date") return [c.id,typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:""];
      if(c.type==="single") return [c.id,c.options.some(o=>o.id===v)?v:""];
      if(c.type!=="attachment") return [c.id,typeof v==="string"?v:""];
      return [c.id,Array.isArray(v)?v.filter(f=>typeof f?.url==="string" && /^\/api\/attachments\/sdc\/tables\/[a-zA-Z0-9._-]+$/.test(f.url) && /^(image|video)\//.test(f.type||"")).map(f=>({url:f.url,type:f.type,name:clean(f.name,200)})):[]];
    }))
  }));
  /* Which set of tables this one belongs to. The Lockers page and the Print
     Hub each keep their own, and a table saved before there were two stays
     where it was made, with Lockers. */
  const area = sheet?.area === "print" ? "print" : "lockers";
  return {id:clean(sheet?.id,60)||newId("pr"),name:clean(sheet?.name,120)||"Untitled table",note:clean(sheet?.note,400),columns,rows,area,
    share:{enabled:Boolean(sheet?.share?.enabled),token:clean(sheet?.share?.token,60)||newToken()},department:clean(sheet?.department,60)||"sdc",createdBy:clean(sheet?.createdBy,60),updatedAt:sheet?.updatedAt||new Date().toISOString()};
}

function normalizeState(raw) {
  const seen = new Set();
  const sheets = (Array.isArray(raw?.sheets) ? raw.sheets : [])
    .map(normalizeSheet)
    .filter((s) => (seen.has(s.id) ? false : seen.add(s.id)));
  return { version: 1, updatedAt: raw?.updatedAt || new Date().toISOString(), sheets };
}

const WRITE_OPTS = {
  access: "private",
  contentType: "application/json",
  allowOverwrite: true,
  addRandomSuffix: false,
  cacheControlMaxAge: 0,
};

const isEtagConflict = (error) =>
  error instanceof BlobPreconditionFailedError ||
  error?.name === "BlobPreconditionFailedError" ||
  /precondition failed|etag mismatch/i.test(String(error?.message || ""));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readPricing() {
  const result = await get(PATHNAME, { access: "private", useCache: false, cacheControlMaxAge: 0 });
  if (!result?.stream) {
    const state = normalizeState({ sheets: [] });
    const blob = await put(PATHNAME, JSON.stringify(state), WRITE_OPTS);
    return { state, etag: blob.etag };
  }
  const text = await new Response(result.stream).text();
  try {
    return { state: normalizeState(JSON.parse(text)), etag: result.blob.etag };
  } catch {
    return { state: normalizeState({ sheets: [] }), etag: result.blob.etag };
  }
}

async function mutate(mutator) {
  let lastError;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const current = await readPricing();
    const next = normalizeState({
      sheets: await mutator(current.state.sheets.map((s) => ({ ...s, rows: [...s.rows] }))),
      updatedAt: new Date().toISOString(),
    });
    try {
      await put(PATHNAME, JSON.stringify(next), { ...WRITE_OPTS, ifMatch: current.etag });
      return next;
    } catch (error) {
      if (!isEtagConflict(error)) throw error;
      lastError = error;
      await wait(25 * (attempt + 1));
    }
  }
  const latest = await readPricing();
  const finalState = normalizeState({
    sheets: await mutator(latest.state.sheets.map((s) => ({ ...s, rows: [...s.rows] }))),
    updatedAt: new Date().toISOString(),
  });
  try {
    await put(PATHNAME, JSON.stringify(finalState), WRITE_OPTS);
    return finalState;
  } catch (error) {
    throw lastError || error;
  }
}

export async function addSheet(data) {
  const draft = normalizeSheet({ ...data, updatedAt: new Date().toISOString() });
  return mutate((sheets) => [draft, ...sheets]);
}

export async function updateSheet(id, patch) {
  const target = clean(id, 60);
  return mutate((sheets) => {
    const found = sheets.find((s) => s.id === target);
    if (!found) throw new Error("That price list no longer exists.");
    const safePatch = {...patch, area: found.area};      // an edit cannot move a table between the two sets
    if (Array.isArray(safePatch.rows)) safePatch.rows = safePatch.rows.map(r => ({...r, share: found.rows.find(old => old.id === r.id)?.share}));
    const merged = normalizeSheet({ ...found, ...safePatch, id: target, updatedAt: new Date().toISOString() });
    return sheets.map((s) => (s.id === target ? merged : s));
  });
}

export async function removeSheet(id) {
  const target = clean(id, 60);
  return mutate((sheets) => sheets.filter((s) => s.id !== target));
}

// What a public link returns: the table, and nothing about who owns it.
export async function getSharedSheet(token) {
  const wanted = clean(token, 60);
  if (!wanted) return null;

  const { state } = await readPricing();
  const found = state.sheets.find((s) => s.share?.enabled && s.share.token === wanted);
  if (!found) {
    for (const table of state.sheets) {
      const row = table.rows.find(r => r.share?.enabled && r.share.token === wanted);
      if (row) return { rowOnly: true, name: table.name, columns: table.columns, rows: [{id: row.id, cells: row.cells, height: row.height}], updatedAt: table.updatedAt };
    }
    return null;
  }

  return { name: found.name, note: found.note, columns: found.columns, rows: found.rows.map(({share,...row})=>row), updatedAt: found.updatedAt };
}

export async function setRowSharing(id, rowId, enabled, scope) {
  return mutate(sheets => {
    const table = sheets.find(s => s.id === id && (!scope.filterId || s.department === scope.filterId) && (scope.isAdmin || s.department === scope.departmentId));
    if (!table || !table.rows.some(r => r.id === rowId)) throw new Error("Record not available.");
    return sheets.map(s => s.id !== id ? s : {...s, rows:s.rows.map(r => r.id !== rowId ? r : {...r,share:{enabled: Boolean(enabled), token: enabled ? (r.share?.enabled ? r.share.token : randomBytes(24).toString("hex")) : ""}})});
  });
}
