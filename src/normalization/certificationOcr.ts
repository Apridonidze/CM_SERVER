import groq from "../config/groq.js";
import { assertPublicHttpUrl } from "../scraper/urlSafety.js";
import type { WebsiteImageCandidate } from "../scraper/types.js";

const CERTIFICATION_SIGNAL = /certif|accredit|quality|compliance|badge|seal|award|iso|gmp|fda|mocra|nsf|tga|organic|cosmos|ecocert|vegan|bunny|cruelty|halal|kosher|rspo|fsc|credo|sephora/i;
const MAX_IMAGES = 5;
const MAX_IMAGES_PER_REQUEST = 3;
const UNSUPPORTED_IMAGE_PATTERN = /\.svg(?:$|[?#])/i;

function isInvalidImageDataError(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /invalid image data/i.test(message);
}

function asVisionContent(images: readonly WebsiteImageCandidate[]) {
  return images.map((image) => ({ type: "image_url" as const, image_url: { url: image.url } }));
}

async function ocrBatch(images: readonly WebsiteImageCandidate[]): Promise<string> {
  const completion = await groq.chat.completions.create({
    model: process.env.CERTIFICATION_OCR_MODEL?.trim() || "qwen/qwen3.6-27b",
    temperature: 0,
    max_completion_tokens: 600,
    messages: [{
      role: "user",
      content: [
        {
          type: "text",
          text: "OCR these manufacturer certification or compliance images. Return only the exact visible organization, standard, certification, and badge text. Do not infer certifications from visual style. Separate images with newlines.",
        },
        ...asVisionContent(images),
      ],
    }],
  });
  return completion.choices[0]?.message.content?.trim() ?? "";
}

export function batchCertificationImages(
  images: readonly WebsiteImageCandidate[],
): WebsiteImageCandidate[][] {
  const batches: WebsiteImageCandidate[][] = [];
  for (let index = 0; index < images.length; index += MAX_IMAGES_PER_REQUEST) {
    batches.push(images.slice(index, index + MAX_IMAGES_PER_REQUEST));
  }
  return batches;
}

export function selectCertificationImages(images: readonly WebsiteImageCandidate[]): WebsiteImageCandidate[] {
  return images
    .filter((image) => CERTIFICATION_SIGNAL.test(`${image.url} ${image.alt} ${image.title} ${image.context}`))
    .slice(0, MAX_IMAGES);
}

export function certificationImageMetadata(images: readonly WebsiteImageCandidate[]): string {
  const selected = selectCertificationImages(images);
  if (selected.length === 0) return "";
  return [
    "Certification image metadata found on the manufacturer website:",
    ...selected.map((image) => [image.alt, image.title, new URL(image.url).pathname.split("/").at(-1)]
      .filter(Boolean).join(" | ")),
  ].join("\n");
}

export async function extractCertificationOcr(images: readonly WebsiteImageCandidate[]): Promise<string> {
  if (process.env.CERTIFICATION_OCR_ENABLED === "false" || !process.env.GROQ_API_KEY) return "";
  const selected = selectCertificationImages(images);
  if (selected.length === 0) return "";

  const safeImages: WebsiteImageCandidate[] = [];
  for (const image of selected) {
    try {
      const safeUrl = await assertPublicHttpUrl(image.url);
      if (UNSUPPORTED_IMAGE_PATTERN.test(safeUrl.toString())) continue;
      safeImages.push({ ...image, url: safeUrl.toString() });
    } catch { }
  }
  if (safeImages.length === 0) return "";

  const evidence: string[] = [];
  for (const batch of batchCertificationImages(safeImages)) {
    try {
      const text = await ocrBatch(batch);
      if (text) evidence.push(text);
    } catch (error) {
      if (!isInvalidImageDataError(error) || batch.length === 1) {
        console.warn("[certification-ocr] Vision OCR batch unavailable", error instanceof Error ? error.message : error);
        continue;
      }

      // Retry one image at a time when a single bad image breaks a multi-image batch.
      for (const image of batch) {
        try {
          const text = await ocrBatch([image]);
          if (text) evidence.push(text);
        } catch (singleError) {
          console.warn(
            `[certification-ocr] Skipping image due to OCR error: ${image.url}`,
            singleError instanceof Error ? singleError.message : singleError,
          );
        }
      }
    }
  }
  return evidence.length > 0 ? `Certification badge OCR evidence:\n${evidence.join("\n")}` : "";
}
