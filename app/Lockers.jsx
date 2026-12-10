"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { upload as uploadToBlob } from "@vercel/blob/client";
import {
  Plus, Trash2, X, Globe2, Copy, ExternalLink, Image as ImageIcon, Film, StickyNote, Lock,
  Maximize2, Download, Check, CheckSquare, Send, ChevronDown, FileText, Link as LinkIcon, Eye, EyeOff,
} from "lucide-react";
import { useAuth } from "./auth";
import { CHANNELS, markOn, markHint } from "./lib/locker-channels";
import { describeLink, defaultLinkName, linkLabel } from "./lib/locker-links";
import { fileKind, fileSize } from "./lib/locker-files";
import { useLarkSend } from "./LarkSend";
import { downloadLockerFiles } from "./lib/locker-download";

const ACCENT = "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)";
const ON_ACCENT = "var(--on-accent)";
const TINT = { image: { fg: "#3E8ED0", bg: "#E3EEF9" }, video: { fg: "#7C5CD8", bg: "#EBE4FA" } };

// Matches the ceiling set in /api/upload-token.
const MAX_UPLOAD = 500 * 1024 * 1024;

const GRID = 11;                          // cards settle on a light grid
const snap = (n) => Math.round(n / GRID) * GRID;

/* A still taken from a video, for the exported picture. Wide enough to stay
   sharp on a card drawn at twice its size, small enough that a board full of
   videos still posts in one request. */
const POSTER_W = 520;
const POSTER_WAIT = 7000;

/* Where to look for a frame worth showing. Ads very often open on black or on
   a fade-in, so the first choice is a moment in, with two later points to fall
   back on when what is there is blank. */
const posterTimes = (duration) => {
  const d = Number(duration);
  if (!Number.isFinite(d) || d <= 0) return [0];
  const last = Math.max(0, d - 0.05);
  return [...new Set([Math.min(1, d * 0.1), d * 0.25, d * 0.5].map((t) => Math.min(t, last)))];
};

/* Whether a frame is black, white or one flat colour, which is what a fade-in
   or a leader card looks like. Judged from a scatter of pixels rather than all
   of them, so it costs nothing. */
const looksBlank = (canvas) => {
  try {
    const { width: w, height: h } = canvas;
    const { data } = canvas.getContext("2d").getImageData(0, 0, w, h);
    const step = Math.max(4, Math.floor((w * h) / 2000)) * 4;   // stays on pixel boundaries
    let n = 0, sum = 0, sumSq = 0;
    for (let i = 0; i + 2 < data.length; i += step) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += luma;
      sumSq += luma * luma;
      n += 1;
    }
    if (!n) return true;
    const mean = sum / n;
    const spread = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    return mean < 10 || spread < 3;
  } catch {
    return false;   // cannot tell, so take the frame as it is
  }
};

/* Videos are served from this same site, through /api/attachments, so the
   canvas is not tainted and the frame can be read back out. A video that will
   not load, will not seek, or takes too long gives nothing back, and that card
   simply keeps the plain label it has now. */
const posterFrom = (url) => new Promise((resolve) => {
  if (typeof document === "undefined" || !url) { resolve(""); return; }

  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  let settled = false;
  let timer = null;
  let times = [0];
  let at = 0;
  let fallback = "";        // the first frame read, used if every one is blank

  const finish = (value) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    video.onloadeddata = video.onseeked = video.onerror = null;
    try { video.removeAttribute("src"); video.load(); } catch { /* already gone */ }
    resolve(value || fallback);
  };

  timer = setTimeout(() => finish(""), POSTER_WAIT);

  const grab = () => {
    try {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return "";
      const w = Math.min(POSTER_W, vw);
      const h = Math.max(1, Math.round(w * (vh / vw)));
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(video, 0, 0, w, h);
      return canvas.toDataURL("image/jpeg", 0.72);
    } catch {
      return "";          // a tainted canvas, or nothing decoded yet
    }
  };

  // Takes the frame at the current point, and moves on if there is nothing in it.
  const consider = () => {
    if (settled) return;
    const frame = grab();
    if (!frame) { finish(""); return; }
    if (!looksBlank(canvas)) { finish(frame); return; }
    if (!fallback) fallback = frame;
    at += 1;
    if (at >= times.length) { finish(fallback); return; }
    video.onseeked = consider;
    try { video.currentTime = times[at]; } catch { finish(fallback); }
  };

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.onerror = () => finish("");
  video.onloadeddata = () => {
    times = posterTimes(video.duration);
    at = 0;
    if (!times[0]) { consider(); return; }
    video.onseeked = consider;
    try { video.currentTime = times[0]; } catch { consider(); }
  };
  video.src = url;
});

export default function Lockers({ deptView }) {
  const { department, currentMember, members } = useAuth();
  const { openLarkSend, larkPicker } = useLarkSend();
  const [lockers, setLockers] = useState([]);
  const [currentId, setCurrentId] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [picker, setPicker] = useState(false);
  const [linkDraft, setLinkDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [progress, setProgress] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [selecting, setSelecting] = useState(false);   // pick several files to download together
  const [picks, setPicks] = useState([]);
  const [dlMenu, setDlMenu] = useState(false);
  // true while a card is actually held, which is when the board stops scrolling
  const [holding, setHolding] = useState(false);
  const [dl, setDl] = useState(null);                  // { done, total } while a download is being prepared

  const dragRef = useRef(null);
  const writeSeq = useRef(0);
  const fileRef = useRef(null);
  // in state, not a ref: the file input's accepted types have to re-render
  const [pendingKind, setPendingKind] = useState("image");

  const scope = deptView || department?.id || "";
  const url = useCallback(
    () => `/api/lockers${scope && scope !== "all" ? `?department=${encodeURIComponent(scope)}` : ""}`,
    [scope]
  );

  const load = useCallback(async () => {
    if (!scope) return;
    try {
      const res = await fetch(url(), { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Unable to load the lockers.");
      setLockers(body.lockers || []);
      setCurrentId((id) => (body.lockers?.some((l) => l.id === id) ? id : body.lockers?.[0]?.id || ""));
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }, [url, scope]);

  useEffect(() => { load(); }, [load]);

  /* Writes answer with the whole list. Only the newest may apply its
     response, so a slower earlier save cannot undo a later change. */
  const send = async (method, payload) => {
    const seq = (writeSeq.current += 1);
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url(), {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "That did not save.");
      if (seq === writeSeq.current && Array.isArray(body.lockers)) setLockers(body.lockers);
      return body;
    } catch (e) {
      if (seq === writeSeq.current) { setError(e.message); await load(); }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const locker = lockers.find((l) => l.id === currentId) || null;

  /* The canvas always runs well past the last card, so there is somewhere to
     drag things to. It grows as the board does rather than being a fixed size
     the work can reach the edge of. */
  const canvas = (() => {
    const items = locker?.items || [];
    const right = items.reduce((edge, i) => Math.max(edge, i.x + i.w), 0);
    const bottom = items.reduce((edge, i) => {
      const ratio = i.kind === "note" ? 0 : Number(i.ratio) || 0;
      const h = ratio ? Math.round(i.w / ratio) + 28 : i.h;
      return Math.max(edge, i.y + h);
    }, 0);
    return { width: Math.max(1600, right + 640), height: Math.max(1100, bottom + 520) };
  })();
  /* Every change builds on the newest items, held in a ref, and is shown at
     once. Reading them from the render meant a change made before the last
     had answered was built on stale items, putting the earlier one back. */
  const itemsRef = useRef([]);
  useEffect(() => { itemsRef.current = locker?.items || []; }, [locker]);

  const saveItems = (items) => {
    if (!locker) return;
    itemsRef.current = items;
    setLockers((list) => list.map((l) => (l.id === locker.id ? { ...l, items } : l)));
    send("PATCH", { id: locker.id, patch: { items } });
  };

  /* ---- downloading: everything, or just the files that were ticked ---- */

  // what can actually be downloaded: links point elsewhere, notes are text
  const media = locker ? locker.items.filter((i) => i.kind !== "note" && i.kind !== "link") : [];
  const chosen = media.filter((i) => picks.includes(i.id));
  const allChosen = media.length > 0 && chosen.length === media.length;
  const togglePick = (id) => setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const download = async (items, mode = "zip") => {
    if (!items.length || dl) return;
    setError("");
    setDl({ done: 0, total: items.length });
    try {
      const { skipped } = await downloadLockerFiles(items, {
        zipName: locker.name,
        mode,
        onProgress: (done, total) => setDl({ done, total }),
      });
      if (skipped.length) setError(`${skipped.length} file${skipped.length === 1 ? "" : "s"} could not be added: ${skipped.join(", ")}`);
    } catch (e) {
      setError(e.message || "The download did not work.");
    } finally {
      setDl(null);
    }
  };

  /* ---- adding things ---- */

  const freeSpot = (items) => {
    const bottom = items.reduce((low, i) => Math.max(low, i.y + i.h), 0);
    return { x: 44, y: bottom ? bottom + 22 : 44 };
  };

  const chooseFile = (kind) => {
    setPendingKind(kind);
    setPicker(false);
    // let the input re-render with the right accept before opening it
    setTimeout(() => fileRef.current?.click(), 0);
  };

  /* Files go straight to Blob storage, so a large video never passes through
     the server's request body. The store is private, like task attachments,
     and files are read back through /api/attachments, which also answers
     Range requests so video actually plays.

     Several files at once are uploaded one after another and saved in a
     single write at the end, so the board is not rewritten per file. */
  const onFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length || !locker) return;

    setUploading(true);
    setError("");
    const added = [];
    const failed = [];

    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        setProgress({ done: index, total: files.length, name: file.name });

        if (file.size > MAX_UPLOAD) {
          failed.push(`${file.name} (${(file.size / 1024 / 1024).toFixed(0)} MB, over the ${MAX_UPLOAD / 1024 / 1024} MB limit)`);
          continue;
        }

        try {
          /* What the file actually is decides the card, not which button was
             pressed: a JPEG picked through "Any file" still shows as a picture. */
          const kind = file.type.startsWith("video") ? "video"
            : file.type.startsWith("image") ? "image"
              : "file";
          const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-60);
          const uploaded = await uploadToBlob(
            `sdc/lockers/${locker.id}-${Date.now().toString(36)}-${index}-${safe}`, file, {
              access: "private",
              handleUploadUrl: "/api/upload-token",
              multipart: true,
              contentType: file.type || undefined,
            });

          const origin = typeof window !== "undefined" ? window.location.origin : "";
          const ratio = kind === "file" ? 0 : await ratioOf(file, kind);
          const width = 230;

          // new cards flow left to right, wrapping every five, under what exists
          const slot = added.length;
          const base = freeSpot(itemsRef.current);
          added.push({
            id: `it-${Date.now().toString(36)}-${slot}`,
            kind,
            url: `${origin}/api/attachments/${uploaded.pathname}`,
            name: file.name,
            ratio,
            size: file.size,
            x: base.x + (slot % 5) * (width + 22),
            y: base.y + Math.floor(slot / 5) * 300,
            w: width,
            // a file card is a fixed block: there is nothing to keep in proportion
            h: kind === "file" ? 118 : Math.round(Math.min(520, Math.max(90, width / (ratio || 1)))) + 28,
          });
        } catch (e) {
          failed.push(`${file.name} (${e.message || "did not upload"})`);
        }
      }

      if (added.length) await saveItems([...itemsRef.current, ...added]);
      if (failed.length) setError(`${failed.length} file${failed.length === 1 ? "" : "s"} skipped: ${failed.join(", ")}`);
    } finally {
      setUploading(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /* The shape of the file itself, so a card starts at the right proportions
     instead of being squared off. Falls back to a sensible default if the
     browser cannot read it. */
  const ratioOf = (file, kind) => new Promise((resolve) => {
    const src = URL.createObjectURL(file);
    const done = (ratio) => { URL.revokeObjectURL(src); resolve(ratio || 1); };

    if (kind === "video") {
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.onloadedmetadata = () => done(probe.videoWidth / probe.videoHeight);
      probe.onerror = () => done(16 / 9);
      probe.src = src;
      return;
    }
    const probe = new Image();
    probe.onload = () => done(probe.naturalWidth / probe.naturalHeight);
    probe.onerror = () => done(1);
    probe.src = src;
  });

  const openLinkDialog = () => { setPicker(false); setLinkDraft({ url: "", name: "", showPreview: true }); };

  const addLink = () => {
    if (!locker || !linkDraft) return;
    const described = describeLink(linkDraft.url);
    if (!described) { setError("Paste a link first."); return; }

    const at = freeSpot(itemsRef.current);
    const preview = linkDraft.showPreview === false ? "" : described.preview;

    saveItems([...itemsRef.current, {
      id: `ln-${Date.now().toString(36)}`,
      kind: "link",
      url: described.url,
      name: linkDraft.name.trim() || defaultLinkName(described),
      preview,
      // a card with a picture keeps room for it; one without is a short block
      x: at.x, y: at.y, w: 230, h: preview ? 230 : 118,
    }]);
    setLinkDraft(null);
  };

  const addNote = () => {
    if (!locker) return;
    const at = freeSpot(itemsRef.current);
    saveItems([...itemsRef.current, {
      id: `nt-${Date.now().toString(36)}`, kind: "note", name: "Note",
      text: "Hook:\nCTA:", x: at.x, y: at.y, w: 253, h: 150,
    }]);
  };

  const removeItem = (id) => locker && saveItems(itemsRef.current.filter((i) => i.id !== id));
  const patchItem = (id, fields) =>
    locker && saveItems(itemsRef.current.map((i) => (i.id === id ? { ...i, ...fields } : i)));

  /* ---- dragging and resizing: pointer events, so touch behaves the same ---- */

  /* A finger on a card is usually someone scrolling the board, so a touch
     only picks a card up after a short hold. A mouse still drags at once,
     and the resize grip does too, since nobody scrolls by its corner. */
  const HOLD_MS = 320;
  const SLOP = 10;
  const holdRef = useRef(null);

  const cancelHold = () => {
    if (holdRef.current?.timer) clearTimeout(holdRef.current.timer);
    holdRef.current = null;
  };

  const startDrag = (point, item, mode) => {
    setSelected(item.id);
    setHolding(true);
    dragRef.current = {
      id: item.id, mode,
      startX: point.clientX, startY: point.clientY,
      ox: item.x, oy: item.y, ow: item.w, oh: item.h,
      ratio: item.kind === "note" ? 0 : Number(item.ratio) || 0,
      live: null,
    };
  };

  const begin = (event, item, mode) => {
    event.stopPropagation();

    // the corner, and anything with a mouse or pen, drags straight away
    if (mode === "size" || event.pointerType !== "touch") {
      event.preventDefault();
      startDrag(event, item, mode);
      return;
    }

    const point = { clientX: event.clientX, clientY: event.clientY };
    holdRef.current = {
      item, mode, startX: point.clientX, startY: point.clientY,
      timer: setTimeout(() => {
        holdRef.current = null;
        startDrag(point, item, mode);
        // a short buzz, where the device offers one, to say it is held
        if (navigator.vibrate) navigator.vibrate(12);
      }, HOLD_MS),
    };
  };

  useEffect(() => {
    const move = (event) => {
      // moving before the hold completes means it was a scroll, not a pick-up
      const hold = holdRef.current;
      if (hold) {
        const far = Math.abs(event.clientX - hold.startX) > SLOP
          || Math.abs(event.clientY - hold.startY) > SLOP;
        if (far) cancelHold();
      }

      const drag = dragRef.current;
      if (!drag || !locker) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;

      if (drag.mode === "move") {
        drag.live = { x: Math.max(0, snap(drag.ox + dx)), y: Math.max(0, snap(drag.oy + dy)) };
      } else {
        const width = Math.max(120, snap(drag.ow + dx));
        /* A file with known proportions resizes along them, so the picture is
           never cropped or squashed however the card is dragged. The 28px is
           the name row under it. */
        drag.live = drag.ratio
          ? { w: width, h: Math.round(width / drag.ratio) + 28 }
          : { w: width, h: Math.max(90, snap(drag.oh + dy)) };
      }

      // move it on screen now; the save happens once, on release
      setLockers((list) => list.map((l) => (l.id !== locker.id ? l : {
        ...l, items: l.items.map((i) => (i.id === drag.id ? { ...i, ...drag.live } : i)),
      })));
    };

    const end = () => {
      cancelHold();
      setHolding(false);
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag?.live && locker) {
        saveItems(itemsRef.current.map((i) => (i.id === drag.id ? { ...i, ...drag.live } : i)));
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- sharing ---- */

  const copyLink = async () => {
    if (!locker?.share?.enabled) { setError("Turn sharing on first."); return; }
    const link = `${window.location.origin}/public/locker/${locker.share.token}`;
    try {
      await navigator.clipboard.writeText(link);
      setNote("Link copied.");
      setTimeout(() => setNote(""), 1600);
    } catch {
      setError(link);           // clipboard blocked: show it to copy by hand
    }
  };

  /* What the renderer draws: the whole board, cards where they sit. Items
     keep their stored positions, so the PNG matches what is on screen.

     A picture cannot hold a moving video, and the renderer has no way to
     decode one, which is why every video came out as a grey VIDEO box. So a
     still is taken from each video here, in the browser that already has it,
     and sent as the card's picture. */
  /* Who a locker belongs to, and who a send is from. The owner is kept on the
     locker; a send is from whoever is signed in, falling back to the owner
     when the app does not know who that is. */
  const personCard = (member) => (member ? {
    id: member.id, name: member.name, i: member.i, c: member.c, role: member.role || "",
  } : null);
  const team = (members || []).map(personCard).filter(Boolean);
  const owner = (members || []).find((m) => m.id === locker?.owner) || null;
  /* The locker's own owner is the name on it: the picture and the message say
     what the board says, whoever happens to be signed in while sending it. A
     locker with no owner falls back to whoever is signed in, and a send can
     still be put in anybody's name on the way out. */
  const sender = personCard(owner) || personCard(currentMember);
  /* An owner from another department is not on this list, so it is added
     rather than letting the picker read as "no owner". */
  const owners = locker?.owner && !team.some((p) => p.id === locker.owner)
    ? [...team, { id: locker.owner, name: "Someone in another department" }]
    : team;

  const exportPayload = async ({ sentBy = sender } = {}) => {
    const items = locker?.items || [];

    const posters = new Map();
    await Promise.all(items
      .filter((i) => i.kind === "video" && i.url)
      .map(async (i) => {
        const poster = await posterFrom(i.url);
        if (poster) posters.set(i.id, poster);
      }));

    return {
      locker: {
        name: locker?.name || "Locker",
        brand: locker?.brand || "",
        channels: CHANNELS.filter((c) => locker?.channels?.[c.id]),
        items: items.map((i) => {
          const poster = posters.get(i.id);
          return {
            id: i.id,
            /* The still is handed over as the card's own picture, so it is
               drawn the same way an uploaded image is. A video whose frame
               could not be read stays a video and keeps the plain label. */
            kind: poster ? "image" : i.kind,
            url: poster || i.url,
            name: i.name, text: i.text,
            ratio: i.ratio, x: i.x, y: i.y, w: i.w, h: i.h,
            // the renderer cannot read a file name, so hand it the result
            ...(i.kind === "file" ? { fileKind: fileKind(i.name), fileSize: fileSize(i.size) } : {}),
            // a link card's picture, which the renderer fetches like any other
            ...(i.kind === "link" ? { preview: i.preview || "" } : {}),
          };
        }),
      },
      stamp: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      /* Drawn on the picture and named on the Lark message. Whoever is
         signed in, or else whoever the locker belongs to, and null when the
         person sending it chose not to be named. */
      sentBy: sentBy || null,
      /* Only when sharing is on. A link to a board whose sharing is off would
         just give whoever opened it the "not available" page. */
      shareUrl: locker?.share?.enabled && typeof window !== "undefined"
        ? `${window.location.origin}/public/locker/${locker.share.token}`
        : "",
    };
  };

  const exportPng = async () => {
    if (!locker?.items?.length) { setError("Nothing on this board to export yet."); return; }
    setBusy(true);
    setError("");
    try {
      // reading a frame out of each video happens first, so await the payload
      const payload = await exportPayload();
      const res = await fetch("/api/locker-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Unable to render that board.");
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${(locker.name || "locker").replace(/[^a-zA-Z0-9 ._-]+/g, "-").trim()}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const sendToLark = async () => {
    if (!locker?.items?.length) { setError("Nothing on this board to send yet."); return; }
    setBusy(true);
    try {
      const payload = await exportPayload();
      openLarkSend("/api/lark/locker-image", payload, {
        label: locker.share?.enabled
          ? `${locker.name || "this locker"}, with its public link`
          : (locker.name || "this locker"),
        /* The group is told who it came from, and the picture carries the
           same name and avatar. Changed or turned off on the way out. */
        sender,
        people: team.length ? team : (sender ? [sender] : []),
      });
    } finally {
      setBusy(false);
    }
  };

  const newLocker = async () => {
    const body = await send("POST", { locker: { name: "Untitled locker", items: [] } });
    if (body?.lockers?.[0]) setCurrentId(body.lockers[0].id);
  };

  return (
    <div className="flex gap-4 items-start flex-col lg:flex-row">
      <input ref={fileRef} type="file" className="hidden" multiple
        accept={pendingKind === "video" ? "video/*" : pendingKind === "file" ? undefined : "image/*"}
        onChange={(e) => onFiles(e.target.files)} />

      {/* the lockers in this department */}
      <aside className="w-full lg:w-64 shrink-0">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--muted)" }}>Lockers</span>
          <button onClick={newLocker} disabled={busy}
            className="ml-auto rounded-full px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
            style={{ background: ACCENT, color: ON_ACCENT }}>
            <Plus size={13} /> New
          </button>
        </div>

        <div className="flex flex-col gap-1 lg:max-h-[70vh] overflow-y-auto">
          {lockers.map((l) => {
            const media = l.items.filter((i) => i.kind !== "note" && i.kind !== "link").length;
            const on = l.id === currentId;
            return (
              <button key={l.id} onClick={() => { setCurrentId(l.id); setSelected(""); setPicks([]); }}
                className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left"
                style={{ background: on ? "var(--col)" : "transparent", border: `1px solid ${on ? "var(--border)" : "transparent"}` }}>
                <span className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: "var(--dim)", color: "var(--muted)" }}><Lock size={13} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-semibold truncate" style={{ color: "var(--text)" }}>{l.name}</span>
                  <span className="block text-[10.5px]" style={{ color: "var(--muted)" }}>
                    {media} file{media === 1 ? "" : "s"}
                    {CHANNELS.filter((c) => l.channels?.[c.id]).length
                      ? ` · ${CHANNELS.filter((c) => l.channels?.[c.id]).map((c) => c.name).join(", ")}`
                      : ""}
                  </span>
                </span>
                {l.share?.enabled && <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: "#3FA37A" }} />}
              </button>
            );
          })}
          {!lockers.length && (
            <p className="text-xs px-1 py-2" style={{ color: "var(--muted)" }}>
              No lockers yet. Create one for an ad.
            </p>
          )}
        </div>
      </aside>

      {/* the board */}
      <section className="flex-1 min-w-0 w-full">
        {!locker ? (
          <div className="rounded-2xl p-10 text-center" style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
            <p className="text-sm" style={{ color: "var(--muted)" }}>Pick a locker, or create one.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <div className="mr-auto min-w-0">
                <input defaultValue={locker.name} key={`${locker.id}-name`}
                  onBlur={(e) => {
                    if (e.target.value.trim() && e.target.value !== locker.name) {
                      send("PATCH", { id: locker.id, patch: { name: e.target.value } });
                    }
                  }}
                  className="bg-transparent outline-none text-lg font-semibold w-full"
                  style={{ color: "var(--text)" }} />
                <input defaultValue={locker.brand} key={`${locker.id}-brand`} placeholder="Brand"
                  onBlur={(e) => { if (e.target.value !== locker.brand) send("PATCH", { id: locker.id, patch: { brand: e.target.value } }); }}
                  className="bg-transparent outline-none text-xs w-full"
                  style={{ color: "var(--muted)" }} />

                {/* Whose locker this is. It starts as whoever made it, and it
                    is the name a send falls back to when nobody is signed in. */}
                <div className="flex items-center gap-1.5 mt-1.5">
                  <span className="h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0"
                    style={{ background: owner?.c || "var(--col)", color: owner ? "#fff" : "var(--faint)" }}>
                    {owner?.i || "?"}
                  </span>
                  <select value={locker.owner || ""} disabled={busy}
                    onChange={(e) => send("PATCH", { id: locker.id, patch: { owner: e.target.value } })}
                    title="Who this locker belongs to"
                    className="bg-transparent outline-none text-[11px] cursor-pointer"
                    style={{ color: "var(--text-2)" }}>
                    <option value="">No owner</option>
                    {owners.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                {/* Where this ad is already live. Ticking one shows it as a
                    label here and on the shared link. */}
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {CHANNELS.map((channel) => {
                    const on = Boolean(locker.channels?.[channel.id]);
                    return (
                      <button key={channel.id} disabled={busy}
                        onClick={() => send("PATCH", {
                          id: locker.id,
                          patch: { channels: { ...(locker.channels || {}), [channel.id]: !on } },
                        })}
                        title={on ? markOn(channel) : markHint(channel)}
                        className="rounded-full pl-1.5 pr-2.5 py-1 text-[11px] font-semibold inline-flex items-center gap-1"
                        style={on
                          ? { background: channel.soft, color: channel.color, border: "1px solid transparent" }
                          : { background: "transparent", color: "var(--faint)", border: "1px dashed var(--border)" }}>
                        <Check size={11} style={{ opacity: on ? 1 : 0.35 }} />
                        {on ? markOn(channel) : channel.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button onClick={() => setPicker(true)} disabled={busy || uploading}
                className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <Plus size={14} /> {uploading
                  ? (progress ? `Uploading ${progress.done + 1} of ${progress.total}…` : "Uploading…")
                  : "Add media"}
              </button>
              <button onClick={addNote} disabled={busy}
                className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <StickyNote size={14} /> Note
              </button>
              {media.length > 0 && (
                <>
                  <button onClick={() => { setSelecting((s) => !s); setPicks([]); }}
                    className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                    style={selecting
                      ? { background: "var(--col)", color: "var(--text)", border: "1px solid #F0784B" }
                      : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                    <CheckSquare size={14} /> {selecting ? "Done" : "Select"}
                  </button>
                  <span className="relative inline-flex">
                    <button onClick={() => setDlMenu((v) => !v)} disabled={!!dl}
                      className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                      style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                      <Download size={14} />
                      {dl && !selecting ? `Preparing ${dl.done} of ${dl.total}…` : "Download all"}
                      <ChevronDown size={12} />
                    </button>

                    {dlMenu && (
                      <span className="absolute right-0 rounded-xl overflow-hidden z-20"
                        style={{ top: "calc(100% + 6px)", minWidth: 210, background: "var(--card)", border: "1px solid var(--border)", boxShadow: "0 10px 30px rgba(0,0,0,.35)" }}>
                        {[
                          { mode: "zip", title: "As a ZIP", note: "One archive with every file" },
                          { mode: "files", title: "Separate files", note: "One download per file" },
                        ].map((choice) => (
                          <button key={choice.mode}
                            onClick={() => { setDlMenu(false); download(media, choice.mode); }}
                            className="block w-full text-left px-3 py-2"
                            style={{ color: "var(--text)" }}>
                            <span className="block text-[12.5px] font-semibold">{choice.title}</span>
                            <span className="block text-[11px]" style={{ color: "var(--muted)" }}>{choice.note}</span>
                          </button>
                        ))}
                      </span>
                    )}
                  </span>
                </>
              )}

              {/* the whole board as one picture, saved or sent to a Lark group */}
              <button onClick={exportPng} disabled={busy}
                className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <ImageIcon size={14} /> Export PNG
              </button>
              <button onClick={sendToLark} disabled={busy}
                className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <Send size={14} /> Send to Lark
              </button>
              <button onClick={() => send("PATCH", { id: locker.id, patch: { share: { ...locker.share, enabled: !locker.share?.enabled } } })}
                disabled={busy}
                className="tp-ib rounded-full px-3 py-2 text-sm font-medium inline-flex items-center gap-1.5"
                style={locker.share?.enabled
                  ? { background: "#DEF1E7", color: "#2E8B63", border: "1px solid transparent" }
                  : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <Globe2 size={14} /> {locker.share?.enabled ? "Shared" : "Share"}
              </button>
              {locker.share?.enabled && (
                <>
                  <button onClick={copyLink} title="Copy the link"
                    className="tp-ib rounded-full p-2" style={{ color: "var(--muted)" }}><Copy size={14} /></button>
                  <a href={`/public/locker/${locker.share.token}`} target="_blank" rel="noreferrer" title="Open the board"
                    className="tp-ib rounded-full p-2" style={{ color: "var(--muted)" }}><ExternalLink size={14} /></a>
                </>
              )}
              <button onClick={() => send("DELETE", { id: locker.id })} disabled={busy} title="Delete this locker"
                className="tp-ib rounded-full p-2" style={{ color: "#E5536E" }}><Trash2 size={14} /></button>
            </div>

            {selecting && (
              <div className="flex items-center gap-2 mb-2 flex-wrap text-xs" style={{ color: "var(--muted)" }}>
                <span>{chosen.length ? `${chosen.length} selected` : "Click files to select them."}</span>
                <button onClick={() => setPicks(allChosen ? [] : media.map((i) => i.id))}
                  className="underline" style={{ color: "var(--text-2)" }}>{allChosen ? "Clear" : "Select all"}</button>
                <button onClick={() => download(chosen, "zip")} disabled={!chosen.length || !!dl}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
                  style={{ background: ACCENT, color: ON_ACCENT, opacity: !chosen.length || dl ? 0.55 : 1 }}>
                  <Download size={12} /> {dl ? `Preparing ${dl.done} of ${dl.total}…` : `ZIP (${chosen.length})`}
                </button>
                <button onClick={() => download(chosen, "files")} disabled={!chosen.length || !!dl}
                  className="rounded-full px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
                  style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)", opacity: !chosen.length || dl ? 0.55 : 1 }}>
                  <Download size={12} /> Separate files
                </button>
              </div>
            )}

            {error && <p className="text-xs mb-2" style={{ color: "#E5536E" }}>{error}</p>}
            {note && <p className="text-xs mb-2" style={{ color: "#3FA37A" }}>{note}</p>}

            <div className="rounded-2xl overflow-auto"
              style={{
                border: "1px solid var(--border)", background: "var(--card)", height: "66vh",
                backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
                backgroundSize: "22px 22px", backgroundPosition: "-1px -1px",
                /* The board scrolls with a finger as normal. Only once a card
                   is actually held does scrolling stop, so the card follows
                   the finger instead of the view moving under it. */
                touchAction: holding ? "none" : "pan-x pan-y",
              }}
              onPointerDown={() => setSelected("")}>
              <div style={{ position: "relative", width: canvas.width, height: canvas.height }}>
                {!locker.items.length && (
                  <p className="text-sm" style={{ position: "absolute", left: 20, top: 18, color: "var(--faint)" }}>
                    Empty locker. Use Add media for images and videos, and Note for the copy.
                  </p>
                )}

                {locker.items.map((item) => (
                  <LockerCard key={item.id} item={item} selected={selected === item.id}
                    selecting={selecting} picked={picks.includes(item.id)} onToggle={() => togglePick(item.id)}
                    onGrab={(e) => begin(e, item, "move")}
                    onResize={(e) => begin(e, item, "size")}
                    onRemove={() => removeItem(item.id)}
                    onText={(text) => patchItem(item.id, { text })}
                    onRename={(name) => patchItem(item.id, { name })}
                    onLinkPreview={(on) => patchItem(item.id, { preview: on ? (describeLink(item.url)?.preview || "") : "" })}
                    onPreview={() => setPreview(item)}
                    onRatio={(ratio) => patchItem(item.id, { ratio })} />
                ))}
              </div>
            </div>
          </>
        )}
      </section>

      {/* one file, full size */}
      {preview && (
        <div role="presentation" onClick={() => setPreview(null)}
          style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(10,8,12,.86)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 20, cursor: "zoom-out" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: "100%", maxHeight: "92vh", textAlign: "center" }}>
            {preview.kind === "video" ? (
              <video src={preview.url} controls autoPlay playsInline
                style={{ maxWidth: "100%", maxHeight: "84vh", borderRadius: 12 }} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.url} alt={preview.name || ""}
                style={{ maxWidth: "100%", maxHeight: "84vh", borderRadius: 12, objectFit: "contain" }} />
            )}
            <div className="flex items-center justify-center gap-2 mt-3">
              <span className="text-xs" style={{ color: "var(--text-2)" }}>{preview.name}</span>
              <a href={preview.url} download={preview.name || "file"}
                className="rounded-full px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
                <Download size={13} /> Download
              </a>
              <button onClick={() => setPreview(null)}
                className="rounded-full px-3 py-1.5 text-xs"
                style={{ background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {larkPicker}

      {/* paste a link */}
      {linkDraft && (
        <div role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setLinkDraft(null); }}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(10,8,12,.72)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="rounded-2xl p-4 w-full max-w-sm"
            style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
            <h3 className="text-base font-semibold" style={{ color: "var(--text)" }}>Add a link</h3>
            <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>
              A Google Drive link shows the file&rsquo;s preview, as long as the file is shared with anyone holding the link.
            </p>

            <input autoFocus value={linkDraft.url} placeholder="https://drive.google.com/file/d/…"
              onChange={(e) => setLinkDraft((d) => ({ ...d, url: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") addLink(); }}
              className="w-full rounded-xl px-3 py-2 text-sm outline-none mb-2"
              style={{ background: "var(--col)", border: "1px solid var(--border)", color: "var(--text)" }} />

            <input value={linkDraft.name} placeholder="Label (optional)"
              onChange={(e) => setLinkDraft((d) => ({ ...d, name: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") addLink(); }}
              className="w-full rounded-xl px-3 py-2 text-sm outline-none mb-3"
              style={{ background: "var(--col)", border: "1px solid var(--border)", color: "var(--text)" }} />

            {linkDraft.url.trim() && (describeLink(linkDraft.url)?.preview ? (
              <label className="flex items-center gap-2 text-xs mb-3 cursor-pointer" style={{ color: "var(--text-2)" }}>
                <input type="checkbox" checked={linkDraft.showPreview !== false}
                  onChange={(e) => setLinkDraft((d) => ({ ...d, showPreview: e.target.checked }))} />
                Show the file&rsquo;s image preview on the card
              </label>
            ) : (
              <p className="text-[11px] mb-3" style={{ color: "var(--faint)" }}>
                No preview for this address, so the card will show the link itself.
              </p>
            ))}

            <div className="flex gap-2">
              <button onClick={() => setLinkDraft(null)}
                className="flex-1 rounded-xl px-3 py-2 text-sm"
                style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>Cancel</button>
              <button onClick={addLink} disabled={!linkDraft.url.trim()}
                className="flex-1 rounded-xl px-3 py-2 text-sm font-semibold"
                style={{ background: ACCENT, color: ON_ACCENT, opacity: linkDraft.url.trim() ? 1 : 0.55 }}>Add</button>
            </div>
          </div>
        </div>
      )}

      {/* what are you adding */}
      {picker && (
        <div role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setPicker(false); }}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(10,8,12,.72)",
            display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="rounded-2xl p-4 w-full max-w-sm"
            style={{ background: "var(--card)", border: "1px solid var(--border)" }}>
            <h3 className="text-base font-semibold" style={{ color: "var(--text)" }}>Add to the locker</h3>
            <p className="text-xs mb-3" style={{ color: "var(--muted)" }}>Pick what you are putting in this locker.</p>

            {[
              { kind: "image", Icon: ImageIcon, title: "Images", note: "JPG, PNG or WebP. Pick as many as you like." },
              { kind: "video", Icon: Film, title: "Videos", note: "MP4 or MOV, up to 500 MB each." },
              { kind: "file", Icon: FileText, title: "Any file", note: "PSD, AI, PDF, Word, Excel, ZIP. Up to 500 MB each." },
              { kind: "link", Icon: LinkIcon, title: "Link", note: "A Google Drive link shows its preview." },
            ].map(({ kind, Icon, title, note: hint }) => (
              <button key={kind} onClick={() => (kind === "link" ? openLinkDialog() : chooseFile(kind))}
                className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 mb-2 text-left"
                style={{ background: "var(--col)", border: "1px solid var(--border)" }}>
                <Icon size={17} style={{ color: "var(--muted)" }} />
                <span>
                  <span className="block text-sm font-semibold" style={{ color: "var(--text)" }}>{title}</span>
                  <span className="block text-[11px]" style={{ color: "var(--muted)" }}>{hint}</span>
                </span>
              </button>
            ))}

            <button onClick={() => setPicker(false)}
              className="w-full rounded-xl px-3 py-2.5 text-sm"
              style={{ border: "1px solid var(--border)", color: "var(--text-2)" }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

const NAME_ROW = 28;

function LockerCard({ item, selected, selecting = false, picked = false, onToggle, onGrab, onResize, onRemove, onText, onRename, onLinkPreview, onPreview, onRatio }) {
  const tint = TINT[item.kind] || TINT.image;
  const [previewFailed, setPreviewFailed] = useState(false);   // a thumbnail that will not load falls back to the address
  const isNote = item.kind === "note";

  /* The card is drawn at the file's own proportions, whatever height happens
     to be stored. The frame then matches the picture exactly, so it fills the
     card with no bars down the sides and nothing cropped. */
  const isFile = item.kind === "file";
  const isLink = item.kind === "link";
  const ratio = isNote || isFile || isLink ? 0 : Number(item.ratio) || 0;
  const height = ratio ? Math.round(item.w / ratio) + NAME_ROW : item.h;
  const mediaHeight = height - NAME_ROW;

  return (
    <div onPointerDown={onGrab}
      style={{
        position: "absolute", left: item.x, top: item.y, width: item.w, height,
        borderRadius: 12, overflow: "hidden", cursor: "grab",
        touchAction: "pan-x pan-y",
        background: isNote ? "#FBE9C6" : "var(--card)",
        border: `1px solid ${selected || picked ? "#F0784B" : isNote ? "#E8D3A6" : "var(--border)"}`,
        boxShadow: picked ? "0 0 0 2px #F0784B" : selected ? "0 6px 20px rgba(0,0,0,.3)" : "0 1px 3px rgba(0,0,0,.18)",
      }}>
      {/* while picking files, the whole card is one big tick box */}
      {selecting && !isNote && (
        <>
          <div onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(); }}
            style={{ position: "absolute", inset: 0, zIndex: 3, cursor: "pointer" }} />
          <span style={{
            position: "absolute", top: 6, right: 6, zIndex: 4, height: 22, width: 22, borderRadius: 999,
            display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none",
            background: picked ? ACCENT : "rgba(0,0,0,.45)",
            border: picked ? "none" : "2px solid rgba(255,255,255,.85)", color: "#fff",
          }}>{picked ? <Check size={13} strokeWidth={3} /> : null}</span>
        </>
      )}
      {/* double-clicking the picture opens it too */}
      {isLink ? (
        /* A Drive file shows its thumbnail; anything else, and a thumbnail
           that will not load, shows the address instead. */
        <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
          <div style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
            {item.preview && !previewFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.preview} alt={item.name || "Link"} onError={() => setPreviewFailed(true)}
                onDoubleClick={() => window.open(item.url, "_blank", "noreferrer")}
                style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            ) : (
              <div style={{
                display: "flex", alignItems: "center", justifyContent: "center", gap: 7, height: "100%",
                background: "var(--col)", color: "var(--muted)", fontSize: 12,
                padding: "0 12px", textAlign: "center", overflow: "hidden",
              }}>
                <LinkIcon size={14} style={{ flex: "none" }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.url}</span>
              </div>
            )}
          </div>

          <div style={{
            flex: "none", display: "flex", flexDirection: "column", gap: 6,
            padding: "9px 12px 11px", borderTop: "1px solid var(--border)",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 20 }}>
              <span style={{
                display: "inline-block", borderRadius: 999, padding: "2px 8px", fontSize: 9.5,
                fontWeight: 800, letterSpacing: ".04em", background: "var(--dim)", color: "var(--text-2)",
              }}>{linkLabel(describeLink(item.url))}</span>

              {describeLink(item.url)?.preview && (
                <button type="button" title={item.preview ? "Hide the image preview" : "Show the image preview"}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); setPreviewFailed(false); onLinkPreview(!item.preview); }}
                  style={{
                    marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer",
                    borderRadius: 999, padding: "2px 8px", fontSize: 10, fontWeight: 600, fontFamily: "inherit",
                    border: "1px solid var(--border)", background: "transparent",
                    color: item.preview ? "var(--text-2)" : "var(--muted)",
                  }}>
                  {item.preview ? <Eye size={11} /> : <EyeOff size={11} />} Preview
                </button>
              )}
            </div>

            <input defaultValue={item.name} key={item.name}
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== item.name) onRename(v); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              title="Rename"
              style={{
                width: "100%", padding: 0, fontSize: 12.5, lineHeight: "18px", color: "var(--text)", fontWeight: 600,
                border: "none", background: "transparent", outline: "none", fontFamily: "inherit",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }} />
          </div>
        </div>
      ) : isFile ? (
        /* No preview to give, so the card states what it is: the kind of file,
           its name, and how big it is. */
        <div style={{ display: "flex", flexDirection: "column", height: "100%", padding: "10px 11px" }}>
          <span style={{
            alignSelf: "flex-start", borderRadius: 999, padding: "2px 7px", fontSize: 9.5, fontWeight: 800,
            letterSpacing: ".04em", textTransform: "uppercase", background: "var(--dim)", color: "var(--text-2)",
          }}>{fileKind(item.name)}</span>

          <span style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 8, minWidth: 0 }}>
            <FileText size={16} style={{ color: "var(--muted)", flex: "none" }} />
            <input defaultValue={item.name} key={item.name}
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== item.name) onRename(v); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              title="Rename"
              style={{
                flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none",
                color: "var(--text)", fontSize: 12.5, fontWeight: 600, fontFamily: "inherit",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }} />
          </span>

          <span style={{ marginTop: "auto", fontSize: 11, color: "var(--muted)" }}>{fileSize(item.size)}</span>
        </div>
      ) : isNote ? (
        <textarea defaultValue={item.text}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => { if (e.target.value !== item.text) onText(e.target.value); }}
          style={{
            width: "100%", height: "100%", resize: "none", border: "none", outline: "none",
            background: "transparent", color: "#4A3A16", padding: "10px 11px", fontSize: 12.5, lineHeight: 1.5,
            fontFamily: "inherit",
          }} />
      ) : (
        <>
          <span style={{
            position: "absolute", top: 6, left: 6, zIndex: 2, borderRadius: 999, padding: "2px 7px",
            fontSize: 9.5, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase",
            background: tint.bg, color: tint.fg,
          }}>{item.kind}</span>

          {item.kind === "video" ? (
            <video src={item.url} muted playsInline onDoubleClick={onPreview}
              style={{ width: "100%", height: mediaHeight, objectFit: "cover", background: "#000", display: "block" }} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.url} alt={item.name || "Locker media"} onDoubleClick={onPreview}
              onLoad={(e) => {
                // a card uploaded before ratios were stored learns its own here
                if (!item.ratio && e.currentTarget.naturalWidth && onRatio) {
                  onRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight);
                }
              }}
              style={{ width: "100%", height: mediaHeight, objectFit: "cover", display: "block" }} />
          )}
          {/* the file name is editable in place: the uploaded name is rarely
              what anyone wants to read on a board */}
          <input defaultValue={item.name} key={item.name}
            onPointerDown={(e) => e.stopPropagation()}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== item.name) onRename(v); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            title="Rename"
            style={{
              width: "100%", padding: "6px 9px", fontSize: 11.5, color: "var(--text-2)",
              borderTop: "1px solid var(--border)", border: "none", borderTopWidth: 1, borderTopStyle: "solid",
              borderTopColor: "var(--border)", background: "transparent", outline: "none", fontFamily: "inherit",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            }} />
        </>
      )}

      <div className="lk-tools" style={{ position: "absolute", top: 5, right: 5, display: "flex", gap: 4 }}>
        {!isNote && (
          <>
            {isLink || isFile ? (
              <a href={item.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()} title="Open" style={toolBtn}>
                <Maximize2 size={10} />
              </a>
            ) : (
              <button onClick={(e) => { e.stopPropagation(); onPreview(); }}
                onPointerDown={(e) => e.stopPropagation()} title="Preview" style={toolBtn}>
                <Maximize2 size={10} />
              </button>
            )}
            {!isLink && (
              <a href={item.url} download={item.name || "file"} onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()} title="Download" style={toolBtn}>
                <Download size={10} />
              </a>
            )}
          </>
        )}
        <button onClick={(e) => { e.stopPropagation(); onRemove(); }}
          onPointerDown={(e) => e.stopPropagation()} title="Remove" style={toolBtn}>
          <X size={10} />
        </button>
      </div>

      <span onPointerDown={onResize} title="Resize"
        style={{
          position: "absolute", right: 0, bottom: 0, height: 18, width: 18, cursor: "nwse-resize",
          background: "linear-gradient(135deg, transparent 50%, var(--border) 50%)",
          touchAction: "none",
        }} />
    </div>
  );
}


const toolBtn = {
  height: 19,
  width: 19,
  borderRadius: 999,
  border: "none",
  background: "rgba(0,0,0,.5)",
  color: "#fff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
};
