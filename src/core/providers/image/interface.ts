import type {
  VisualCardInput,
  VisualCardRatio,
  VisualCardTemplateId,
} from "../../../shared/index.js";

export type { VisualCardInput, VisualCardRatio, VisualCardTemplateId };

export interface CardDimensions {
  readonly width: number;
  readonly height: number;
}

export const VISUAL_CARD_DIMENSIONS: Readonly<Record<VisualCardRatio, CardDimensions>> = {
  "16:9": { width: 1200, height: 675 },
  "3:4": { width: 1080, height: 1440 },
  "1:1": { width: 1080, height: 1080 },
};

export interface ImageRenderResult {
  buffer: Buffer;
  mimeType: "image/png";
  width: number;
  height: number;
  ratio: VisualCardRatio;
  templateId: VisualCardTemplateId;
  fontsUsed: string[];
}

export interface ImageRendererOptions {
  allowCjkDownload?: boolean;
  cjkFontPath?: string;
  fontCacheDir?: string;
  skipSystemCjkScan?: boolean;
  signal?: AbortSignal;
}

export interface ImageProvider {
  readonly id: "satori" | "noop";
  readonly name: string;
  isAvailable(): boolean;
  renderCard(input: VisualCardInput, opts?: ImageRendererOptions): Promise<ImageRenderResult>;
}

export class ImageProviderUnavailableError extends Error {
  readonly code = "IMAGE_PROVIDER_UNAVAILABLE";

  constructor(message: string) {
    super(message);
    this.name = "ImageProviderUnavailableError";
  }
}
