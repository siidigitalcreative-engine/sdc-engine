/* Links kept on a board, and what can be shown for them.

   Google Drive serves a thumbnail for any file that is shared with anyone
   holding the link, so a pasted Drive link can be shown as a picture instead
   of a bare URL. A folder has no thumbnail, and nor does a link to anywhere
   else, so those fall back to a plain card. */

const DRIVE_FILE = [
  /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/,       // /file/d/<id>/view
  /drive\.google\.com\/open\?id=([A-Za-z0-9_-]{10,})/,       // /open?id=<id>
  /drive\.google\.com\/uc\?[^#]*id=([A-Za-z0-9_-]{10,})/,    // /uc?id=<id>
  /docs\.google\.com\/[a-z]+\/d\/([A-Za-z0-9_-]{10,})/,      // a Doc, Sheet or Slide
];

const DRIVE_FOLDER = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,})/;

export function describeLink(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return null;

  const folder = url.match(DRIVE_FOLDER);
  if (folder) {
    return { service: "drive", kind: "folder", id: folder[1], url, preview: "" };
  }

  for (const pattern of DRIVE_FILE) {
    const found = url.match(pattern);
    if (found) {
      return {
        service: "drive",
        kind: "file",
        id: found[1],
        url,
        // sz sets the width; Drive returns whatever it has for that file
        preview: `https://drive.google.com/thumbnail?id=${found[1]}&sz=w1000`,
      };
    }
  }

  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { host = ""; }
  return { service: host || "link", kind: "link", id: "", url, preview: "" };
}

// What to call the card when nothing was typed.
export function defaultLinkName(described) {
  if (!described) return "Link";
  if (described.service === "drive") {
    return described.kind === "folder" ? "Drive folder" : "Drive file";
  }
  return described.service || "Link";
}

export function linkLabel(described) {
  if (!described) return "LINK";
  if (described.service === "drive") return described.kind === "folder" ? "DRIVE FOLDER" : "DRIVE";
  return String(described.service || "link").toUpperCase().slice(0, 14);
}
