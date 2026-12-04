import { NextResponse } from "next/server";
import { ImageResponse } from "next/og";
import { interFonts } from "../../../lib/print-fonts";
import { resolveWebhook } from "../../../lib/lark-target-store";
import { buildPlaybookImage } from "../../../lib/playbook-image";
import { inlineStepImages, inlineToolIcons } from "../../../lib/tool-icons";

export const runtime = "nodejs";
export const maxDuration = 60;
const LARK = "https://open.larksuite.com";

async function getToken() {
  const res = await fetch(`${LARK}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: process.env.LARK_APP_ID, app_secret: process.env.LARK_APP_SECRET }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.tenant_access_token) {
    throw new Error(`Could not get a Lark token — check LARK_APP_ID / LARK_APP_SECRET (${data.msg || JSON.stringify(data)})`);
  }
  return data.tenant_access_token;
}



export async function POST(request) {
  let step = "destination";
  try {
    const body = await request.json().catch(() => ({}));
    const webhook = await resolveWebhook(body.target, "tasks");

    if (!process.env.LARK_APP_ID || !process.env.LARK_APP_SECRET) {
      return NextResponse.json({ error: "Missing LARK_APP_ID / LARK_APP_SECRET (needed only to upload the image)." }, { status: 500 });
    }
    if (!webhook) {
      return NextResponse.json({ error: "No Lark destination is set. Add one on the Lark Groups page." }, { status: 500 });
    }

    /* The page sends the board already resolved, bar the tool icons: those
       are addresses, so they are pulled in before anything is drawn. */
    step = "render";
    const { element, width, height } = buildPlaybookImage(await inlineStepImages(await inlineToolIcons(body)));
    const png = new Uint8Array(
      await new ImageResponse(element, { width, height, fonts: await interFonts() }).arrayBuffer()
    );

    step = "token";
    const token = await getToken();
    step = "upload";
    const form = new FormData();
    form.append("image_type", "message");
    form.append("image", new Blob([png], { type: "image/png" }), "playbook.png");
    const uploadRes = await fetch(`${LARK}/open-apis/im/v1/images`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form,
    });
    const uploadData = await uploadRes.json().catch(() => ({}));
    if (uploadData.code !== 0 || !uploadData.data?.image_key) {
      return NextResponse.json({ step: "upload", error: `Image upload failed — the app needs the "im:resource" permission (${uploadData.msg || JSON.stringify(uploadData)})` }, { status: 500 });
    }

    /* The name above the picture, which is what a group needs to know what
       they are looking at, and the public link under it when the playbook has
       one, so anyone there can open the live board instead of a snapshot. */
    const title = String(body.flow?.name || "Playbook").slice(0, 120);
    const link = typeof body.shareUrl === "string" && /^https?:\/\//i.test(body.shareUrl) ? body.shareUrl : "";

    const message = {
      msg_type: "post",
      content: {
        post: {
          en_us: {
            title,
            content: [
              [{ tag: "img", image_key: uploadData.data.image_key }],
              ...(link ? [[
                { tag: "text", text: "Open the playbook: " },
                { tag: "a", text: link, href: link },
              ]] : []),
            ],
          },
        },
      },
    };

    step = "send";
    const sendRes = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    const sendData = await sendRes.json().catch(() => ({}));
    if (!(sendData.code === 0 || sendData.StatusCode === 0)) {
      return NextResponse.json({ step: "send", error: `Custom-bot webhook rejected the image (${sendData.msg || sendData.StatusMessage || JSON.stringify(sendData)})` }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Locker Lark send failed at stage:", step);
    return NextResponse.json({ step, error: `Locker send failed at ${step}. ${step === "render" ? "Check board image formats and availability." : step === "token" ? "Check Lark app credentials." : step === "upload" ? "Check image upload permissions and size." : step === "send" ? "Check the selected Lark group bot." : "Check the selected destination."}` }, { status: 500 });
  }
}
