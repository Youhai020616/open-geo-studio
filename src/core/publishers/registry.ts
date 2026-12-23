import type { PublisherStatus } from "../../shared/index.js";
import {
  FreepostAdapter,
  type FreepostAdapterOptions,
  resolveFreepostEnvOptions,
} from "./freepost.js";
import type {
  AssetReaderLike,
  PublisherAdapter,
  PublisherMediaCache,
  SafeFetchLike,
  WebhookSafeFetchLike,
} from "./interface.js";
import { LocalBundleAdapter, type LocalBundleAdapterOptions } from "./local-bundle.js";
import { WebhookAdapter, type WebhookAdapterOptions } from "./webhook.js";

export class PublisherRegistry {
  private readonly adapters = new Map<string, PublisherAdapter>();

  constructor(initialAdapters?: readonly PublisherAdapter[]) {
    if (initialAdapters) {
      for (const adapter of initialAdapters) {
        this.register(adapter);
      }
    }
  }

  register(adapter: PublisherAdapter): this {
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  unregister(id: string): boolean {
    return this.adapters.delete(id);
  }

  get(id: string): PublisherAdapter | undefined {
    return this.adapters.get(id);
  }

  has(id: string): boolean {
    return this.adapters.has(id);
  }

  list(): PublisherAdapter[] {
    return [...this.adapters.values()];
  }

  /**
   * Returns local configuration statuses for all registered adapters.
   * Strictly synchronous and guaranteed to NEVER perform outbound network calls.
   */
  listStatuses(): PublisherStatus[] {
    const statuses: PublisherStatus[] = [];
    for (const adapter of this.adapters.values()) {
      const configured = adapter.isConfigured();
      const source = adapter.getConfigSource?.() ?? (configured ? "config" : "none");
      const baseUrl = adapter.getBaseUrl?.();
      const status: PublisherStatus = {
        id: adapter.id,
        name: adapter.name,
        configured,
        source,
        capabilities: {
          supportsMarkdown: adapter.capabilities.supportsMarkdown,
          supportsMedia: adapter.capabilities.supportsMedia,
          supportsValidate: adapter.capabilities.supportsValidate,
          supportsAccounts: adapter.capabilities.supportsAccounts,
          draftOnlyDefault: adapter.capabilities.draftOnlyDefault,
        },
      };
      if (baseUrl !== undefined) {
        status.baseUrl = baseUrl;
      }
      statuses.push(status);
    }
    return statuses;
  }
}

export interface CreateDefaultPublisherRegistryOptions {
  assetReader?: AssetReaderLike;
  mediaCache?: PublisherMediaCache;
  safeFetch?: SafeFetchLike;
  webhookSafeFetch?: WebhookSafeFetchLike;
  localBundle?: LocalBundleAdapterOptions;
  webhook?: WebhookAdapterOptions;
  freepost?: FreepostAdapterOptions;
  useEnvFallback?: boolean;
}

export function createDefaultPublisherRegistry(
  opts?: CreateDefaultPublisherRegistryOptions,
): PublisherRegistry {
  const localAdapter = new LocalBundleAdapter({
    assetReader: opts?.assetReader,
    ...opts?.localBundle,
  });

  const webhookAdapter = new WebhookAdapter({
    safeFetch: opts?.webhookSafeFetch ?? opts?.safeFetch,
    ...opts?.webhook,
  });

  const envFreepost = opts?.useEnvFallback ? resolveFreepostEnvOptions() : undefined;
  const freepostAdapter = new FreepostAdapter({
    ...envFreepost,
    assetReader: opts?.assetReader,
    mediaCache: opts?.mediaCache,
    safeFetch: opts?.safeFetch,
    ...opts?.freepost,
  });

  return new PublisherRegistry([localAdapter, webhookAdapter, freepostAdapter]);
}
