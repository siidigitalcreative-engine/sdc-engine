import { ImageResponse } from "next/og";
import { interFonts } from "../../lib/print-fonts";
import { buildLockerImage } from "../../lib/locker-image";
import { prepareLocker } from "../../lib/locker-render-prep";

export const runtime = "nodejs";

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const { element, width, height } = buildLockerImage(await prepareLocker(body, request));
  return new ImageResponse(element, { width, height, fonts: await interFonts() });
}
