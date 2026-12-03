import { NextResponse } from "next/server";
import { getPublicPlaybook } from "../../../../lib/flow-public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// Open to anyone holding the link; the token is the whole credential.
export async function GET(request, { params }) {
  try {
    const playbook = await getPublicPlaybook(params?.token);
    if (!playbook) return NextResponse.json({ error: "That link is not available." }, { status: 404 });

    const response = NextResponse.json({ playbook });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("GET /api/public/playbook/[token]", error);
    return NextResponse.json({ error: "Unable to load that playbook." }, { status: 500 });
  }
}
