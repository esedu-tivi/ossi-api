// Images in the rich text of themes and projects: what is accepted. The type is read from the
// file's first bytes, not from what the sender says, so that only real PNG, JPEG, WebP and GIF
// images are stored and served (never e.g. SVG or HTML, which could carry a script).

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = typeof IMAGE_TYPES[number];

const startsWith = (data: Buffer, bytes: number[], at = 0) => bytes.every((byte, i) => data[at + i] === byte);
const ascii = (text: string) => [...text].map(c => c.charCodeAt(0));

/** The image type of the data, or null when it is none of the accepted ones. */
export function imageType(data: Buffer): ImageType | null {
    if (startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
    if (startsWith(data, [0xff, 0xd8, 0xff])) return "image/jpeg";
    if (startsWith(data, ascii("GIF87a")) || startsWith(data, ascii("GIF89a"))) return "image/gif";
    if (startsWith(data, ascii("RIFF")) && startsWith(data, ascii("WEBP"), 8)) return "image/webp";
    return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isImageId = (id: string) => UUID.test(id);
