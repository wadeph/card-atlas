import { withSupabase } from "@supabase/server";

const provider = "google-cloud-vision";
const maxImageBase64Length = 4 * 1024 * 1024;
const maxBodyBytes = maxImageBase64Length + 1024;

class BodyTooLarge extends Error {}

function responseError(status: number, message: string) {
  return Response.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function readBody(req: Request): Promise<unknown> {
  if (Number(req.headers.get("Content-Length")) > maxBodyBytes) {
    throw new BodyTooLarge();
  }
  if (!req.body) throw new Error("Missing body");
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join(""));
  } finally {
    reader.releaseLock();
  }
}

function isSupportedImage(image: unknown): image is string {
  if (
    typeof image !== "string" || image.length < 16 ||
    image.length > maxImageBase64Length ||
    image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(image)
  ) return false;
  const signature = atob(image.slice(0, 16));
  return signature.startsWith("\xff\xd8\xff") ||
    signature.startsWith("\x89PNG\r\n\x1a\n") ||
    (signature.startsWith("RIFF") && signature.slice(8, 12) === "WEBP");
}

const visionHosts = {
  global: "vision.googleapis.com",
  eu: "eu-vision.googleapis.com",
  us: "us-vision.googleapis.com",
} as const;

type VisionResponse = {
  responses?: Array<
    { error?: unknown; fullTextAnnotation?: { text?: string } }
  >;
};

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return responseError(405, "Use POST");
    let body: unknown;
    try {
      body = await readBody(req);
    } catch (error) {
      return error instanceof BodyTooLarge
        ? responseError(413, "Image is too large")
        : responseError(400, "Expected a JSON request");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return responseError(400, "Expected a JSON object");
    }
    const { consent, provider: selectedProvider, imageBase64 } = body as Record<
      string,
      unknown
    >;
    if (consent !== true || selectedProvider !== provider) {
      return responseError(
        403,
        "Explicit consent to Google Cloud Vision is required",
      );
    }
    if (!isSupportedImage(imageBase64)) {
      return responseError(400, "Send a small JPEG, PNG, or WebP image");
    }

    const key = Deno.env.get("GOOGLE_CLOUD_VISION_API_KEY");
    const region = Deno.env.get("GOOGLE_CLOUD_VISION_REGION") ?? "global";
    if (!key || !Object.hasOwn(visionHosts, region)) {
      return responseError(503, "Cloud OCR is not configured");
    }
    const userId = ctx.userClaims?.id;
    if (!userId) return responseError(401, "Sign in to use cloud OCR");
    const { data: reserved, error: reservationError } = await ctx.supabaseAdmin
      .rpc("reserve_cloud_ocr", {
        p_user: userId,
      });
    if (reservationError) return responseError(503, "Cloud OCR is unavailable");
    if (reserved !== true) {
      return responseError(429, "Daily cloud OCR quota reached");
    }

    try {
      const host = visionHosts[region as keyof typeof visionHosts];
      const result = await fetch(`https://${host}/v1/images:annotate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          requests: [{
            image: { content: imageBase64 },
            features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          }],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!result.ok) {
        return responseError(502, "Cloud OCR provider is unavailable");
      }
      const payload = await result.json() as VisionResponse;
      const recognized = payload.responses?.[0];
      if (!recognized || recognized.error) {
        return responseError(502, "Cloud OCR provider rejected the image");
      }
      return Response.json({
        text: recognized.fullTextAnnotation?.text ?? "",
        provider,
      }, {
        headers: { "Cache-Control": "no-store" },
      });
    } catch {
      return responseError(502, "Cloud OCR provider is unavailable");
    }
  }),
};
