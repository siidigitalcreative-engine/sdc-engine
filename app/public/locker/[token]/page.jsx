"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Download, Check, ChevronDown, ExternalLink } from "lucide-react";
import { CHANNELS, markOn } from "../../../lib/locker-channels";
import { fileKind, fileSize } from "../../../lib/locker-files";
import { downloadLockerFiles } from "../../../lib/locker-download";

const TINT = { image: { fg: "#3E8ED0", bg: "#E3EEF9" }, video: { fg: "#7C5CD8", bg: "#EBE4FA" } };

export default function PublicLockerPage() {
  const params = useParams();
  const token = params?.token;

  const [locker, setLocker] = useState(null);
  const [error, setError] = useState("");
  const [lightbox, setLightbox] = useState(null);
  const [selecting, setSelecting] = useState(false);   // pick several files to download together
  const [dlMenu, setDlMenu] = useState(false);
  const [picks, setPicks] = useState([]);
  const [dl, setDl] = useState(null);                  // { done, total } while a download is being prepared
  const [dlError, setDlError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/public/locker/${encodeURIComponent(token)}`, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That link is not available.");
      setLocker(body.locker);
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

  /* The board is shown exactly as it was arranged, scaled to fit whatever
     screen it is opened on, so a phone sees the same layout as the desk it
     was built on. */
  const bounds = useMemo(() => {
    const items = locker?.items || [];
    const drawnHeight = (i) => {
      const ratio = i.kind === "note" ? 0 : Number(i.ratio) || 0;
      return ratio ? Math.round(i.w / ratio) + 28 : i.h;
    };
    const width = items.reduce((w, i) => Math.max(w, i.x + i.w), 0) + 44;
    const height = items.reduce((h, i) => Math.max(h, i.y + drawnHeight(i)), 0) + 44;
    return { width: Math.max(480, width), height: Math.max(320, height) };
  }, [locker]);

  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => {
      const available = Math.min(window.innerWidth - 32, 1180);
      setScale(Math.min(1, available / bounds.width));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [bounds.width]);

  if (error) {
    return (
      <main style={shell}>
        <div style={{ ...card, padding: 36, textAlign: "center", maxWidth: 420 }}>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>{error}</h1>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 8 }}>
            The link may have been turned off, or the locker removed.
          </p>
        </div>
      </main>
    );
  }

  if (!locker) {
    return <main style={shell}><p style={{ fontSize: 13, color: "var(--muted)" }}>Loading…</p></main>;
  }

  // links point elsewhere, so they are not part of a download
  const media = locker.items.filter((i) => i.kind !== "note" && i.kind !== "link");
  // only ordinary web addresses are ever followed
  const openLink = (url) => {
    const target = String(url || "").trim();
    if (/^https?:\/\//i.test(target)) window.open(target, "_blank", "noopener,noreferrer");
  };
  const chosen = media.filter((i) => picks.includes(i.id));
  const allChosen = media.length > 0 && chosen.length === media.length;
  const togglePick = (id) => setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const download = async (items, mode = "zip") => {
    if (!items.length || dl) return;
    setDlError("");
    setDl({ done: 0, total: items.length });
    try {
      const { skipped } = await downloadLockerFiles(items, {
        zipName: locker.name,
        mode,
        onProgress: (done, total) => setDl({ done, total }),
      });
      if (skipped.length) setDlError(`${skipped.length} file${skipped.length === 1 ? "" : "s"} could not be added: ${skipped.join(", ")}`);
    } catch (e) {
      setDlError(e.message || "The download did not work.");
    } finally {
      setDl(null);
    }
  };

  return (
    <main style={{ ...shell, alignItems: "flex-start", paddingTop: 28 }}>
      <div style={{ width: "100%", maxWidth: 1180 }}>
        <header style={{ marginBottom: 14, display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 240, flex: "1 1 240px" }}>
          {locker.brand ? (
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--muted)" }}>
              {locker.brand}
            </div>
          ) : null}
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "3px 0 0", overflowWrap: "anywhere", lineHeight: 1.25 }}>{locker.name}</h1>
          <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "4px 0 0" }}>
            {media.length} file{media.length === 1 ? "" : "s"}
          </p>

          {/* whose board this is */}
          {locker.owner?.name ? (
            <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 7 }}>
              <span style={{
                width: 22, height: 22, borderRadius: 999, display: "inline-flex",
                alignItems: "center", justifyContent: "center", fontSize: 9.5, fontWeight: 700,
                background: locker.owner.c || "#7C6FF0", color: "#fff",
              }}>{locker.owner.i || "?"}</span>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>{locker.owner.name}</span>
            </div>
          ) : null}

          {/* where this ad is already live */}
          {CHANNELS.some((c) => locker.channels?.[c.id]) && (
            <div style={{ display: "flex", gap: 6, marginTop: 7, flexWrap: "wrap" }}>
              {CHANNELS.filter((c) => locker.channels?.[c.id]).map((c) => (
                <span key={c.id} style={{
                  display: "inline-flex", alignItems: "center", gap: 4, borderRadius: 999,
                  padding: "3px 10px 3px 7px", fontSize: 11, fontWeight: 700,
                  background: c.soft, color: c.color,
                }}>
                  <Check size={11} /> {markOn(c)}
                </span>
              ))}
            </div>
          )}
          </div>

          {media.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: "0 0 auto" }}>
              {selecting ? (
                <>
                  <button type="button" onClick={() => setPicks(allChosen ? [] : media.map((i) => i.id))} style={pill}>
                    {allChosen ? "Clear" : "Select all"}
                  </button>
                  <button type="button" disabled={!chosen.length || !!dl} onClick={() => download(chosen, "zip")}
                    style={{ ...pillAccent, opacity: !chosen.length || dl ? 0.55 : 1 }}>
                    <Download size={14} />
                    {dl ? `Preparing ${dl.done} of ${dl.total}…` : `ZIP (${chosen.length})`}
                  </button>
                  <button type="button" disabled={!chosen.length || !!dl} onClick={() => download(chosen, "files")}
                    style={{ ...pill, opacity: !chosen.length || dl ? 0.55 : 1 }}>
                    Separate files
                  </button>
                  <button type="button" onClick={() => { setSelecting(false); setPicks([]); }} style={pill}>Done</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => setSelecting(true)} style={pill}>Select files</button>

                  {/* the choice: one archive, or each file on its own */}
                  <span style={{ position: "relative", display: "inline-flex" }}>
                    <button type="button" disabled={!!dl} onClick={() => setDlMenu((v) => !v)}
                      style={{ ...pillAccent, opacity: dl ? 0.55 : 1 }}>
                      <Download size={14} />
                      {dl ? `Preparing ${dl.done} of ${dl.total}…` : `Download all (${media.length})`}
                      <ChevronDown size={12} />
                    </button>

                    {dlMenu && (
                      <span style={{
                        position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 30, minWidth: 210,
                        background: "var(--card)", border: "1px solid var(--border)", borderRadius: 12,
                        overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,.35)",
                      }}>
                        {[
                          { mode: "zip", title: "As a ZIP", note: "One archive with every file" },
                          { mode: "files", title: "Separate files", note: "One download per file" },
                        ].map((choice) => (
                          <button key={choice.mode} type="button"
                            onClick={() => { setDlMenu(false); download(media, choice.mode); }}
                            style={{
                              display: "block", width: "100%", textAlign: "left", padding: "8px 12px",
                              background: "none", border: "none", cursor: "pointer", fontFamily: "inherit",
                              color: "var(--text)",
                            }}>
                            <span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{choice.title}</span>
                            <span style={{ display: "block", fontSize: 11, color: "var(--muted)" }}>{choice.note}</span>
                          </button>
                        ))}
                      </span>
                    )}
                  </span>
                </>
              )}
            </div>
          )}
        </header>
        {dlError && <p style={{ fontSize: 12.5, color: "#E5536E", margin: "-6px 0 12px" }}>{dlError}</p>}

        <div style={{
          border: "1px solid var(--border)", borderRadius: 18, background: "var(--card)", overflow: "hidden",
          backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}>
          <div style={{ width: bounds.width * scale, height: bounds.height * scale, position: "relative" }}>
            <div style={{
              position: "absolute", top: 0, left: 0, width: bounds.width, height: bounds.height,
              transform: `scale(${scale})`, transformOrigin: "top left",
            }}>
              {locker.items.map((item) => {
                const isNote = item.kind === "note";
                const tint = TINT[item.kind] || TINT.image;
                // drawn at the file's own proportions, so it fills its frame
                const isFile = item.kind === "file";
                const isLink = item.kind === "link";
                const ratio = isNote || isFile || isLink ? 0 : Number(item.ratio) || 0;
                const height = ratio ? Math.round(item.w / ratio) + 28 : item.h;
                const picked = picks.includes(item.id);
                return (
                  <div key={item.id}
                    onClick={() => {
                      if (isNote) return;
                      // a link goes to where it points (Google Drive, say), never to a download
                      if (isLink) { if (!selecting) openLink(item.url); return; }
                      if (selecting) togglePick(item.id); else setLightbox(item);
                    }}
                    style={{
                      position: "absolute", left: item.x, top: item.y, width: item.w, height,
                      borderRadius: 12, overflow: "hidden",
                      cursor: isNote ? "default" : isLink ? (selecting ? "default" : "pointer") : selecting ? "pointer" : "zoom-in",
                      background: isNote ? "#FBE9C6" : "var(--card)",
                      border: `1px solid ${picked ? "#F0784B" : isNote ? "#E8D3A6" : "var(--border)"}`,
                      boxShadow: picked ? "0 0 0 2px #F0784B" : "0 1px 3px rgba(0,0,0,.18)",
                    }}>
                    {isLink ? (
                      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
                        <div style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
                          {item.preview ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.preview} alt={item.name || "Link"}
                              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                          ) : (
                            <div style={{
                              display: "flex", alignItems: "center", justifyContent: "center", height: "100%",
                              background: "var(--col)", color: "var(--muted)", fontSize: 12, padding: "0 12px",
                              overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis",
                            }}>{item.url}</div>
                          )}
                        </div>
                        <div style={{
                          flex: "none", padding: "10px 12px 11px", fontSize: 12.5, fontWeight: 600, color: "var(--text)",
                          borderTop: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8,
                        }}>
                          <ExternalLink size={12} style={{ flex: "none", color: "var(--muted)" }} />
                          <span style={{ minWidth: 0, lineHeight: "18px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {item.name}
                          </span>
                        </div>
                      </div>
                    ) : isFile ? (
                      /* nothing to preview, so the card says what it is */
                      <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: "10px 11px" }}>
                        <span style={{
                          alignSelf: "flex-start", borderRadius: 999, padding: "2px 7px", fontSize: 9.5,
                          fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase",
                          background: "var(--dim)", color: "var(--text-2)",
                        }}>{fileKind(item.name)}</span>
                        <span style={{
                          marginTop: 8, fontSize: 12.5, fontWeight: 600, color: "var(--text)",
                          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                        }}>{item.name}</span>
                        <span style={{ marginTop: "auto", fontSize: 11, color: "var(--muted)" }}>{fileSize(item.size)}</span>
                      </div>
                    ) : isNote ? (
                      <div style={{ padding: "10px 11px", fontSize: 12.5, lineHeight: 1.5, color: "#4A3A16", whiteSpace: "pre-wrap" }}>
                        {item.text}
                      </div>
                    ) : (
                      <>
                        <span style={{
                          position: "absolute", top: 6, left: 6, zIndex: 2, borderRadius: 999, padding: "2px 7px",
                          fontSize: 9.5, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase",
                          background: tint.bg, color: tint.fg,
                        }}>{item.kind}</span>

                        {selecting && (
                          <span style={{
                            position: "absolute", top: 6, right: 6, zIndex: 3, height: 22, width: 22, borderRadius: 999,
                            display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none",
                            background: picked ? "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)" : "rgba(0,0,0,.45)",
                            border: picked ? "none" : "2px solid rgba(255,255,255,.85)", color: "#fff",
                          }}>{picked ? <Check size={13} strokeWidth={3} /> : null}</span>
                        )}

                        {item.kind === "video" ? (
                          <video src={item.url} muted playsInline
                            style={{ width: "100%", height: height - 28, objectFit: "cover", background: "#000", display: "block" }} />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.url} alt={item.name || locker.name}
                            style={{ width: "100%", height: height - 28, objectFit: "cover", display: "block" }} />
                        )}
                        <div style={{
                          padding: "6px 9px", fontSize: 11.5, color: "var(--text-2)", borderTop: "1px solid var(--border)",
                          display: "flex", alignItems: "center", gap: 6,
                        }}>
                          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {item.name}
                          </span>
                          {/* a visitor can take the file, not just look at it */}
                          <a href={item.url} download={item.name || "file"} title="Download"
                            onClick={(e) => e.stopPropagation()}
                            style={{ marginLeft: "auto", color: "var(--muted)", display: "flex" }}>
                            <Download size={12} />
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <p style={{ fontSize: 11, color: "var(--faint)", textAlign: "center", margin: "16px 0 28px" }}>
          Shared from SDC Engine. Anyone with this link can view it.
        </p>
      </div>

      {/* a file at full size */}
      {lightbox && (
        <div role="presentation" onClick={() => setLightbox(null)}
          style={{
            position: "fixed", inset: 0, zIndex: 100, background: "rgba(10,8,12,.86)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 20, cursor: "zoom-out",
          }}>
          <div onClick={(e) => e.stopPropagation()} style={{ textAlign: "center", maxWidth: "100%" }}>
            {lightbox.kind === "video" ? (
              <video src={lightbox.url} controls autoPlay playsInline
                style={{ maxWidth: "100%", maxHeight: "84vh", borderRadius: 12 }} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={lightbox.url} alt={lightbox.name || ""}
                style={{ maxWidth: "100%", maxHeight: "84vh", borderRadius: 12, objectFit: "contain" }} />
            )}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, marginTop: 12 }}>
              <span style={{ fontSize: 12, color: "var(--text-2)" }}>{lightbox.name}</span>
              <a href={lightbox.url} download={lightbox.name || "file"}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none",
                  background: "var(--card)", border: "1px solid var(--border)", color: "var(--text-2)",
                  borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 600,
                }}>
                <Download size={13} /> Download
              </a>
              <button onClick={() => setLightbox(null)}
                style={{
                  background: "var(--card)", border: "1px solid var(--border)", color: "var(--text-2)",
                  borderRadius: 999, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit",
                }}>Close</button>
            </div>
          </div>
        </div>
      )}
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

const card = {
  background: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: 18,
};

const pill = {
  background: "var(--card)", border: "1px solid var(--border)", color: "var(--text-2)",
  borderRadius: 999, padding: "7px 13px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
  display: "inline-flex", alignItems: "center", gap: 6,
};

const pillAccent = {
  ...pill, border: "none", background: "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)", color: "var(--on-accent, #fff)",
};
