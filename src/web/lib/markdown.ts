const SAFE_LOCAL_ASSET_RE = /^\/api\/assets\/[A-Za-z0-9_-]{1,128}$/;
const SAFE_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_HASH_ANCHOR_RE = /^#[A-Za-z0-9\-_.:~%]+$/;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function stripControlAndWhitespace(input: string): string {
  let out = "";
  for (const ch of input) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Strict URL sanitizer passed to ReactMarkdown's `urlTransform`.
 * Blocks javascript:, vbscript:, file:, data:text/html, data:image/svg+xml,
 * control-character obfuscation, and path-traversal asset links.
 */
export function safeUrlTransform(rawUrl: string): string {
  if (typeof rawUrl !== "string") {
    return "";
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return "";
  }

  // Allow safe in-page fragment links (e.g. #faq)
  if (SAFE_HASH_ANCHOR_RE.test(trimmed)) {
    return trimmed;
  }

  // Allow strictly validated local asset paths (no query tricks or ../)
  if (trimmed.startsWith("/")) {
    return SAFE_LOCAL_ASSET_RE.test(trimmed) ? trimmed : "";
  }

  // Strip ASCII/C1 control chars and whitespace before inspecting schemes to prevent
  // obfuscation such as "java\tscript:alert(1)" or "\u0001javascript:alert(1)".
  const normalizedForScheme = stripControlAndWhitespace(trimmed);
  if (normalizedForScheme.length === 0) {
    return "";
  }

  // Allow raster data URLs only (png, jpeg, webp, gif). Explicitly blocks SVG and HTML.
  if (normalizedForScheme.toLowerCase().startsWith("data:")) {
    return SAFE_RASTER_DATA_URI_RE.test(trimmed) ? trimmed : "";
  }

  // Block protocol-relative URLs (//evil.com) and malformed schemes.
  if (normalizedForScheme.startsWith("//")) {
    return "";
  }

  try {
    const parsed = new URL(normalizedForScheme);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return "";
    }
    return parsed.protocol === "mailto:" ? normalizedForScheme : parsed.toString();
  } catch {
    return "";
  }
}

export function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
