import type { ImageProvider } from "./interface.js";
import { createNoopImageProvider } from "./noop.js";
import { createSatoriImageProvider } from "./satori-renderer.js";

export {
  BUNDLED_BOLD_FILENAME,
  BUNDLED_LATIN_FONT_FAMILY,
  BUNDLED_REGULAR_FILENAME,
  CJK_FONT_FAMILY,
  CjkFontUnavailableError,
  findLocalSystemCjkFont,
  getDefaultFontsCacheDir,
  hasCjk,
  isUnsupportedCollectionFont,
  type LoadedFontFace,
  loadBundledLatinFonts,
  loadFontsForText,
  NOTO_SANS_SC_CACHE_FILENAME,
  NOTO_SANS_SC_SHA256,
  NOTO_SANS_SC_URL,
  type ResolveCjkFontOptions,
  resetFontCachesForTest,
  resolveBundledFontsDir,
  resolveCjkFont,
} from "./fonts.js";
export {
  type CardDimensions,
  type ImageProvider,
  ImageProviderUnavailableError,
  type ImageRendererOptions,
  type ImageRenderResult,
  VISUAL_CARD_DIMENSIONS,
  type VisualCardInput,
  type VisualCardRatio,
  type VisualCardTemplateId,
} from "./interface.js";
export { createNoopImageProvider, NoopImageProvider } from "./noop.js";
export { createSatoriImageProvider, SatoriImageProvider } from "./satori-renderer.js";

export function createImageProvider(kind: "satori" | "noop" = "satori"): ImageProvider {
  return kind === "noop" ? createNoopImageProvider() : createSatoriImageProvider();
}
