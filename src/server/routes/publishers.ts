import { Hono } from "hono";
import { z } from "zod";
import { buildLocalZipBundle, type PublishLogStatus } from "../../core/index.js";
import {
  PublishDraftSchema,
  PublisherPublishRequestSchema,
  PublisherTestRequestSchema,
  PublisherValidateRequestSchema,
  type PublishResult,
} from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import {
  AppHttpError,
  mapErrorToHttpPayload,
  parseJsonBody,
  parseOptionalJsonBody,
} from "../middleware/error-handler.js";

const LocalZipDownloadRequestSchema = z.object({
  draft: PublishDraftSchema,
});

function resolvePublishLogStatus(ok: boolean, mode: PublishResult["mode"]): PublishLogStatus {
  if (!ok) {
    return "failed";
  }
  return mode === "draft" ? "draft_saved" : "exported";
}

function recordPublishResultLogs(
  ctx: ServerRuntimeContext,
  adapterId: string,
  draftId: string,
  historyItemId: string | undefined,
  platform: string | undefined,
  result: PublishResult,
): void {
  // Verify referenced history_item exists before recording FK to avoid FK violations on ad-hoc drafts.
  let validHistoryItemId: string | null = null;
  if (historyItemId) {
    try {
      if (ctx.storage.getHistoryDetail(historyItemId)) {
        validHistoryItemId = historyItemId;
      }
    } catch {
      validHistoryItemId = null;
    }
  }

  if (result.accountResults && result.accountResults.length > 0) {
    for (const acct of result.accountResults) {
      const idempotencyKey =
        acct.idempotencyKey ?? `${adapterId}:${draftId}:${acct.accountId}:${Date.now()}`;
      ctx.storage.recordPublishLog(
        {
          historyItemId: validHistoryItemId,
          adapterId,
          platform: acct.platform ?? platform ?? null,
          targetAccountId: acct.accountId,
          idempotencyKey,
          status: resolvePublishLogStatus(acct.ok, result.mode),
          replayed: Boolean(acct.replayed),
          externalId: acct.externalId ?? null,
          externalUrl: acct.externalUrl ?? null,
          errorCode: acct.errorCode ?? null,
          errorMessage: acct.errorMessage ?? null,
        },
        { onConflict: "upsert" },
      );
    }
    return;
  }

  const idempotencyKey = result.idempotencyKey ?? `${adapterId}:${draftId}:${Date.now()}`;
  ctx.storage.recordPublishLog(
    {
      historyItemId: validHistoryItemId,
      adapterId,
      platform: platform ?? null,
      targetAccountId: null,
      idempotencyKey,
      status: resolvePublishLogStatus(result.ok, result.mode),
      replayed: Boolean(result.replayed),
      externalId: result.externalId ?? null,
      externalUrl: result.externalUrl ?? null,
      errorCode: result.errorCode ?? null,
      errorMessage: result.errorMessage ?? null,
    },
    { onConflict: "upsert" },
  );
}

export function createPublishersRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  // Strictly synchronous and guaranteed zero outbound network calls.
  router.get("/", (c) => {
    const publishers = ctx.getPublishers().listStatuses();
    return c.json({ publishers });
  });

  // Explicit download route before dynamic `/:id/*` routes.
  router.post("/local-zip/download", async (c) => {
    const { draft } = await parseJsonBody(c, LocalZipDownloadRequestSchema);
    const zipBuffer = await buildLocalZipBundle(draft, ctx.assetStore.asAssetReader());

    return new Response(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="open-geo-studio-bundle.zip"',
        "Content-Length": String(zipBuffer.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });

  router.post("/:id/test", async (c) => {
    const id = c.req.param("id");
    const adapter = ctx.getPublishers().get(id);
    if (!adapter) {
      throw new AppHttpError(404, "PUBLISHER_NOT_FOUND", `Publisher "${id}" was not found.`);
    }
    if (!adapter.testConnection) {
      throw new AppHttpError(
        400,
        "PUBLISHER_UNSUPPORTED_OPERATION",
        `Publisher "${id}" does not support connection testing.`,
      );
    }

    const input = await parseOptionalJsonBody(c, PublisherTestRequestSchema);
    try {
      const check = await adapter.testConnection(input.apiKey, input.baseUrl, {
        requireMediaScope: input.requireMediaScope,
      });
      return c.json({ check });
    } catch (err) {
      // Also redact any candidate API key provided in the request payload.
      const extraSecrets = input.apiKey
        ? [...ctx.getActiveSecrets(), input.apiKey]
        : ctx.getActiveSecrets();
      const mapped = mapErrorToHttpPayload(err, extraSecrets);
      return c.json(mapped.body, mapped.status);
    }
  });

  router.get("/:id/accounts", async (c) => {
    const id = c.req.param("id");
    const adapter = ctx.getPublishers().get(id);
    if (!adapter) {
      throw new AppHttpError(404, "PUBLISHER_NOT_FOUND", `Publisher "${id}" was not found.`);
    }
    if (!adapter.listAccounts) {
      throw new AppHttpError(
        400,
        "PUBLISHER_UNSUPPORTED_OPERATION",
        `Publisher "${id}" does not support account listing.`,
      );
    }

    const accounts = await adapter.listAccounts();
    return c.json(accounts);
  });

  router.post("/:id/validate", async (c) => {
    const id = c.req.param("id");
    const adapter = ctx.getPublishers().get(id);
    if (!adapter) {
      throw new AppHttpError(404, "PUBLISHER_NOT_FOUND", `Publisher "${id}" was not found.`);
    }
    if (!adapter.validate) {
      throw new AppHttpError(
        400,
        "PUBLISHER_UNSUPPORTED_OPERATION",
        `Publisher "${id}" does not support pre-flight validation.`,
      );
    }

    const input = await parseJsonBody(c, PublisherValidateRequestSchema);
    const problems = await adapter.validate(input.draft, {
      accountIds: input.accountIds,
    });
    const valid = !problems.some((problem) => problem.severity === "error");
    return c.json({ valid, problems });
  });

  router.post("/:id/publish", async (c) => {
    const id = c.req.param("id");
    const adapter = ctx.getPublishers().get(id);
    if (!adapter) {
      throw new AppHttpError(404, "PUBLISHER_NOT_FOUND", `Publisher "${id}" was not found.`);
    }

    const input = await parseJsonBody(c, PublisherPublishRequestSchema);
    const result = await adapter.publish(input.draft, {
      accountId: input.accountId,
      accountIds: input.accountIds,
      dryRun: input.dryRun,
    });

    if (!input.dryRun) {
      recordPublishResultLogs(
        ctx,
        adapter.id,
        input.draft.draftId,
        input.draft.historyItemId,
        input.draft.platform,
        result,
      );
    }

    return c.json(result);
  });

  return router;
}
