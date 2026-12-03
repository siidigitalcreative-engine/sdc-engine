/* The tools a step is done in — Canva, CapCut, Photoshop, Lark, whatever the
   work actually runs on. Optional on every step.

   Only the link is stored. The name and the icon are both worked out from it,
   so adding a tool is a paste and nothing else, and the name stays editable
   for the places where the address is not what people call the thing.

   Shared by the board, the stores and the exported picture, so a tool reads
   the same everywhere. No server-only import here on purpose: the page needs
   it too. */

export function withScheme(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}`;
}

export function toolHost(url) {
  try {
    return new URL(withScheme(url)).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/* Suffixes that are not the name: the label in front of them is.
   "canva.com" and "canva.com.ph" both come out as Canva. */
const SUFFIX = new Set(["com", "net", "org", "co", "io", "ai", "app", "ph", "uk", "us", "cloud", "design", "studio", "tools"]);

export function toolNameFrom(url) {
  const host = toolHost(url);
  if (!host) return "";
  const parts = host.split(".").filter(Boolean);
  let i = parts.length - 1;
  while (i > 0 && SUFFIX.has(parts[i])) i -= 1;      // step back over .com, .com.ph
  const word = parts[i] || host;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/* The site's own favicon, by way of Google's icon service, which falls back to
   the domain's letter when a site has none. The picture export swaps this for
   the image itself; on screen the browser just loads it. */
export function toolIcon(url, size = 64) {
  const host = toolHost(url);
  return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=${size}` : "";
}

const clean = (value, max) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/* A tool is dropped if its link is unusable, so a half-typed row never saves.
   The name falls back to the site's own, and the same site is only kept once. */
export function normalizeTools(list) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const url = withScheme(entry?.url).slice(0, 500);
    const host = toolHost(url);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push({ url, name: clean(entry?.name, 40) || toolNameFrom(url) });
  }
  return out.slice(0, 10);
}
