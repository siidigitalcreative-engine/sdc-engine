/* Renders a locker as a PNG: every card where it sits on the board.

   A card that is neither a picture nor a note arrives with fileKind and
   fileSize already worked out, since this runs where the helpers that read a
   file name do not.

   Satori has no CSS grid and no object-fit on a container, so each card is an
   absolutely positioned flex box and each picture is sized to its own card. */

const C = {
  page: "#17141A", card: "#231E27", col: "#1F1A23", border: "#332C3A",
  text: "#F2EEF5", text2: "#BDB3C7", muted: "#8C8398", faint: "#6A6175",
  note: "#FBE9C6", noteEdge: "#E8D3A6", noteText: "#4A3A16",
};

const PAD = 34;        // the same gap on all four sides
const NAME_ROW = 28;
const MAX_HEIGHT = 2400;
const MAX_WIDTH = 2000;          // the PNG's own ceiling, before scaling down

/* One line only, cut to what the card is actually wide enough to show.
   Satori has no text-overflow, so the budget is worked out from the card's
   width and the type size, and the tail is dropped with an ellipsis. */
function fitName(name, cardWidth, fontSize) {
  const text = String(name || "");
  const room = Math.max(0, cardWidth - 20);
  const budget = Math.floor(room / (fontSize * 0.54));
  if (text.length <= budget) return text;
  return budget > 1 ? `${text.slice(0, budget - 1)}…` : "";
}

// A card is drawn at its file's proportions, the same rule the board uses.
const drawnHeight = (item) => {
  const ratio = item.kind === "note" || item.kind === "file" || item.kind === "link"
    ? 0 : Number(item.ratio) || 0;
  return ratio ? Math.round(item.w / ratio) + NAME_ROW : item.h;
};

/* Who the board came from, drawn as the avatar and the name the app uses
   everywhere else. Nothing is drawn when nobody is named. */
const SENDER_H = 40;
const senderWidth = (who) => (who ? 54 + String(who.name || "").length * 8 : 0);

function senderBlock(who) {
  if (!who?.name) return null;
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 10, borderRadius: 999, flexShrink: 0,
      padding: "6px 14px 6px 6px", background: C.card, border: `1px solid ${C.border}`,
    }}>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: 28, height: 28, borderRadius: 999,
        background: who.c || "#7C6FF0", color: "#FFFFFF", fontSize: 12, fontWeight: 700,
      }}>{who.i || (who.name[0] || "?").toUpperCase()}</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 10, fontWeight: 700, letterSpacing: 1, color: C.faint }}>SENT BY</div>
        <div style={{ display: "flex", fontSize: 13, fontWeight: 600, color: C.text }}>{who.name}</div>
      </div>
    </div>
  );
}

export function buildLockerImage(payload = {}) {
  const locker = payload.locker || {};
  /* Who the board is from. The page works this out before it asks for the
     picture, so an empty one here means nobody is to be named. */
  const who = payload.sentBy || null;
  const items = (Array.isArray(locker.items) ? locker.items : []).filter((i) => i && i.w && i.h);

  // the board's own extent, so the PNG is cropped to the work and not the canvas
  const spanX = items.reduce((w, i) => Math.max(w, i.x + i.w), 0);
  const spanY = items.reduce((h, i) => Math.max(h, i.y + drawnHeight(i)), 0);

  const originX = items.length ? Math.min(...items.map((i) => i.x)) : 0;
  const originY = items.length ? Math.min(...items.map((i) => i.y)) : 0;

  const boardW = Math.max(220, spanX - originX);
  const boardH = Math.max(120, spanY - originY);

  const scale = Math.min(1, (MAX_WIDTH - PAD * 2) / boardW, (MAX_HEIGHT - PAD * 3 - 120) / boardH);

  /* The picture hugs the board, so the gap on the right matches the left.
     The only reason it widens is a heading that would not otherwise fit. */
  const headingW = Math.max(
    String(locker.name || "Locker").length * 14 + senderWidth(who) + 24,
    String(locker.brand || "").length * 9,
    200
  );
  const contentW = Math.max(Math.round(boardW * scale), Math.min(MAX_WIDTH - PAD * 2, headingW));

  const width = contentW + PAD * 2;

  /* The heading's real height, so the gap under it matches the one above it
     and the board is never squeezed. Lines are counted at their own size. */
  const channelRow = Array.isArray(locker.channels) && locker.channels.length ? 22 + 8 : 0;
  const titleH = (locker.brand ? 17 + 4 : 0) + 34 + 4 + 17;
  /* The name beside the heading cannot make the heading shorter, and on a
     board with no brand and no channels it is the taller of the two. */
  const headH = Math.max(titleH, who ? SENDER_H : 0) + channelRow;
  const height = Math.round(boardH * scale) + PAD * 3 + headH;

  const element = (
    <div style={{
      width, height, display: "flex", flexDirection: "column",
      background: C.page, color: C.text, fontFamily: "Inter, InterExt",
    }}>
      {/* the heading, with who sent it on the right */}
      <div style={{ display: "flex", alignItems: "flex-start", padding: `${PAD}px ${PAD}px 0` }}>
      <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
        {locker.brand ? (
          <div style={{ display: "flex", fontSize: 14, fontWeight: 700, letterSpacing: 1.6, color: C.muted, textTransform: "uppercase" }}>
            {locker.brand}
          </div>
        ) : null}
        <div style={{ display: "flex", fontSize: 26, fontWeight: 700, marginTop: 4 }}>{locker.name || "Locker"}</div>
        <div style={{ display: "flex", fontSize: 14, color: C.faint, marginTop: 4 }}>
          {items.filter((i) => i.kind !== "note").length} file
          {items.filter((i) => i.kind !== "note").length === 1 ? "" : "s"}
          {payload.stamp ? ` · ${payload.stamp}` : ""}
        </div>

        {Array.isArray(locker.channels) && locker.channels.length ? (
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            {locker.channels.map((channel) => (
              <div key={channel.name} style={{
                display: "flex", alignItems: "center", borderRadius: 999, padding: "3px 10px",
                fontSize: 12, fontWeight: 700, background: channel.soft || "#2A2430", color: channel.color || C.text2,
              }}>
                {/* a shop says where it went; approval is its own word */}
                {channel.verb ? `${channel.verb} ${channel.name}` : channel.name}
              </div>
            ))}
          </div>
        ) : null}
      </div>
        {senderBlock(who)}
      </div>

      {/* the board */}
      <div style={{
        display: "flex", position: "relative",
        margin: `${PAD}px ${PAD}px ${PAD}px`,
        width: contentW,
        height: Math.round(boardH * scale),
      }}>
        {items.map((item) => {
          const nameSize = Math.max(9, Math.round(11.5 * scale));
          const h = drawnHeight(item);
          const left = Math.round((item.x - originX) * scale);
          const top = Math.round((item.y - originY) * scale);
          const w = Math.round(item.w * scale);
          const cardH = Math.round(h * scale);
          const mediaH = cardH - Math.round(NAME_ROW * scale);

          if (item.kind === "link") {
            const labelH = Math.round(34 * scale);
            return (
              <div key={item.id} style={{
                position: "absolute", left, top, width: w, height: cardH,
                display: "flex", flexDirection: "column",
                background: C.card, border: `1px solid ${C.border}`, borderRadius: Math.round(12 * scale),
                overflow: "hidden",
              }}>
                {item.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.preview} alt="" width={w} height={cardH - labelH}
                    style={{ width: w, height: cardH - labelH, objectFit: "cover" }} />
                ) : (
                  <div style={{
                    display: "flex", width: w, height: cardH - labelH, background: C.col,
                    alignItems: "center", justifyContent: "center", color: C.faint,
                    fontSize: Math.max(9, Math.round(11 * scale)), padding: `0 ${Math.round(10 * scale)}px`,
                  }}>{fitName(item.url, w, Math.max(9, Math.round(11 * scale)))}</div>
                )}

                <div style={{
                  display: "flex", width: w, height: labelH, alignItems: "center",
                  padding: `0 ${Math.round(9 * scale)}px`, borderTop: `1px solid ${C.border}`,
                  color: C.text2, fontSize: Math.max(9, Math.round(11.5 * scale)),
                }}>
                  {fitName(item.name, w, Math.max(9, Math.round(11.5 * scale)))}
                </div>
              </div>
            );
          }

          if (item.kind === "file") {
            // nothing to draw, so the card states the kind, the name and the size
            return (
              <div key={item.id} style={{
                position: "absolute", left, top, width: w, height: cardH,
                display: "flex", flexDirection: "column", justifyContent: "space-between",
                background: C.card, border: `1px solid ${C.border}`, borderRadius: Math.round(12 * scale),
                padding: Math.round(11 * scale),
              }}>
                <div style={{
                  display: "flex", alignSelf: "flex-start", borderRadius: 999,
                  padding: `${Math.round(2 * scale)}px ${Math.round(8 * scale)}px`,
                  fontSize: Math.max(8, Math.round(10 * scale)), fontWeight: 800, letterSpacing: 0.6,
                  background: C.col, color: C.text2,
                }}>{item.fileKind || "FILE"}</div>

                <div style={{ display: "flex", fontSize: Math.max(10, Math.round(13 * scale)), fontWeight: 600, color: C.text }}>
                  {fitName(item.name, w, Math.max(10, Math.round(13 * scale)))}
                </div>

                <div style={{ display: "flex", fontSize: Math.max(8, Math.round(11 * scale)), color: C.muted }}>
                  {item.fileSize || ""}
                </div>
              </div>
            );
          }

          if (item.kind === "note") {
            return (
              <div key={item.id} style={{
                position: "absolute", left, top, width: w, height: cardH,
                display: "flex", background: C.note, border: `1px solid ${C.noteEdge}`,
                borderRadius: Math.round(12 * scale), padding: Math.round(11 * scale),
                color: C.noteText, fontSize: Math.max(11, Math.round(13 * scale)), lineHeight: 1.45,
                whiteSpace: "pre-wrap",
              }}>
                {String(item.text || "").slice(0, 600)}
              </div>
            );
          }

          return (
            <div key={item.id} style={{
              position: "absolute", left, top, width: w, height: cardH,
              display: "flex", flexDirection: "column",
              background: C.card, border: `1px solid ${C.border}`, borderRadius: Math.round(12 * scale),
              overflow: "hidden",
            }}>
              {item.kind === "image" && item.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.url} alt="" width={w} height={mediaH}
                  style={{ width: w, height: mediaH, objectFit: "cover" }} />
              ) : (
                <div style={{
                  display: "flex", width: w, height: mediaH, background: C.col,
                  alignItems: "center", justifyContent: "center", color: C.faint, fontSize: 14,
                }}>{item.kind === "video" ? "VIDEO" : item.kind}</div>
              )}
              <div style={{
                display: "flex", width: w, height: Math.round(NAME_ROW * scale),
                alignItems: "center", padding: `0 ${Math.round(9 * scale)}px`,
                borderTop: `1px solid ${C.border}`, color: C.text2,
                fontSize: nameSize, whiteSpace: "nowrap", overflow: "hidden",
              }}>
                {fitName(item.name, w, nameSize)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return { element, width, height };
}
