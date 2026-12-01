/* Describing a file that cannot be shown: its kind and its size.

   Shared by the board, the shared link and the PNG export so the three agree
   on what a PSD or an Excel file is called. */

const KNOWN = {
  psd: "PSD", ai: "AI", pdf: "PDF", eps: "EPS", indd: "INDD", sketch: "SKETCH", fig: "FIG",
  doc: "WORD", docx: "WORD", xls: "EXCEL", xlsx: "EXCEL", csv: "CSV",
  ppt: "SLIDES", pptx: "SLIDES", key: "KEYNOTE",
  zip: "ZIP", rar: "RAR", "7z": "7Z", txt: "TEXT", json: "JSON",
};

export function fileKind(name) {
  const ext = String(name || "").split(".").pop().toLowerCase();
  return KNOWN[ext] || (ext && ext.length <= 5 ? ext.toUpperCase() : "FILE");
}

export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
