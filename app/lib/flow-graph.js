import { bandRoute, rowsOf, stagesOf } from "./work-calendar";

/* A guide drawn as lines between cards.

   A guide is a flowchart: any card can point at any other card, and the shape
   on screen is worked out from those lines rather than typed in. This file is
   the one place that reading happens, so the board, the public link, the
   exported picture and the FigJam import all draw the same thing.

   Reading the lines in order:

   A chain of lines is a column of cards. Where a card splits, the answers
   become lanes that sit side by side, which is how a question with two ways
   out of it is drawn.

   A question inside one of those answers gets a band of its own, below, rather
   than more columns in the band above. That keeps the shape: A splits into A1
   and A2, then A2 splits into A2A and A2B, then A2B splits again, each split
   read in turn instead of a dozen columns fighting for the width. Every lane
   is named "<question> > <answer>", so a band can say which question it came
   out of and each column says which answer it is.

   A split whose answers go nowhere stays one row of cards, so a plain yes/no
   keeps the connector drawn under it rather than becoming two empty lanes.

   Where the routes meet again — a card several lines point at — the lanes
   close and the guide carries on in one column under the band. */

export const MAX_LANES = 6;      // answers to one question before it reads as a row

/* Walks the graph and says what to draw, in order: either a card, with whether
   it sits beside the one before it, or a heading that opens a lane or closes a
   band. The caller says how to read a node, since the FigJam import holds
   boards and the board holds cards of its own. */
export function arrange(nodes, links, {
  titleOf = (node) => String(node?.title || ""),
  decisionOf = () => false,
  siblingKey = (node, i) => i,
  readingKey = (node, i) => i,
  warnings = [],
} = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rank = new Map(nodes.map((n, i) => [n.id, siblingKey(n, i)]));
  const out = new Map();
  const into = new Map();                 // what points at a card, by id
  for (const { from, to } of links || []) {
    if (!byId.has(from) || !byId.has(to) || from === to) continue;
    if (!out.has(from)) out.set(from, []);
    if (!out.get(from).includes(to)) out.get(from).push(to);
    if (!into.has(to)) into.set(to, []);
    if (!into.get(to).includes(from)) into.get(to).push(from);
  }
  for (const list of out.values()) list.sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));

  const reading = nodes
    .map((n, i) => ({ n, k: readingKey(n, i) }))
    .sort((a, b) => a.k - b.k)
    .map(({ n }) => n);

  const seen = new Set();
  const drawn = [];                       // what the guide is made of, in order

  const nextOf = (node) => (out.get(node.id) || []).map((id) => byId.get(id)).filter(Boolean);
  const meets = (node) => (into.get(node.id) || []).length > 1;   // several lines point at it

  const card = (node, { beside = false, decision = false } = {}) => {
    drawn.push({ node, beside, decision: decision || decisionOf(node) });
  };
  let banded = false;                     // a band of lanes is open
  const heading = (label, alongside) => {
    drawn.push({ heading: label, alongside });
    banded = !!alongside;                 // a plain heading closes the band
  };

  /* Questions waiting for a band of their own, in the order they are reached.
     Draining this after each band is what puts a split inside a route below
     the band it belongs to rather than beside it. */
  const waiting = [];

  /* One column of cards, stopping where the routes meet again. Returns the
     card they meet at, so the caller can carry on from there. A question with
     answers that carry on ends the column and joins the queue. */
  const run = (from, { lane = false } = {}) => {
    let here = from;
    let join = null;
    while (here && !seen.has(here.id)) {
      if (lane && here !== from && meets(here)) { join = here; break; }
      seen.add(here.id);
      const next = nextOf(here).filter((c) => !seen.has(c.id));
      const branching = next.length > 1;
      card(here, { decision: branching });

      if (!branching) { here = next[0] || null; continue; }

      /* Answers that go nowhere, or too many to read side by side, are drawn
         as one row under the question with their chains following on. */
      const carries = next.some((c) => nextOf(c).some((onward) => !seen.has(onward.id)));
      const room = next.length <= MAX_LANES;
      if (carries && !room) {
        warnings.push(`"${titleOf(here) || "A question"}" has more answers than fit side by side, so they are drawn as a row.`);
      }
      if (!carries || !room) {
        next.forEach((answer, i) => { seen.add(answer.id); card(answer, { beside: i > 0 }); });
        let meeting = null;
        for (const answer of next) {
          for (const onward of nextOf(answer).filter((c) => !seen.has(c.id))) {
            const end = run(onward, { lane });
            if (end && !meeting) meeting = end;
          }
        }
        if (meeting && lane) { join = meeting; break; }
        here = meeting;
        continue;
      }

      waiting.push({ question: titleOf(here) || "the decision", answers: next });
      break;
    }
    return join;
  };

  /* One question drawn as a band: a lane per answer, and the card they all
     lead back to, if there is one, in a column under them. */
  const band = ({ question, answers }) => {
    let opened = 0;
    let meeting = null;
    answers.forEach((answer, i) => {
      if (seen.has(answer.id)) return;
      const name = titleOf(answer) || `Answer ${i + 1}`;
      heading(`${question} > ${name}`.slice(0, 80), opened > 0);
      opened += 1;
      const end = run(answer, { lane: true });
      if (end && !meeting) meeting = end;
    });
    if (!opened) return;
    /* The questions inside these routes are drawn first, each under the route
       it belongs to, and only then the card they all lead back to. */
    drain();
    if (meeting && !seen.has(meeting.id)) {
      heading(`After ${question}`, false);
      run(meeting);
      drain();
    }
  };

  const drain = () => { while (waiting.length) band(waiting.shift()); };

  /* Whatever comes next after a band of lanes starts a column of its own,
     rather than dropping into whichever lane happened to be last. */
  const start = (from) => {
    if (seen.has(from.id)) return;
    if (banded) heading("Also on this board", false);
    run(from);
    drain();
  };

  const roots = reading.filter((n) => !(into.get(n.id) || []).length);
  for (const root of roots) start(root);
  for (const node of reading) start(node);          // islands, and anything in a loop
  return drawn;
}

/* The items a guide is drawn from, worked out from its cards and its lines.
   Headings are made here rather than stored, so a card renamed or a line
   redrawn changes the shape at once with nothing left to tidy up. */
export function itemsFromGraph(items, links) {
  const steps = (items || []).filter((x) => x.kind === "step");
  const place = new Map(steps.map((s, i) => [s.id, i]));
  const drawn = arrange(steps, links, {
    titleOf: (s) => String(s.title || "").trim(),
    decisionOf: (s) => !!s.decision,
    siblingKey: (s) => place.get(s.id) ?? 0,
    readingKey: (s) => place.get(s.id) ?? 0,
  });
  const out = [];
  let made = 0;
  for (const entry of drawn) {
    if (entry.heading !== undefined) {
      made += 1;
      out.push({
        kind: "section", id: `route-${made}`, label: entry.heading,
        ...(entry.alongside ? { alongside: true } : {}),
      });
    } else {
      out.push({
        ...entry.node,
        ...(entry.beside ? { beside: true } : { beside: false }),
        decision: entry.decision || !!entry.node.decision,
      });
    }
  }
  return out;
}

/* The lines a guide already drawn as rows and columns stands for, so turning
   one into a flowchart keeps the shape it had. Read once, when the first line
   is drawn by hand. */
export function linksFromItems(items) {
  const stages = stagesOf({ items: items || [] });
  const links = [];
  const add = (from, to) => {
    if (!from || !to || from === to) return;
    if (!links.some((l) => l.from === from && l.to === to)) links.push({ from, to });
  };

  stages.forEach((stage, si) => {
    const previous = stages[si - 1];
    const asked = bandRoute(stage.lanes.map((lane) => lane.section?.label || ""));
    /* Which card this band comes out of: the question its lanes are named
       after, or failing that the last card drawn above it. */
    let head = null;
    if (previous) {
      if (asked) {
        for (const lane of previous.lanes) {
          const found = lane.steps.find((s) => String(s.item.title || "").trim() === asked);
          if (found) head = found.item.id;
        }
      }
      if (!head) {
        const last = previous.lanes[previous.lanes.length - 1];
        const rows = rowsOf(last.steps);
        const row = rows[rows.length - 1] || [];
        head = row[row.length - 1]?.item?.id || null;
      }
    }
    stage.lanes.forEach((lane) => {
      const rows = rowsOf(lane.steps);
      rows.forEach((row, ri) => {
        if (ri === 0) { row.forEach((c) => add(head, c.item.id)); return; }
        rows[ri - 1].forEach((a) => row.forEach((b) => add(a.item.id, b.item.id)));
      });
    });
  });
  return links;
}

/* Lines that still have both ends. Called whenever a card is deleted, so a
   card cannot be reached through a card that is no longer there. */
export const livingLinks = (links, items) => {
  const ids = new Set((items || []).filter((x) => x.kind === "step").map((x) => x.id));
  return (links || []).filter((l) => ids.has(l.from) && ids.has(l.to));
};
