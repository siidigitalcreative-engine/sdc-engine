/* What an ad can be marked as: approved for use, and the shops it has gone up on.

   Shared by the board, the shared link and the PNG export, so the three never
   drift apart. The store keeps its own copy because it may not import client
   code, and this list is the one the pages read. */

export const CHANNELS = [
  // Approval comes before anything is uploaded, so it reads first.
  { id: "approved", name: "Approved", color: "#1E8E4F", soft: "#DAF0E2" },
  { id: "lazada", name: "Lazada", color: "#2E6BE6", soft: "#E3EAFB", verb: "Uploaded on" },
  { id: "shopee", name: "Shopee", color: "#E5533D", soft: "#FBE4E0", verb: "Uploaded on" },
  { id: "shopify", name: "Shopify", color: "#3FA37A", soft: "#DEF1E7", verb: "Uploaded on" },
];

/* A shop is described by where it went; approval is a state of its own, so it
   is simply its own name rather than "Uploaded on Approved". */
export const markOn = (c) => (c.verb ? `${c.verb} ${c.name}` : c.name);
export const markHint = (c) => (c.verb
  ? `Mark as ${c.verb.toLowerCase()} ${c.name}`
  : `Mark as ${c.name.toLowerCase()}`);
