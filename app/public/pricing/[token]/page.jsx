"use client";

import { useCallback, useEffect, useState } from "react";
import TableGrid from "../../../TableGrid";
import { useParams } from "next/navigation";

const cell = { borderBottom: "1px solid var(--border)", borderRight: "1px solid var(--border)", padding: "9px 14px", fontSize: 13.5 };
const head = {
  ...cell, background: "var(--card)", fontSize: 10, letterSpacing: ".07em", textTransform: "uppercase",
  fontWeight: 700, color: "var(--muted)", textAlign: "left", whiteSpace: "nowrap",
};

export default function PublicPricingPage() {
  const params = useParams();
  const token = params?.token;

  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/public/pricing/${encodeURIComponent(token)}`, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That link is not available.");
      setSheet(body.sheet);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [token]);

  /* Re-read when the tab comes back into view, and every 30 seconds while it
     is visible. Without this a link left open kept showing whatever it had
     when it was first opened, long after the page behind it changed. */
  useEffect(() => {
    if (!token) return undefined;
    load();

    const again = () => { if (document.visibilityState === "visible") load(); };
    const timer = setInterval(again, 5000);          // close enough to live
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", again);      // also when restored from the back/forward cache
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [token, load]);

  if (error) {
    return (
      <main style={shell}>
        <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 18, padding: 36, textAlign: "center", maxWidth: 420 }}>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{error}</h1>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 8 }}>
            The link may have been turned off, or the table removed.
          </p>
        </div>
      </main>
    );
  }

  if (!sheet) {
    return <main style={shell}><p style={{ fontSize: 13, color: "var(--muted)" }}>Loading…</p></main>;
  }

  const updated = sheet.updatedAt
    ? new Date(sheet.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : "";

  return (
    <main style={{ ...shell, alignItems: "flex-start", paddingTop: 30 }}>
      <div style={{ width: "100%", maxWidth: 1400 }}>
        <header style={{ marginBottom: 14 }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{sheet.name}</h1>
          {sheet.note ? (
            <p style={{ fontSize: 13.5, color: "var(--text-2)", margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{sheet.note}</p>
          ) : null}
          {updated ? (
            <p style={{ fontSize: 12, color: "var(--faint)", margin: "6px 0 0" }}>Updated {updated}</p>
          ) : null}
        </header>

        <TableGrid data={sheet} />

        <p style={{ fontSize: 11, color: "var(--faint)", textAlign: "center", margin: "16px 0 28px" }}>
          Shared from SDC Engine. 
        </p>
      </div>
    </main>
  );
}

const shell = {
  minHeight: "100dvh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  background: "var(--page)",
  color: "var(--text)",
};
