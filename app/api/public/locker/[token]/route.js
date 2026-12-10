import { NextResponse } from "next/server";
import { describePerson, getSharedLocker } from "../../../../lib/locker-store";
import { readMembersState } from "../../../../lib/member-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// Open to anyone holding the link; the token is the whole credential.
export async function GET(request, { params }) {
  try {
    const locker = await getSharedLocker(params?.token);
    if (!locker) return NextResponse.json({ error: "That link is not available." }, { status: 404 });

    /* The owner travels as a name and an avatar, never as an id: whoever
       holds the link sees who the board belongs to and nothing else about
       the team. */
    let owner = null;
    if (locker.owner) {
      try {
        const { state } = await readMembersState();
        owner = describePerson((state?.members || []).find((m) => m.id === locker.owner));
      } catch {
        owner = null;
      }
    }

    const response = NextResponse.json({ locker: { ...locker, owner } });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("GET /api/public/locker/[token]", error);
    return NextResponse.json({ error: "Unable to load that locker." }, { status: 500 });
  }
}
