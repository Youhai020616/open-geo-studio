import {
  type ImageProvider,
  ImageProviderUnavailableError,
  type ImageRendererOptions,
  type ImageRenderResult,
  type VisualCardInput,
} from "./interface.js";

export class NoopImageProvider implements ImageProvider {
  readonly id = "noop" as const;
  readonly name = "Disabled (No-Op Image Provider)";

  isAvailable(): boolean {
    return false;
  }

  async renderCard(
    _input: VisualCardInput,
    _opts?: ImageRendererOptions,
  ): Promise<ImageRenderResult> {
    throw new ImageProviderUnavailableError(
      "Image rendering is disabled because the active image provider is set to 'noop'.",
    );
  }
}

export function createNoopImageProvider(): NoopImageProvider {
  return new NoopImageProvider();
}
