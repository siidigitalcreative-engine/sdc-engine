import { handleUpload } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { getAuthenticatedMember } from "../../lib/auth-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Issues a short-lived client token so the browser can upload large files
// (over the ~4.5 MB server-body limit) straight to Blob storage. Used only
// for files bigger than the server route handles.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const actor = await getAuthenticatedMember(request);
        if (!actor) throw new Error("Unauthorized.");
        return {
          access: pathname.startsWith("sdc/tables/") ? "private" : "public",
          ...(pathname.startsWith("sdc/tables/") ? { allowedContentTypes: ["image/*", "video/*"] } : {}),
          addRandomSuffix: true,
          /* The browser uploads straight to Blob storage, so nothing passes
             through this server and a large file costs it nothing. The ceiling
             is ours, set high enough for print artwork and layered files. */
          maximumSizeInBytes: 500 * 1024 * 1024, // 500 MB
        };
      },
      onUploadCompleted: async () => { /* client stores the URL on the task */ },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error.message || "Upload failed." }, { status: 400 });
  }
}
