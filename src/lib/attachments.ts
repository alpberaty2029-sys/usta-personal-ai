import type { AttachmentKind, ChatAttachment } from "@/lib/chat-types";

/** File types the composer accepts. Images are resized before sending; nothing is stored. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const PDF_TYPES = ["application/pdf"];
export const TEXT_TYPES = [
  "text/plain",
  "text/markdown",
  "text/x-markdown",
  "text/csv",
  "application/json",
];
export const ACCEPTED_FILE_TYPES = [...IMAGE_TYPES, ...PDF_TYPES, ...TEXT_TYPES].join(",");

export const ATTACHMENT_LIMITS = {
  maxFiles: 4,
  maxFileBytes: 10 * 1024 * 1024,
  maxTextChars: 200_000,
  /** Longest image side: low detail is billed at a small fixed cost, so 1024px is plenty. */
  imageSide: { low: 1024, high: 2048 },
} as const;

export function attachmentKind(mediaType: string | undefined): AttachmentKind | null {
  if (!mediaType) return null;
  if (IMAGE_TYPES.includes(mediaType)) return "image";
  if (PDF_TYPES.includes(mediaType)) return "pdf";
  if (TEXT_TYPES.includes(mediaType) || mediaType.startsWith("text/")) return "text";
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Approximate decoded size of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor((base64.length * 3) / 4);
}

function loadImage(src: string, timeoutMs = 4_000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = window.setTimeout(
      () => reject(new Error("Image took too long to decode")),
      timeoutMs,
    );
    image.onload = () => {
      window.clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("Image could not be decoded"));
    };
    image.src = src;
  });
}

function canvasSupported(): boolean {
  try {
    return (
      typeof document !== "undefined" && Boolean(document.createElement("canvas").getContext("2d"))
    );
  } catch {
    return false;
  }
}

/**
 * Shrink an image so its longest side fits the detail level, re-encoding it as JPEG.
 * Small JPEG/PNG/WebP images are kept as they are so screenshots stay sharp.
 * Falls back to the original image when the browser cannot draw it.
 */
export async function optimizeImage(dataUrl: string, detail: "low" | "high"): Promise<string> {
  const maxSide = ATTACHMENT_LIMITS.imageSide[detail];
  if (!canvasSupported()) return dataUrl;
  try {
    const image = await loadImage(dataUrl);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) return dataUrl;
    const isGif = dataUrl.startsWith("data:image/gif");
    const longest = Math.max(width, height);
    if (!isGif && longest <= maxSide && dataUrlBytes(dataUrl) <= 1_500_000) return dataUrl;

    const scale = Math.min(1, maxSide / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    // JPEG has no transparency: paint a white background first.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const optimized = canvas.toDataURL("image/jpeg", 0.85);
    return optimized.startsWith("data:image/jpeg") ? optimized : dataUrl;
  } catch {
    return dataUrl;
  }
}

async function readText(dataUrl: string): Promise<string> {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

export interface SelectedFile {
  url: string;
  mediaType?: string | undefined;
  filename?: string | undefined;
}

/** Turn a selected file into what is sent with one request. */
export async function prepareAttachment(
  file: SelectedFile,
  options: { detail?: "low" | "high" } = {},
): Promise<ChatAttachment> {
  const kind = attachmentKind(file.mediaType);
  const name = (file.filename || (kind === "pdf" ? "document.pdf" : "attachment")).slice(0, 160);
  if (!kind || !file.url.startsWith("data:")) {
    throw new Error(`“${name}” could not be read. Please select it again.`);
  }

  if (kind === "image") {
    const detail = options.detail ?? "low";
    return { kind, name, dataUrl: await optimizeImage(file.url, detail), detail };
  }

  if (kind === "pdf") {
    if (dataUrlBytes(file.url) > ATTACHMENT_LIMITS.maxFileBytes) {
      throw new Error(`“${name}” is larger than 10 MB.`);
    }
    return { kind, name, dataUrl: file.url.replace(/^data:[^;]*;/, "data:application/pdf;") };
  }

  let text = (await readText(file.url)).replaceAll(String.fromCharCode(0), "").trim();
  if (!text) throw new Error(`“${name}” is empty.`);
  if (text.length > ATTACHMENT_LIMITS.maxTextChars) {
    text = `${text.slice(0, ATTACHMENT_LIMITS.maxTextChars)}\n\n[The file was truncated to fit.]`;
  }
  return { kind, name, text };
}
