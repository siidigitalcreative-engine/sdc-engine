import { ImageResponse } from "next/og";
import { interFonts } from "../../lib/print-fonts";
import { buildPlaybookImage } from "../../lib/playbook-image";

export const runtime = "nodejs";
export const maxDuration = 60;

// The whole board as one picture. Nothing is fetched: the page hands over
// everything already resolved, so this only has to lay it out.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const { element, width, height } = buildPlaybookImage(body);
  return new ImageResponse(element, { width, height, fonts: await interFonts() });
}
