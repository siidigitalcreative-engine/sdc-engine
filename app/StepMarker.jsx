"use client";

import { Check } from "lucide-react";

/* The numbered marker beside a card: a circle for a step, a diamond for a
   decision. Shared by the board and by a playbook's public link so a number
   sits in exactly the same place on both, and drawn the same way the exported
   picture draws it.

   The number is not centred by a flex box. A line box one em tall lands on a
   half pixel inside a 30px marker and the browser then nudges the digits up,
   by a different amount for a diamond than for a circle, which is what made
   the numbers look off. Here the number gets a box the size of the marker and
   a line box to match, so the digits sit on the font's own centre. */

export const MARKER = 30;

/* Smaller type as the number grows, so three digits still fit inside. */
const typeSize = (num, diamond) => {
  const digits = String(num ?? "").length;
  if (diamond) return digits > 2 ? 9.5 : 11.5;
  return digits > 3 ? 8.5 : digits > 2 ? 9.5 : 12;
};

export default function StepMarker({ num, color, diamond = false, done = false, check = false, fill = "var(--card)" }) {
  return (
    <span className="shrink-0"
      style={{ width: MARKER, height: MARKER, position: "relative", display: "block" }}>
      {diamond ? (
        <svg aria-hidden="true" width={MARKER} height={MARKER} viewBox="0 0 30 30"
          style={{ position: "absolute", inset: 0, display: "block" }}>
          <path d="M15 2 28 15 15 28 2 15Z" fill={done ? color : fill} stroke={color} strokeWidth="2" strokeLinejoin="round" />
        </svg>
      ) : (
        <span style={{
          position: "absolute", inset: 0, display: "block", borderRadius: "50%",
          background: done ? color : fill, border: `2px solid ${color}`, boxSizing: "border-box",
        }} />
      )}

      {check ? (
        <span style={{
          position: "absolute", inset: 0, display: "flex",
          alignItems: "center", justifyContent: "center", color: "#fff",
        }}><Check size={14} /></span>
      ) : (
        <span className="font-semibold tabular-nums" style={{
          position: "absolute", left: 0, top: 0, width: MARKER, height: MARKER,
          lineHeight: `${MARKER}px`, textAlign: "center",
          color: done ? "#fff" : color, fontSize: typeSize(num, diamond),
        }}>{num}</span>
      )}
    </span>
  );
}
