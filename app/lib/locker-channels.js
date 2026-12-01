/* The shops an ad can be marked as uploaded to.

   Shared by the board, the shared link and the PNG export, so the three never
   drift apart. The store keeps its own copy because it may not import client
   code, and this list is the one the pages read. */

export const CHANNELS = [
  { id: "lazada", name: "Lazada", color: "#2E6BE6", soft: "#E3EAFB" },
  { id: "shopee", name: "Shopee", color: "#E5533D", soft: "#FBE4E0" },
  { id: "shopify", name: "Shopify", color: "#3FA37A", soft: "#DEF1E7" },
];
