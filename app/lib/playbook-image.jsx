import { FONT_STACK } from "./print-fonts";
import {
  ARROW_H, ARROW_W, CARD_W, PIC_W, arrowHead, boardBounds, cardLines, guessHeight, pictureHeight, routeLine,
} from "./guide-board";

/* The whole playbook board as one picture: the title, its details, and every
   stage. The plug library on the side is not part of the playbook, so it is
   not drawn.

   Satori has no CSS grid and no text wrapping control, so every box is sized
   here and the height is worked out before anything is drawn. Margins are the
   same on all four sides. */

const PAD = 40;                 // the equal margin around everything
const W_MIN = 920;
const LANE_MIN = 300;           // a lane never gets narrower than this
const LANE_GAP = 14;
const BAND_PAD = 14;
const RAIL = 44;                // 30px marker plus the live board's 14px card gutter
const DOT = 30;
const ROW_GAP = 18;   // the live board's gap between cards in a row
const BRANCH_H = 36;  // the live board's room between a decision and its branches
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

/* The card's border, and the few pixels Satori adds over the line heights
   asked for here. Measured from real renders: over-reckoning a card costs a
   little background at the foot of the picture, under-reckoning cuts it off. */
const SLACK = 9;

function guideHeight(step, width) {
  const inner = width - 28;
  let h = 12 + CHIP_H;                                           // top padding and the label row
  h += 8 + linesFor(step.title, 15, inner) * 21;                 // title
  if (step.desc) h += 6 + linesFor(step.desc, 13, inner) * 21;   // in full, not clipped
  if (step.notes) h += 8 + linesFor(step.notes, 12, inner - 20) * 18 + 22;
  const pics = imageLayout(step, inner);
  if (pics.total) h += 10 + pics.total;
  const tools = step.tools || [];
  if (tools.length) h += 8 + chipRows(tools.map((t) => `${t.name || ""}   `), inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  const links = step.links || [];
  if (links.length) h += 8 + chipRows(links.map((l) => l.label), inner) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  /* The line heights above are what the board asks for; Satori draws a few
     pixels more per card. SLACK is that difference, measured against real
     renders, so the picture is never cut short at the foot. */
  return h + 12 + SLACK;                                         // bottom padding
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
  return h + SLACK;
}


/* A guide drawn as a board, which is what a guide is once its cards have been
   placed and joined up. The geometry is the one the live board works from, so
   the picture is the board rather than a retelling of it. */
function buildBoardImage(payload) {
  const flow = payload.flow || {};
  const cards = (flow.board?.cards || []).map((card) => {
    /* The first picture, drawn the width the card has inside it and as tall as
       its own proportions make it: the same picture, at the same size, as the
       card on the board. One that could not be read is left out rather than
       leaving a hole. */
    const first = (card.images || [])[0];
    const pic = first?.src ? { src: first.src, h: pictureHeight(card) } : null;
    return {
      ...card,
      pic,
      h: guessHeight({
        title: card.title, desc: card.desc, tools: card.tools, subtasks: card.subtasks,
        images: pic ? card.images : [],
      }),
    };
  });
  const sizes = Object.fromEntries(cards.map((c) => [c.id, c.h]));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const least = {
    x: cards.reduce((n, c) => Math.min(n, c.x), 0),
    y: cards.reduce((n, c) => Math.min(n, c.y), 0),
  };
  const laid = cards.map((c) => ({ ...c, x: c.x - least.x, y: c.y - least.y }));
  const spots = new Map(laid.map((c) => [c.id, c]));
  const bounds = boardBounds(laid, sizes);

  const PADDING = 40;
  const header = 64 + (flow.desc ? 28 : 0);
  const W = Math.max(W_MIN, bounds.width + PADDING * 2);
  const H = header + bounds.height + PADDING * 2 + 24;

  const bar = (key, left, top, width, height, colour) => (
    <div key={key} style={{ position: "absolute", left, top, width, height, backgroundColor: colour, borderRadius: 1 }} />
  );

  const element = (
    <div style={{
      width: W, height: H, display: "flex", flexDirection: "column",
      backgroundColor: C.page, fontFamily: FONT_STACK,
      paddingLeft: PADDING, paddingRight: PADDING, paddingTop: PADDING, paddingBottom: PADDING,
    }}>
      <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: C.text, lineHeight: 1.25, flexShrink: 0 }}>
        {flow.name || "Guide"}
      </div>
      <div style={{ display: "flex", fontSize: 13, color: C.muted, marginTop: 6, flexShrink: 0 }}>
        {[
          (flow.depts || []).map((d) => d.name).join(" · "),
          `${cards.length} card${cards.length === 1 ? "" : "s"}`,
          payload.stamp ? `as of ${payload.stamp}` : "",
        ].filter(Boolean).join(" · ")}
      </div>
      {flow.desc ? (
        <div style={{ display: "flex", fontSize: 13, color: C.text2, marginTop: 10, flexShrink: 0 }}>{flow.desc}</div>
      ) : null}

      <div style={{
        display: "flex", position: "relative", marginTop: 24,
        width: bounds.width, height: bounds.height, flexShrink: 0,
      }}>
        {/* the lines, under the cards */}
        {(flow.board?.lines || []).map((line, li) => {
          const from = spots.get(line.from);
          const to = spots.get(line.to);
          if (!from || !to) return null;
          const route = routeLine(from, to, sizes);
          return (
            <div key={`l${li}`} style={{ display: "flex", position: "absolute", left: 0, top: 0, width: bounds.width, height: bounds.height }}>
              {route.bars.map((b, i) => bar(`b${li}-${i}`, b.x, b.y, b.w, b.h, GUIDE.decision))}
              {/* the same solid head the board draws */}
              <img src={arrowHead(GUIDE.decision)} width={ARROW_W} height={ARROW_H} style={{
                position: "absolute", left: route.arrow.x - ARROW_W / 2, top: route.arrow.y - ARROW_H,
                width: ARROW_W, height: ARROW_H,
              }} />
              {/* what the route is called, sitting on the line */}
              {line.label ? (
                <div style={{
                  display: "flex", position: "absolute",
                  left: route.at.x - Math.round(Math.min(150, clip(line.label, 11, 150).length * 6.2) / 2) - 8,
                  top: route.at.y - 9, height: 18, alignItems: "center",
                  paddingLeft: 7, paddingRight: 7, borderRadius: 999,
                  backgroundColor: C.chip, border: `1px solid ${GUIDE.decision}`,
                  fontSize: 11, fontWeight: 700, color: GUIDE.decision,
                }}>{clip(line.label, 11, 150)}</div>
              ) : null}
            </div>
          );
        })}

        {/* the cards */}
        {laid.map((card) => (
          <div key={card.id} style={{
            position: "absolute", left: card.x, top: card.y, width: CARD_W, height: card.h,
            display: "flex", flexDirection: "column", borderRadius: 16,
            paddingLeft: 14, paddingRight: 14, paddingTop: 11, paddingBottom: 11,
            backgroundColor: card.decision ? GUIDE.decisionCard : C.card,
            border: `1px ${card.decision ? "dashed" : "solid"} ${card.decision ? GUIDE.decision : C.border}`,
          }}>
            <div style={{ display: "flex", flexShrink: 0 }}>
              <div style={{
                display: "flex", fontSize: 10, fontWeight: 700, borderRadius: 999,
                paddingLeft: 8, paddingRight: 8, paddingTop: 2, paddingBottom: 2,
                color: card.decision ? GUIDE.decision : C.text2,
                backgroundColor: card.decision ? GUIDE.decisionSoft : C.chip,
              }}>{card.decision ? "Decision" : "Step"}</div>
            </div>
            <div style={{ display: "flex", fontSize: 14, fontWeight: 600, color: C.text, marginTop: 7, lineHeight: 1.3 }}>
              {clip(card.title || "Untitled", 14, (CARD_W - 28) * cardLines(card).title)}
            </div>
            {card.desc ? (
              <div style={{ display: "flex", fontSize: 12, color: C.text2, marginTop: 4, lineHeight: 1.35 }}>
                {clip(card.desc, 12, (CARD_W - 28) * 2)}
              </div>
            ) : null}
            {card.pic?.src ? (
              <img src={card.pic.src} width={PIC_W} height={card.pic.h}
                style={{ width: PIC_W, height: card.pic.h, marginTop: 8, borderRadius: 10, objectFit: "contain" }} />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );

  return { element, width: W, height: H };
}

export function buildPlaybookImage(payload = {}) {
  const flow = payload.flow || {};
  /* A guide whose cards have been placed is drawn as the board it is. */
  if (flow.board?.cards?.length) return buildBoardImage(payload);
  const stages = Array.isArray(flow.stages) ? flow.stages : [];

  /* A guide is read by following the routes, not by counting down a list, so
     its cards carry no numbered marker and no rail: the gutter those needed
     goes back to the cards, and a band of routes carries neither a box nor a
     line of its own. */
  const guide = flow.type === "guide"
    || stages.some((st) => (st.lanes || []).some((ln) => (ln.rows || []).some((row) => row.some((step) => step?.guide))));
  const RAIL_W = guide ? 0 : RAIL;
  const bandPad = (fanned) => (fanned && guide ? 0 : BAND_PAD);

  // The widest stage decides the picture's width, so no lane is squeezed.
  const widestFan = stages.reduce((n, s) => Math.max(n, s.lanes?.length || 1), 1);
  const contentW = Math.max(
    W_MIN - PAD * 2,
    widestFan > 1
      ? widestFan * (LANE_MIN + RAIL_W) + (widestFan - 1) * LANE_GAP + BAND_PAD * 2
      : 0
  );
  const W = contentW + PAD * 2;

  // What a card gets, once its rail and the band's padding have taken theirs.
  const laneWidth = (count) => (count > 1
    ? Math.floor((contentW - bandPad(true) * 2 - (count - 1) * LANE_GAP) / count) - RAIL_W
    : contentW - RAIL_W);

  /* ---- height ---- */
  const titleLines = linesFor(flow.name || "Playbook", 30, contentW);
  let H = PAD;
  H += titleLines * 38 + 6 + 18;                    // title and the detail line
  if (flow.desc) H += linesFor(flow.desc, 13, contentW) * 19 + 14;
  // The products this playbook covers, as a wrapped row of codes.
  const skus = flow.skus || [];
  if (skus.length) H += 12 + chipRows(skus.map((s) => s.sku), contentW) * (CHIP_H + CHIP_GAP) - CHIP_GAP;
  H += 10;

  /* Lay out every lane and row once. The same measurements are used for the
     cards, number markers, and connector paths, so the export cannot drift
     when a section heading, a folded strip, or a taller neighbouring card is
     present. */
  const stageLayouts = stages.map((stage, stageIndex) => {
    const lanes = stage.lanes || [];
    const fanned = lanes.length > 1;
    const width = laneWidth(lanes.length);
    const routeBand = fanned && guide;     // the routes out of one question
    /* The band below is reached by a line out of this stage, and out of one
       column of it in particular: the one whose last card is the question the
       band is named after. */
    const below = stages[stageIndex + 1];
    const feedsRoutes = guide && (below?.lanes?.length || 0) > 1;
    const askedBelow = feedsRoutes ? String(below.routeFrom || "").trim() : "";
    const tailLane = !askedBelow ? -1 : lanes.findIndex((lane) => {
      const rows = lane.rows || [];
      const last = rows[rows.length - 1] || [];
      return String(last[last.length - 1]?.title || "").trim() === askedBelow;
    });
    const laneLayouts = lanes.map((lane, laneIndex) => {
      const labelHeight = lane.label && !routeBand ? 30 : 0;
      if (lane.folded) {
        return {
          lane, laneIndex, labelHeight, folded: true, rows: [],
          height: labelHeight + STRIP_H + ROW_GAP,
        };
      }
      let y = labelHeight;
      const rows = (lane.rows || []).map((row, rowIndex) => {
        const cardWidth = rowCardWidth(width, row.length);
        const cardHeight = row.reduce((tall, step) => Math.max(tall, stepHeight(step, cardWidth)), 0);
        // Preserve the larger breathing room used by the live Playbook
        // between a decision card and its branch cards.
        const nextRow = lane.rows?.[rowIndex + 1];
        const isDecisionBranch = row.length === 1 && !!row[0]?.decision && nextRow?.length > 1;
        /* The same gap down the page as across it, so a card sits the same
           distance from the one below it as from the one beside it. The last
           card above a band of routes is the exception: the line out of it
           starts there, so nothing is left between them. */
        const last = rowIndex === (lane.rows?.length || 1) - 1;
        const gapAfter = isDecisionBranch ? BRANCH_H : (feedsRoutes && last ? 0 : ROW_GAP);
        const rowHeight = cardHeight + gapAfter;
        const layout = { row, rowIndex, y, cardWidth, cardHeight, rowHeight, gapAfter };
        y += rowHeight;
        return layout;
      });
      return { lane, laneIndex, labelHeight, folded: false, rows, height: y, tail: 0 };
    });
    const tallest = laneLayouts.reduce((tall, lane) => Math.max(tall, lane.height), 0);
    /* The column the band below comes out of carries the line down from its
       last card to the foot of the band, so nothing is left unjoined. */
    if (tailLane >= 0 && laneLayouts[tailLane]) {
      laneLayouts[tailLane].tail = Math.max(0, tallest - laneLayouts[tailLane].height);
    }
    /* A band of routes carries the question's connector above it and no box
       around it, so it is reckoned without the box's padding. */
    const pad = bandPad(fanned);
    const height = fanned ? tallest + pad * 2 + (routeBand ? BRANCH_H : 0) : tallest;
    return { stage, stageIndex, lanes: laneLayouts, fanned, routes: routeBand, width, tallest, height, pad };
  });

  stageLayouts.forEach((stage) => { H += stage.height + 18; });
  H += PAD - 18;

  /* Nothing here is drawn from a predicted position any more.

     The lines used to be one SVG laid over the picture at coordinates worked
     out ahead of time, and every small error in guessing how tall a card or a
     heading would come out moved them off the cards. They are drawn in the
     flow instead now, beside and between the cards themselves, which is how
     the live board draws them: wherever a card actually lands, its line is
     already attached to it. */

  /* Does this section hold any numbered cards? A heading on its own does not,
     and the rail has to pass straight through it. */
  const numbersIn = (stageIndex) => stageLayouts[stageIndex].lanes
    .some((laneLayout) => laneLayout.rows.length > 0);

  /* ---- drawing ---- */
  const chip = (text, color, soft, key) => (
    <div key={key} style={{
      display: "flex", alignItems: "center", height: CHIP_H, paddingLeft: 9, paddingRight: 9,
      marginRight: CHIP_GAP, marginBottom: CHIP_GAP, borderRadius: 11, backgroundColor: soft,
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
      marginRight: CHIP_GAP, marginBottom: CHIP_GAP, borderRadius: 11, backgroundColor: C.chip,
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
        display: "flex", flexDirection: "column", width, boxSizing: "border-box", flexShrink: 0,
        border: decision ? "1px dashed #E0A93C" : "1px solid #2E2B35", borderRadius: 14,
        backgroundColor: decision ? GUIDE.decisionCard : "#1B191F",
        paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 12,
      }}>
        <div style={{ display: "flex", marginBottom: -CHIP_GAP }}>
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
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8, marginBottom: -CHIP_GAP }}>
            {(step.tools || []).map((tool, ti) => toolChip(tool, `tool-${ti}`))}
          </div>
        ) : null}

        {(step.links || []).length ? (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8, marginBottom: -CHIP_GAP }}>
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
        display: "flex", flexDirection: "column", width, boxSizing: "border-box", flexShrink: 0,
        border: "1px solid #2E2B35", borderRadius: 14, backgroundColor: "#1B191F",
        paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 12,
      }}>
        {pri ? <div style={{ display: "flex", marginBottom: -CHIP_GAP }}>{chip(pri.name, pri.color, pri.soft, "p")}</div> : null}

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

        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 10, marginBottom: -CHIP_GAP }}>
          {step.deptName ? chip(clip(step.deptName, 11, inner * 0.5), C.deptText, C.deptChip, "d") : null}
          {step.typeName ? chip(step.typeName, C.text2, C.chip, "t") : null}
          {step.duration ? chip(step.duration, C.text2, C.chip, "u") : null}
          {step.statusName ? chip(step.statusName, step.statusColor || C.muted, darken(step.statusColor), "s") : null}
        </div>

        {(step.tools || []).length ? (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 8, marginBottom: -CHIP_GAP }}>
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

  /* Number markers sit above the continuous timeline path. Standard steps
     keep their status-coloured circle; guide decisions use the board's diamond. */
  const railPlain = (step) => {
    const digits = String(step.no ?? "").length;
    return (
      <div style={{
        display: "flex", alignItems: "flex-start", justifyContent: "flex-start",
        width: RAIL_W, height: DOT, flexShrink: 0, marginRight: 0,
        position: "relative", zIndex: 3,
      }}>
        <div style={{ position: "relative", width: DOT, height: DOT, flex: "none", display: "flex" }}>
          <div style={{
            position: "absolute", top: 0, left: 0, display: "flex",
            width: DOT, height: DOT, borderRadius: DOT / 2, boxSizing: "border-box",
            backgroundColor: step.done ? (step.statusColor || "#3FA37A") : C.card,
            border: `2px solid ${step.statusColor || C.muted}`,
          }} />
          {markerNumber(step, step.done ? "#fff" : (step.statusColor || C.muted),
            digits > 3 ? 7 : digits > 2 ? 8 : digits > 1 ? 10 : 11)}
        </div>
      </div>
    );
  };

  /* The number inside a marker.

     It gets a box the exact size of the marker and a line box to match, so the
     digits sit on the font's own centre rather than wherever a short line box
     happens to land, and a diamond's number lines up with a circle's. */
  const markerNumber = (step, color, size) => (
    <div style={{
      /* Satori sets a line's baseline a pixel higher than a browser does, and
         rounds a centred line to the half pixel below. The box is nudged by
         that much, measured against real renders the same way the card
         heights were, so the digits sit in the middle of the marker. */
      position: "absolute", top: 1, left: 0.5, width: DOT, height: DOT,
      display: "flex", alignItems: "center", justifyContent: "center",
      color, fontSize: size, fontWeight: 700, lineHeight: DOT / size,
      fontFamily: "inherit",
    }}>{step.no || ""}</div>
  );

  const guideRail = (step) => {
    const accent = step.decision ? GUIDE.decision : GUIDE.step;
    const digits = String(step.no ?? "").length;
    /* The diamond fills the same 30px the circles use, so the markers stay on
       one line down the page. The number keeps a readable size instead of
       shrinking with every digit. */
    const numberSize = digits > 2 ? 9.5 : 11;
    return (
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "flex-start",
        width: RAIL_W, height: DOT, flexShrink: 0, position: "relative", zIndex: 3,
      }}>
        <div style={{
          position: "relative", width: DOT, height: DOT, flex: "none",
          display: "flex", overflow: "visible",
        }}>
          {step.decision ? (
            /* The very path the live page draws, rather than a square turned
               45 degrees: a rotation leaves the shape a pixel off centre here,
               and the point of this is that the two look the same. */
            <svg width={DOT} height={DOT} viewBox="0 0 30 30"
              style={{ position: "absolute", top: 0, left: 0 }}>
              <path d="M15 2 28 15 15 28 2 15Z" fill={C.card} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
            </svg>
          ) : (
            <div style={{
              position: "absolute", top: 0, left: 0, display: "flex",
              width: DOT, height: DOT, borderRadius: DOT / 2,
              boxSizing: "border-box", backgroundColor: C.card,
              border: `2px solid ${accent}`,
            }} />
          )}
          {markerNumber(step, accent, step.decision ? numberSize : (digits > 3 ? 7 : digits > 2 ? 8 : digits > 1 ? 10 : 11))}
        </div>
      </div>
    );
  };
  const rail = (step) => (step.guide ? guideRail(step) : railPlain(step));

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
        marginLeft: RAIL_W, width, height: STRIP_H, marginBottom: ROW_GAP,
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

  /* The grey rail beside the cards, drawn from the marker down through the
     gap to the next one. It is positioned against the row it belongs to, so
     it starts and stops exactly where that row does. */
  const railLine = (top) => (guide ? null : (
    <div style={{
      position: "absolute", left: DOT / 2 - 1, top: top + DOT, bottom: 0,
      width: 2, backgroundColor: C.border,
    }} />
  ));

  /* The same rail passing a section heading, a closed strip or the space
     between two sections: one unbroken line from the first number to the
     last, the way the board reads. */
  const railThrough = (left = DOT / 2 - 1) => (guide ? null : (
    <div style={{ position: "absolute", left, top: 0, bottom: 0, width: 2, backgroundColor: C.border }} />
  ));

  /* The connector between a decision card and its answers: a stem from the
     card, a rail across, and a drop onto the top edge of each one. Card widths
     are settled here rather than by the text inside them, so these sit on the
     centres exactly, and the piece takes the whole gap in the flow, which puts
     its ends on the cards whatever height they turn out to be. */
  const branchConnector = (nextRow, width) => {
    const count = nextRow.row.length;
    /* Whole pixels, so every line in the picture carries the same weight. */
    const centre = (k) => Math.round(RAIL_W + k * (nextRow.cardWidth + ROW_GAP) + nextRow.cardWidth / 2);
    const mid = BRANCH_H / 2 - 1;
    const bar = (style, key) => <div key={key} style={{ position: "absolute", backgroundColor: GUIDE.decision, ...style }} />;
    return (
      <div style={{ display: "flex", position: "relative", width: width + RAIL_W, height: BRANCH_H, flexShrink: 0 }}>
        {/* the rail beside the cards carries on past the connector */}
        <div style={{ position: "absolute", left: DOT / 2 - 1, top: 0, height: BRANCH_H, width: 2, backgroundColor: C.border }} />
        {bar({ left: Math.round(RAIL_W + width / 2) - 1, top: 0, height: mid + 2, width: 2 }, "stem")}
        {bar({ left: centre(0) - 1, top: mid, width: centre(count - 1) - centre(0) + 2, height: 2 }, "rail")}
        {nextRow.row.map((_, k) => bar({ left: centre(k) - 1, top: mid, height: BRANCH_H - mid, width: 2 }, `drop${k}`))}
      </div>
    );
  };

  const laneBlock = (laneLayout, width, key, carries = {}) => {
    const lane = laneLayout.lane;
    /* Whether numbers come before and after this section, which is what says
       the rail should run on through its heading and past its last card. */
    const { above = false, below = false } = carries;
    return (
      <div key={key} style={{ display: "flex", flexDirection: "column", width: width + RAIL_W, flexShrink: 0 }}>
        {laneLayout.labelHeight ? (
          <div style={{ display: "flex", alignItems: "center", height: 30, paddingLeft: RAIL_W, position: "relative" }}>
            {above && (below || laneLayout.rows.length) ? railThrough() : null}
            {lane.color ? (
              <div style={{ display: "flex", width: 9, height: 9, borderRadius: 5, backgroundColor: lane.color, marginRight: 8 }} />
            ) : null}
            <div style={{ display: "flex", fontSize: 13, fontWeight: 700, color: lane.color || C.text }}>
              {clip(lane.label, 13, width - 30)}
            </div>
          </div>
        ) : null}
        {lane.folded ? (
          <div style={{ display: "flex", flexDirection: "column", position: "relative", flexShrink: 0 }}>
            {above && below ? railThrough() : null}
            {foldedStrip(lane.folded, width)}
          </div>
        ) : laneLayout.rows.map((rowLayout, ri) => {
          const row = rowLayout.row;
          const rows = laneLayout.rows;
          const nextRow = rows[ri + 1];
          /* The cards under a decision are its answers, so the gap below it
             belongs to the connector rather than to the row. */
          const branches = row.length === 1 && !!row[0]?.decision && nextRow?.row.length > 1;
          const trails = ri < rows.length - 1 || below;   // more numbers follow, so the rail carries on
          return (
            <div key={ri} style={{ display: "flex", flexDirection: "column", flexShrink: 0 }}>
              <div style={{
                display: "flex", alignItems: "flex-start", flexShrink: 0, position: "relative",
                /* The gap belongs to the row rather than the card, so the rail
                   line beside it can reach across the gap to the next card. */
                paddingBottom: branches ? 0 : rowLayout.gapAfter,
              }}>
                {trails && !guide ? railLine(0) : null}
                {row.map((step, k) => (
                  <div key={k} style={{ display: "flex", alignItems: "flex-start", flexShrink: 0, marginRight: k === row.length - 1 ? 0 : ROW_GAP }}>
                    {k === 0 && !guide ? rail(step) : null}
                    {stepCard(step, rowLayout.cardWidth, k)}
                  </div>
                ))}
              </div>
              {branches ? branchConnector(nextRow, width) : null}
            </div>
          );
        })}
        {/* The line out of this column's last card, carried down to the foot
            of the band where the connector picks it up. */}
        {laneLayout.tail > 0 ? (
          <div style={{ display: "flex", justifyContent: "center", width: width + RAIL_W, height: laneLayout.tail }}>
            <div style={{ display: "flex", width: 2, height: laneLayout.tail, backgroundColor: GUIDE.decision }} />
          </div>
        ) : null}
      </div>
    );
  };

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
        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 12, marginBottom: -CHIP_GAP, flexShrink: 0 }}>
          {(flow.skus || []).map((s, i) => chip(s.sku, C.text2, C.chip, `sku-${i}`))}
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", marginTop: 10, flexShrink: 0, position: "relative" }}>
        <div style={{ display: "flex", flexDirection: "column", flexShrink: 0, position: "relative" }}>
          {stageLayouts.map((stageLayout, si) => {
            const lanes = stageLayout.lanes;
            const fanned = stageLayout.fanned;
            const width = stageLayout.width;
            const numbersHere = numbersIn(si);
            const numbersAbove = stageLayouts.some((_, i) => i < si && numbersIn(i));
            const numbersBelow = stageLayouts.some((_, i) => i > si && numbersIn(i));
            /* Sections stacked one under another share a single rail, so the
               line runs on through the gap between them. Sections side by side
               each keep their own, and there is nothing sensible to join. */
            const joins = !fanned && !stageLayouts[si + 1]?.fanned
              && (numbersAbove || numbersHere) && numbersBelow;
            const lastStage = si === stageLayouts.length - 1;

            const row = (
              <div style={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
                {lanes.map((laneLayout, li) => (
                  <div key={li} style={{ display: "flex", flexShrink: 0, marginRight: li === lanes.length - 1 ? 0 : LANE_GAP }}>
                    {laneBlock(laneLayout, width, li, {
                      above: numbersAbove || lanes.some((l, i) => i < li && l.rows.length),
                      below: (!fanned && numbersBelow) || lanes.some((l, i) => i > li && l.rows.length && !fanned),
                    })}
                  </div>
                ))}
              </div>
            );

            if (!fanned) {
              return (
                <div key={si} style={{ display: "flex", flexDirection: "column", flexShrink: 0 }}>
                  {row}
                  {/* the space before the next section, with the rail running
                      through it when the numbers carry on below */}
                  {lastStage ? null : (
                    <div style={{ display: "flex", height: 18, flexShrink: 0, position: "relative" }}>
                      {joins ? railThrough() : null}
                    </div>
                  )}
                </div>
              );
            }

            /* In a guide the lanes are the routes out of the question above.
               The connector says so on its own, so there is no box and no line
               of words above the columns. */
            const routes = stageLayout.routes;
            const pad = stageLayout.pad;
            const centre = (k) => Math.round(pad + k * (width + RAIL_W + LANE_GAP) + (width + RAIL_W) / 2);
            /* The stem comes down the middle, unless the question sits in a
               column of the band above: then it comes down that column, so the
               routes read as coming out of that card. */
            const stemAt = (() => {
              const asked = String(stageLayout.stage?.routeFrom || "").trim();
              const previous = stageLayouts[si - 1];
              if (!asked || !previous?.fanned) return Math.round(contentW / 2);
              const k = previous.lanes.findIndex((l) => {
                const lastRow = l.rows[l.rows.length - 1];
                const lastStep = lastRow?.row[lastRow.row.length - 1];
                return String(lastStep?.title || "").trim() === asked;
              });
              if (k < 0) return Math.round(contentW / 2);
              return Math.round(previous.pad + k * (previous.width + RAIL_W + LANE_GAP) + (previous.width + RAIL_W) / 2);
            })();
            const barLeft = Math.min(centre(0), stemAt);
            const barRight = Math.max(centre(lanes.length - 1), stemAt);

            return (
              <div key={si} style={{ display: "flex", flexDirection: "column", marginBottom: lastStage ? 0 : 18, flexShrink: 0 }}>
                {routes ? (
                  <div style={{ display: "flex", position: "relative", width: contentW, height: BRANCH_H, flexShrink: 0 }}>
                    <div style={{ position: "absolute", backgroundColor: GUIDE.decision, left: stemAt - 1, top: 0, height: BRANCH_H / 2 + 1, width: 2 }} />
                    <div style={{ position: "absolute", backgroundColor: GUIDE.decision, left: barLeft - 1, top: BRANCH_H / 2 - 1, width: barRight - barLeft + 2, height: 2 }} />
                    {lanes.map((_, k) => (
                      <div key={k} style={{ position: "absolute", backgroundColor: GUIDE.decision, left: centre(k) - 1, top: BRANCH_H / 2 - 1, height: BRANCH_H / 2 + 1, width: 2 }} />
                    ))}
                  </div>
                ) : null}
                {/* Work running at the same time is boxed. Routes are not:
                    the connector above already says they belong together. */}
                <div style={{
                  display: "flex", flexDirection: "column", flexShrink: 0, borderRadius: 18,
                  ...(routes ? {} : { border: `1px dashed ${C.bandBorder}`, backgroundColor: C.band }),
                  padding: pad,
                }}>
                  {row}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  return { element, width: W, height: H };
}
