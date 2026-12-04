import { Fragment } from "react";
import { FONT_STACK } from "./print-fonts";

/* The whole playbook board as one picture: the title, its details, and every
   stage. The plug library on the side is not part of the playbook, so it is
   not drawn.

   Satori has no CSS grid and no text wrapping control, so every box is sized
   here and the height is worked out before anything is drawn. Margins are the
   same on all four sides. */

const PAD = 40;                 // the equal margin around everything
const W_MIN = 920;
const LANE_MIN = 300;           // a lane never gets narrower than this
const LANE_GAP = 16;
const BAND_PAD = 14;
const RAIL = 38;                // the numbered circle and the line under it
const DOT = 26;
const ROW_GAP = 10;   // the same gap the rows have top to bottom
const STRIP_H = 44;   // a section drawn closed rather than card by card

/* What one card gets when several share a row. Each still carries its own
   numbered rail, so that comes out of the width too. */
const rowCardWidth = (laneWidth, count) => (count > 1
  ? Math.floor((laneWidth - (count - 1) * ROW_GAP) / count)
  : laneWidth);

/* The board is dark on screen, so the picture is too: a light export of a dark
   board looks like a different product. */
const C = {
  page: "#141217",
  card: "#1B191F",
  band: "#201B1E",
  border: "#2E2B35",
  bandBorder: "#4A2F2C",
  text: "#ECEAEF",
  text2: "#B4B0BB",
  muted: "#8A8693",
  faint: "#6B6775",
  chip: "#262430",
  deptChip: "#3A241D",
  deptText: "#F0784B",
};

const PRI = {
  low: { name: "Low", color: "#5BBE8A", soft: "#1E3329" },
  medium: { name: "Medium", color: "#E0A93C", soft: "#332B19" },
  high: { name: "High", color: "#F0738C", soft: "#361F26" },
};

/* The page sends each status's light tint, which would glare on a dark card,
   so the pill gets a dim wash of its own colour instead. */
const darken = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return C.chip;
  const n = parseInt(m[1], 16);
  const mix = (c) => Math.round(c * 0.26 + 0x20 * 0.74);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};

const CHARS_PER = (px, width) => Math.max(8, Math.floor(width / (px * 0.54)));
const linesFor = (text, px, width) => {
  const chars = CHARS_PER(px, width);
  return String(text || "").split("\n")
    .reduce((n, line) => n + Math.max(1, Math.ceil((line.length || 1) / chars)), 0);
};
const clip = (text, px, width) => {
  const chars = CHARS_PER(px, width);
  const value = String(text || "");
  return value.length > chars ? `${value.slice(0, Math.max(1, chars - 1))}…` : value;
};

/* How tall one step card is at a given lane width. Worked out the same way it
   is drawn, so nothing is clipped and no white space is left at the bottom.
   The chips are the part that catches people out: they wrap, and a lane narrow
   enough makes them wrap twice. */
const CHIP_H = 22, CHIP_GAP = 6;
const chipWidth = (text) => String(text || "").length * 6.2 + 18;

function chipRows(labels, width) {
  let rows = 1;
  let used = 0;
  for (const label of labels.filter(Boolean)) {
    const w = chipWidth(label) + CHIP_GAP;
    if (used + w > width && used > 0) { rows += 1; used = w; } else { used += w; }
  }
  return rows;
}

/* ---- Guide cards ----

   A guide's card is for reading, so the picture shows what the card says in
   full: its label, details, notes, pictures and links, and none of the status,
   dates or owners a playbook step carries. */
const GUIDE = { step: "#F0784B", decision: "#E0A93C", decisionSoft: "#332B19", decisionCard: "#211D17" };
const IMG_GAP = 10, IMG_MAX_H = 260, CAPTION_PAD = 12;

/* Pictures laid out the way the board lays them: up to three across, each as
   tall as its own proportions allow, to a ceiling. Worked out here so the
   card's height is known before it is drawn. */
function imageLayout(step, inner) {
  const pics = step.images || [];
  if (!pics.length) return { rows: [], total: 0 };
  const cols = Math.min(pics.length, 3);
  const cell = Math.floor((inner - (cols - 1) * IMG_GAP) / cols);
  const rows = [];
  for (let i = 0; i < pics.length; i += cols) {
    const items = pics.slice(i, i + cols).map((im) => {
      const imgH = im.src && im.w > 0
        ? Math.min(IMG_MAX_H, Math.max(40, Math.round((cell - 2) * im.h / im.w)))
        : 70;
      const cap = im.caption ? linesFor(im.caption, 11, cell - 16) * 15 + CAPTION_PAD : 0;
      return { im, imgH, cap, h: imgH + cap + 2 };
    });
    rows.push({ items, height: items.reduce((t, x) => Math.max(t, x.h), 0) });
  }
  const total = rows.reduce((t, r) => t + r.height, 0) + (rows.length - 1) * IMG_GAP;
  return { rows, cell, total };
}

function guideHeight(step, width) {
  const inner = width - 28;
  let h = 12 + CHIP_H;                                           // top padding and the label row
  h += 8 + linesFor(step.title, 15, inner) * 21;                 // title
  if (step.desc) h += 6 + linesFor(step.desc, 13, inner) * 19;   // in full, not clipped
  if (step.notes) h += 8 + linesFor(step.notes, 12, inner - 20) * 17 + 20;
  const pics = imageLayout(step, inner);
  if (pics.total) h += 10 + pics.total;
  const tools = step.tools || [];
  if (tools.length) h += 8 + chipRows(tools.map((t) => `${t.name || ""}   `), inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  const links = step.links || [];
  if (links.length) h += 8 + chipRows(links.map((l) => l.label), inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  return h + 12;                                                 // bottom padding
}

function stepHeight(step, width) {
  if (step.guide) return guideHeight(step, width);
  const inner = width - 28;                         // inside the card's padding
  let h = 12;                                       // top padding
  if (PRI[step.priority]) h += CHIP_H + 8;          // the pill and the gap under it, when there is one
  h += linesFor(step.title, 15, inner) * 21;        // title
  if (step.desc) h += 4 + Math.min(2, linesFor(step.desc, 12, inner)) * 17;

  const chips = [step.deptName, step.typeName, step.duration, step.statusName];
  h += 10 + chipRows(chips, inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;

  // The tools row, when the step names any. An icon is wider than its letters.
  const tools = step.tools || [];
  if (tools.length) {
    const labels = tools.map((t) => `${t.name || ""}   `);
    h += 8 + chipRows(labels, inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  }

  if (step.when) h += 8 + 16;                       // the target line
  if (step.subtasks?.length) h += 9 + step.subtasks.length * 22;
  if (step.people?.length) h += 10 + 26;            // the people row, only when there is one
  h += 12;                                          // bottom padding
  return h;
}

export function buildPlaybookImage(payload = {}) {
  const flow = payload.flow || {};
  const stages = Array.isArray(flow.stages) ? flow.stages : [];

  // The widest stage decides the picture's width, so no lane is squeezed.
  const widestFan = stages.reduce((n, s) => Math.max(n, s.lanes?.length || 1), 1);
  const contentW = Math.max(
    W_MIN - PAD * 2,
    widestFan > 1
      ? widestFan * (LANE_MIN + RAIL) + (widestFan - 1) * LANE_GAP + BAND_PAD * 2
      : 0
  );
  const W = contentW + PAD * 2;

  // What a card gets, once its rail has taken its share.
  const laneWidth = (count) => (count > 1
    ? Math.floor((contentW - BAND_PAD * 2 - (count - 1) * LANE_GAP) / count) - RAIL
    : contentW - RAIL);

  /* ---- height ---- */
  const titleLines = linesFor(flow.name || "Playbook", 30, contentW);
  // The products this playbook covers, when it covers any.
  const skus = flow.skus || [];

  /* Work out each lane's exact vertical layout once. The same measurements
     drive both the cards and the connector rail, so a label, folded section,
     or branch gap cannot make the rail drift away from its numbered markers. */
  const stageLayouts = stages.map((stage, stageIndex) => {
    const lanes = stage.lanes || [];
    const fanned = lanes.length > 1;
    const width = laneWidth(lanes.length);
    const laneLayouts = lanes.map((lane, laneIndex) => {
      const labelHeight = lane.label ? 30 : 0;
      if (lane.folded) {
        return {
          lane, laneIndex, labelHeight, folded: true,
          rows: [], height: labelHeight + STRIP_H + 10,
        };
      }

      let y = labelHeight;
      const rows = (lane.rows || []).map((row, rowIndex) => {
        const cardWidth = rowCardWidth(width, row.length);
        const rowHeight = row.reduce((tall, step) => Math.max(tall, stepHeight(step, cardWidth)), 0) + 10; // card bottom margin
        const connectorHeight = rowIndex > 0 && row[0]?.guide ? 18 : 0;
        y += connectorHeight;
        const layout = { row, rowIndex, y, height: rowHeight, connectorHeight };
        y += rowHeight;
        return layout;
      });
      return { lane, laneIndex, labelHeight, folded: false, rows, height: y };
    });

    const contentHeight = laneLayouts.reduce((tall, lane) => Math.max(tall, lane.height), 0);
    const height = contentHeight + (fanned ? BAND_PAD * 2 : 0);
    return { stage, stageIndex, lanes: laneLayouts, fanned, width, contentHeight, height };
  });

  let H = PAD;
  H += titleLines * 38 + 6 + 18;                    // title and the detail line
  if (flow.desc) H += linesFor(flow.desc, 13, contentW) * 19 + 14;
  if (skus.length) H += 12 + chipRows(skus.map((s) => s.sku), contentW) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  H += 10;
  stageLayouts.forEach(({ height }) => { H += height + 18; });
  H += PAD - 18;

  /* One continuous, orthogonal rail connects every visible numbered marker.
     Section labels and folded/locked strips occupy the card column, not this
     left rail, so the path remains visible while passing through them. */
  const connectorMarkers = [];
  let stageY = 0;
  stageLayouts.forEach((layout) => {
    layout.lanes.forEach((laneLayout) => {
      if (laneLayout.folded) return;
      const laneOffsetX = (layout.fanned ? BAND_PAD : 0)
        + laneLayout.laneIndex * (layout.width + RAIL + LANE_GAP);
      laneLayout.rows.forEach((rowLayout) => {
        if (!rowLayout.row.length) return;
        connectorMarkers.push({
          x: laneOffsetX + RAIL / 2,
          y: stageY + (layout.fanned ? BAND_PAD : 0) + rowLayout.y + DOT / 2,
          stageIndex: layout.stageIndex,
          stageTop: stageY,
          stageBottom: stageY + layout.height,
          laneIndex: laneLayout.laneIndex,
          fanned: layout.fanned,
        });
      });
    });
    stageY += layout.height + 18;
  });

  const connectorPath = connectorMarkers.slice(1).reduce((path, point, index) => {
    const previous = connectorMarkers[index];
    if (previous.stageIndex !== point.stageIndex) {
      // Use the open gap between stages for a horizontal change of lane.
      const routeY = previous.stageBottom + 9;
      return `${path} V ${routeY} H ${point.x} V ${point.y}`;
    }
    if (previous.laneIndex !== point.laneIndex) {
      // Parallel lanes meet in the clear top gutter of their shared stage.
      const routeY = point.stageTop + 6;
      return `${path} V ${routeY} H ${point.x} V ${point.y}`;
    }
    return `${path} V ${point.y}`;
  }, connectorMarkers.length ? `M ${connectorMarkers[0].x} ${connectorMarkers[0].y}` : "");
  const connectorHeight = stageLayouts.reduce((sum, stage) => sum + stage.height + 18, 0);

  /* ---- drawing ---- */
  const chip = (text, color, soft, key) => (
    <div key={key} style={{
      display: "flex", alignItems: "center", height: 22, paddingLeft: 9, paddingRight: 9,
      marginRight: 6, borderRadius: 11, backgroundColor: soft,
    }}>
      <div style={{ display: "flex", fontSize: 11, fontWeight: 700, color }}>{text}</div>
    </div>
  );

  /* A tool the step is done in. The route has already turned each icon into
     image data; one that could not be fetched falls back to its first letter,
     so a missing icon never leaves a hole in the row. */
  const toolChip = (tool, key) => (
    <div key={key} style={{
      display: "flex", alignItems: "center", height: CHIP_H, paddingLeft: 4, paddingRight: 9,
      marginRight: CHIP_GAP, borderRadius: 11, backgroundColor: C.chip,
    }}>
      {tool.icon ? (
        <img src={tool.icon} width={15} height={15} style={{ width: 15, height: 15, borderRadius: 4, marginRight: 6 }} />
      ) : (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "center",
          width: 15, height: 15, borderRadius: 4, marginRight: 6, backgroundColor: "#35323E",
        }}>
          <div style={{ display: "flex", fontSize: 9, fontWeight: 700, color: C.muted }}>
            {String(tool.name || "?").charAt(0).toUpperCase()}
          </div>
        </div>
      )}
      <div style={{ display: "flex", fontSize: 11, fontWeight: 700, color: C.text2 }}>{tool.name}</div>
    </div>
  );

  const guideCard = (step, width, key) => {
    const inner = width - 28;
    const decision = !!step.decision;
    const accent = decision ? GUIDE.decision : GUIDE.step;
    const pics = imageLayout(step, inner);
    return (
      <div key={key} style={{
        display: "flex", flexDirection: "column", width, marginBottom: 10, flexShrink: 0,
        border: decision ? "1px dashed #E0A93C" : "1px solid #2E2B35", borderRadius: 14,
        backgroundColor: decision ? GUIDE.decisionCard : "#1B191F",
        paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 12,
      }}>
        <div style={{ display: "flex" }}>
          {chip(decision ? "Decision" : "Step", accent, decision ? GUIDE.decisionSoft : C.chip, "k")}
          {step.deptName ? chip(clip(step.deptName, 11, inner * 0.5), C.deptText, C.deptChip, "d") : null}
        </div>

        <div style={{ display: "flex", fontSize: 15, fontWeight: 700, marginTop: 8, lineHeight: 1.4, color: C.text }}>
          {step.title || "Untitled card"}
        </div>

        {step.desc ? (
          <div style={{ display: "flex", fontSize: 13, color: C.text2, marginTop: 6, lineHeight: 1.46, whiteSpace: "pre-wrap" }}>{step.desc}</div>
        ) : null}

        {step.notes ? (
          <div style={{
            display: "flex", fontSize: 12, color: C.text2, marginTop: 8, lineHeight: 1.42, whiteSpace: "pre-wrap",
            backgroundColor: C.chip, borderRadius: 10, padding: 10,
          }}>{step.notes}</div>
        ) : null}

        {pics.rows.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 10 }}>
            {pics.rows.map((row, ri) => (
              <div key={ri} style={{ display: "flex", alignItems: "flex-start", marginTop: ri ? IMG_GAP : 0 }}>
                {row.items.map(({ im, imgH }, ci) => (
                  <div key={ci} style={{
                    display: "flex", flexDirection: "column", width: pics.cell, flexShrink: 0,
                    marginRight: ci === row.items.length - 1 ? 0 : IMG_GAP,
                    border: "1px solid " + C.border, borderRadius: 10, backgroundColor: C.chip, overflow: "hidden",
                  }}>
                    {im.src ? (
                      <img src={im.src} width={pics.cell - 2} height={imgH} style={{ width: pics.cell - 2, height: imgH, objectFit: "cover" }} />
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: pics.cell - 2, height: imgH, fontSize: 11, color: C.faint }}>
                        Image unavailable
                      </div>
                    )}
                    {im.caption ? (
                      <div style={{ display: "flex", fontSize: 11, color: C.muted, lineHeight: 1.36, padding: "6px 8px" }}>{im.caption}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {(step.tools || []).length ? (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8 }}>
            {(step.tools || []).map((tool, ti) => toolChip(tool, `tool-${ti}`))}
          </div>
        ) : null}

        {(step.links || []).length ? (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8 }}>
            {(step.links || []).map((l, li) => chip(l.label, "#3E8ED0", C.chip, `link-${li}`))}
          </div>
        ) : null}
      </div>
    );
  };

  const stepCard = (step, width, key) => {
    if (step.guide) return guideCard(step, width, key);
    const pri = PRI[step.priority] || null;         // optional: no priority, no pill
    const inner = width - 28;
    return (
      <div key={key} style={{
        display: "flex", flexDirection: "column", width, marginBottom: 10, flexShrink: 0,
        border: "1px solid #2E2B35", borderRadius: 14, backgroundColor: "#1B191F",
        paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 12,
      }}>
        {pri ? <div style={{ display: "flex" }}>{chip(pri.name, pri.color, pri.soft, "p")}</div> : null}

        <div style={{
          display: "flex", fontSize: 15, fontWeight: 700, marginTop: pri ? 8 : 0, lineHeight: 1.35,
          color: step.done ? C.faint : C.text,
          textDecoration: step.done ? "line-through" : "none",
        }}>{step.title || "Untitled step"}</div>

        {step.desc ? (
          <div style={{ display: "flex", fontSize: 12, color: C.muted, marginTop: 4, lineHeight: 1.4 }}>
            {clip(step.desc, 12, inner * 2)}
          </div>
        ) : null}

        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 10 }}>
          {step.deptName ? chip(clip(step.deptName, 11, inner * 0.5), C.deptText, C.deptChip, "d") : null}
          {step.typeName ? chip(step.typeName, C.text2, C.chip, "t") : null}
          {step.duration ? chip(step.duration, C.text2, C.chip, "u") : null}
          {step.statusName ? chip(step.statusName, step.statusColor || C.muted, darken(step.statusColor), "s") : null}
        </div>

        {(step.tools || []).length ? (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8 }}>
            {(step.tools || []).map((tool, ti) => toolChip(tool, `tool-${ti}`))}
          </div>
        ) : null}

        {step.when ? (
          <div style={{ display: "flex", fontSize: 11.5, color: C.muted, marginTop: 8 }}>
            Target {step.when.day}, {step.when.time}
          </div>
        ) : null}

        {step.subtasks?.length ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 9 }}>
            {step.subtasks.map((sub, si) => (
              <div key={si} style={{ display: "flex", alignItems: "center", height: 22 }}>
                <div style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  width: 13, height: 13, borderRadius: 4, marginRight: 8,
                  backgroundColor: sub.done ? "#3FA37A" : "transparent",
                  border: sub.done ? "1px solid #3FA37A" : "1.5px solid #4A4753",
                }}>
                  {sub.done ? (
                    <svg width="9" height="9" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  ) : null}
                </div>
                <div style={{
                  display: "flex", flex: 1, fontSize: 12, color: sub.done ? C.faint : C.text2,
                  textDecoration: sub.done ? "line-through" : "none",
                }}>{clip(sub.title, 12, inner - 70)}</div>
                {(sub.people || []).slice(0, 3).map((m, k) => (
                  <div key={k} style={{
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: 17, height: 17, borderRadius: 9, marginLeft: k ? -5 : 0,
                    backgroundColor: m.c || "#9A9CA6", border: "1.5px solid " + C.card,
                  }}>
                    <div style={{ display: "flex", fontSize: 8, fontWeight: 700, color: "#fff" }}>{m.i}</div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {/* No one on the step means no row at all: an "Unassigned" label only
            adds noise to a picture people are going to read quickly. */}
        {(step.people || []).length ? (
          <div style={{ display: "flex", alignItems: "center", marginTop: 10, height: 26 }}>
            {(step.people || []).slice(0, 5).map((m, k) => (
              <div key={k} style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 24, height: 24, borderRadius: 12, marginLeft: k ? -6 : 0,
                backgroundColor: m.c || "#9A9CA6", border: "2px solid " + C.card,
              }}>
                <div style={{ display: "flex", fontSize: 9.5, fontWeight: 700, color: "#fff" }}>{m.i}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  /* The rail the board draws: a numbered circle per step with a line running
     down to the next one, so the order reads at a glance. */
  const railPlain = (step, cardH, isLast) => (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center",
      width: RAIL, flexShrink: 0, marginRight: 0,
    }}>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: DOT, height: DOT, borderRadius: DOT / 2, flexShrink: 0,
        backgroundColor: step.done ? (step.statusColor || "#3FA37A") : C.card,
        border: `2px solid ${step.statusColor || C.muted}`,
      }}>
        <div style={{ display: "flex", fontSize: 11, fontWeight: 700, color: step.done ? "#fff" : (step.statusColor || C.muted) }}>
          {step.no || ""}
        </div>
      </div>
    </div>
  );

  /* A guide's rail: the same numbered line, in the card's own colour, with a
     diamond where the card is a decision. */
  const guideRail = (step, cardH, isLast) => {
    const accent = step.decision ? GUIDE.decision : GUIDE.step;
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: RAIL, flexShrink: 0 }}>
        {step.decision ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: DOT, height: DOT, flexShrink: 0 }}>
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "center", width: 20, height: 20,
              transform: "rotate(45deg)", borderRadius: 4, backgroundColor: C.card, border: `2px solid ${accent}`,
            }}>
              <div style={{ display: "flex", transform: "rotate(-45deg)", fontSize: 11, fontWeight: 700, color: accent }}>{step.no || ""}</div>
            </div>
          </div>
        ) : (
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "center",
            width: DOT, height: DOT, borderRadius: DOT / 2, flexShrink: 0,
            backgroundColor: C.card, border: `2px solid ${accent}`,
          }}>
            <div style={{ display: "flex", fontSize: 11, fontWeight: 700, color: accent }}>{step.no || ""}</div>
          </div>
        )}
      </div>
    );
  };
  const rail = (step, cardH, isLast) => (step.guide ? guideRail(step, cardH, isLast) : railPlain(step, cardH, isLast));

  /* A section drawn closed: what the board shows in place of its cards when
     it is folded away, locked, or not this person's to read. */
  const foldedStrip = (folded, width) => {
    const n = Number(folded.count) || 0;
    const tasks = `${n} ${n === 1 ? "task" : "tasks"}`;
    const text = folded.reason === "locked" ? `${tasks}, locked`
      : folded.reason === "restricted" ? `${tasks}, restricted`
        : `${tasks}, hidden in this view`;
    return (
      <div style={{
        display: "flex", alignItems: "center", flexShrink: 0,
        marginLeft: RAIL, width, height: STRIP_H, marginBottom: 10,
        borderRadius: 14, border: "1px dashed " + C.border, backgroundColor: C.card,
        paddingLeft: 14, paddingRight: 14,
      }}>
        <svg width="13" height="13" viewBox="0 0 24 24" style={{ marginRight: 9 }}>
          <rect x="3" y="11" width="18" height="11" rx="2" fill="none" stroke={C.muted} strokeWidth="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" fill="none" stroke={C.muted} strokeWidth="2" />
        </svg>
        <div style={{ display: "flex", fontSize: 12, fontWeight: 600, color: C.muted }}>{text}</div>
      </div>
    );
  };

  const laneBlock = (lane, width, key) => (
    <div key={key} style={{ display: "flex", flexDirection: "column", width: width + RAIL, flexShrink: 0, position: "relative", zIndex: 2 }}>
      {lane.label ? (
        <div style={{ display: "flex", alignItems: "center", height: 30, paddingLeft: RAIL }}>
          {lane.color ? (
            <div style={{ display: "flex", width: 9, height: 9, borderRadius: 5, backgroundColor: lane.color, marginRight: 8 }} />
          ) : null}
          <div style={{ display: "flex", fontSize: 13, fontWeight: 700, color: lane.color || C.text }}>
            {clip(lane.label, 13, width - 30)}
          </div>
        </div>
      ) : null}
      {lane.folded ? foldedStrip(lane.folded, width) : (lane.rows || []).map((row, ri) => {
        const cw = rowCardWidth(width, row.length);
        const last = ri === (lane.rows || []).length - 1;
        /* The line runs to the next number, so it follows the row's height,
           not the first card's: the card beside it may be the taller one. */
        const rowH = row.reduce((tall, step) => Math.max(tall, stepHeight(step, cw)), 0);
        const connector = ri > 0 && row[0]?.guide ? (
          <div key={`connector-${ri}`} style={{ display: "flex", height: 18, marginLeft: RAIL, width, flexShrink: 0 }}>
            <svg width="100%" height="18" viewBox="0 0 1000 18" preserveAspectRatio="none">
              <path d="M 500 0 V 9" fill="none" stroke={GUIDE.decision} strokeWidth="2" strokeLinecap="round" />
              {row.length > 1 && <path d={`M ${500 / row.length} 9 H ${1000 - 500 / row.length}`} fill="none" stroke={GUIDE.decision} strokeWidth="2" strokeLinecap="round" />}
              {row.map((_, k) => {
                const x = (k + 0.5) * 1000 / row.length;
                return <path key={k} d={`M ${x} 9 V 18`} fill="none" stroke={GUIDE.decision} strokeWidth="2" strokeLinecap="round" />;
              })}
            </svg>
          </div>
        ) : null;
        return (
          <Fragment key={ri}>
            {connector}
            <div style={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
              {row.map((step, k) => (
                <div key={k} style={{ display: "flex", alignItems: "flex-start", flexShrink: 0, marginRight: k === row.length - 1 ? 0 : ROW_GAP }}>
                  {k === 0 ? rail(step, rowH, last) : null}
                  {stepCard(step, cw, k)}
                </div>
              ))}
            </div>
          </Fragment>
        );
      })}
    </div>
  );

  const element = (
    <div style={{
      width: W, minHeight: H, display: "flex", flexDirection: "column",
      backgroundColor: C.page, fontFamily: FONT_STACK,
      paddingLeft: PAD, paddingRight: PAD, paddingTop: PAD, paddingBottom: PAD,
    }}>
      <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: C.text, lineHeight: 1.25, flexShrink: 0 }}>
        {flow.name || "Playbook"}
      </div>
      <div style={{ display: "flex", fontSize: 13, color: C.muted, marginTop: 6, flexShrink: 0 }}>
        {[
          (flow.depts || []).map((d) => d.name).join(" · "),
          `${stages.reduce((n, s) => n + (s.lanes || []).reduce((m, l) => m + (l.rows || []).reduce((r, row) => r + row.length, 0), 0), 0)} steps`,
          // with the dates put away there is nothing to call projected
          flow.state === "running" ? "running"
            : flow.state === "paused" ? "on hold"
              : flow.hideDates ? "not started" : "not started — dates are projected",
          payload.stamp ? `as of ${payload.stamp}` : "",
        ].filter(Boolean).join(" · ")}
      </div>

      {flow.desc ? (
        <div style={{ display: "flex", fontSize: 13, color: C.text2, marginTop: 14, lineHeight: 1.45, flexShrink: 0 }}>
          {flow.desc}
        </div>
      ) : null}

      {(flow.skus || []).length ? (
        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 12, flexShrink: 0 }}>
          {(flow.skus || []).map((s, i) => chip(s.sku, C.text2, C.chip, `sku-${i}`))}
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", marginTop: 10, flexShrink: 0, position: "relative" }}>
        {connectorPath ? (
          <svg
            width={contentW}
            height={connectorHeight}
            viewBox={`0 0 ${contentW} ${connectorHeight}`}
            style={{ position: "absolute", left: 0, top: 0, zIndex: 1, overflow: "visible", pointerEvents: "none" }}
          >
            <path d={connectorPath} fill="none" stroke={flow.type === "guide" ? GUIDE.step : C.border} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
        {stageLayouts.map((stageLayout, si) => {
          const { lanes, fanned, width } = stageLayout;
          const row = (
            <div style={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
              {lanes.map((laneLayout, li) => (
                <div key={li} style={{ display: "flex", flexShrink: 0, marginRight: li === lanes.length - 1 ? 0 : LANE_GAP }}>
                  {laneBlock(laneLayout.lane, width, li)}
                </div>
              ))}
            </div>
          );

          if (!fanned) {
            return <div key={si} style={{ display: "flex", flexDirection: "column", marginBottom: 18, flexShrink: 0 }}>{row}</div>;
          }

          return (
            <div key={si} style={{ display: "flex", flexDirection: "column", marginBottom: 18, flexShrink: 0 }}>
              <div style={{
                display: "flex", flexDirection: "column", flexShrink: 0,
                border: "1px dashed " + C.bandBorder, borderRadius: 18, backgroundColor: C.band,
                padding: BAND_PAD, position: "relative", zIndex: 0,
              }}>
                {row}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return { element, width: W, height: H };
}
