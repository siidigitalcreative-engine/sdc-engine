import { ImageResponse } from "next/og";
import { interFonts } from "../../lib/print-fonts";
import { buildPlaybookImage } from "../../lib/playbook-image";
import { inlineStepImages, inlineToolIcons } from "../../lib/tool-icons";

export const runtime = "nodejs";
export const maxDuration = 60;

/* The whole board as one picture. The page hands over everything already
   resolved, bar the tool icons: those are addresses, and the renderer cannot
   fetch while it draws, so they are pulled in first. */
export async function POST(request) {
  const body = await inlineStepImages(await inlineToolIcons(await request.json().catch(() => ({}))));
  const { element, width, height } = buildPlaybookImage(body);
  return new ImageResponse(element, { width, height, fonts: await interFonts() });
}
