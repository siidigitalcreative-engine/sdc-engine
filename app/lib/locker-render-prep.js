import "server-only";

/* Getting a locker ready to be drawn.

   Stored media paths are relative to this app, so they are made absolute.
   A link card's picture comes from somewhere else, usually Google Drive, and
   that may refuse it: a file shared with named people only, or one that has
   been removed. The renderer treats a picture it cannot fetch as a failure
   and gives up on the whole image, so each one is checked first and dropped
   if it will not load. */

const PREVIEW_TIMEOUT = 4000;

async function previewLoads(url) {
  const stop = AbortSignal.timeout ? AbortSignal.timeout(PREVIEW_TIMEOUT) : undefined;
  try {
    const res = await fetch(url, { signal: stop, redirect: "follow" });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") || "";
    // Drive answers a refused file with an HTML sign-in page, not a picture
    return type.startsWith("image/");
  } catch {
    return false;
  }
}

export async function prepareLocker(payload, request) {
  const origin = new URL(request.url).origin;
  const items = Array.isArray(payload.locker?.items) ? payload.locker.items : [];

  const prepared = await Promise.all(items.map(async (item) => {
    if (!item) return item;

    let next = item;
    if (item.url && !/^https?:\/\//i.test(item.url)) {
      try {
        next = { ...next, url: new URL(item.url, origin).toString() };
      } catch {
        next = { ...next, url: "" };
      }
    }

    if (item.kind === "link" && item.preview) {
      const ok = await previewLoads(item.preview);
      next = { ...next, preview: ok ? item.preview : "" };
    }

    return next;
  }));

  return { ...payload, locker: { ...payload.locker, items: prepared } };
}
