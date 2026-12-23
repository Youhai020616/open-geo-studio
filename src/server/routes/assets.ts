import { Hono } from "hono";
import { AssetListQuerySchema, type AssetRecord } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { AppHttpError } from "../middleware/error-handler.js";

function toPublicAssetRecord(record: AssetRecord): AssetRecord {
  const { diskPath: _ignored, ...rest } = record;
  return rest;
}

type FormDataEntry = ReturnType<FormData["get"]>;

function parseFormTags(entries: readonly FormDataEntry[]): string[] {
  const collected: string[] = [];
  const seen = new Set<string>();

  const pushTag = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      collected.push(trimmed);
    }
  };

  for (const entry of entries) {
    if (typeof entry !== "string") {
      continue;
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === "string") {
              pushTag(item);
            }
          }
          continue;
        }
      } catch {
        // Fall through to comma splitting
      }
    }
    for (const part of trimmed.split(",")) {
      pushTag(part);
    }
  }

  return collected;
}

function isFileLike(value: FormDataEntry): value is File {
  return (
    value !== null &&
    typeof value === "object" &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function"
  );
}

export function createAssetsRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    const rawQuery = c.req.query();
    const query = AssetListQuerySchema.parse({
      limit: rawQuery.limit || undefined,
      cursor: rawQuery.cursor || undefined,
      tag: rawQuery.tag || undefined,
      search: rawQuery.search || undefined,
      source: rawQuery.source || undefined,
    });
    const list = ctx.assetStore.listAssets(query);
    return c.json({
      assets: list.assets.map(toPublicAssetRecord),
      nextCursor: list.nextCursor,
      total: list.total,
    });
  });

  router.post("/", async (c) => {
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      throw new AppHttpError(
        400,
        "INVALID_MULTIPART",
        "Request body must be valid multipart/form-data.",
      );
    }

    const fileEntry = formData.get("file");
    if (!isFileLike(fileEntry)) {
      throw new AppHttpError(
        400,
        "MISSING_FILE",
        "Multipart form-data must include a binary 'file' field.",
      );
    }

    const rawName = formData.get("name");
    const explicitName =
      typeof rawName === "string" && rawName.trim().length > 0 ? rawName.trim() : undefined;
    const filename =
      explicitName ?? (typeof fileEntry.name === "string" ? fileEntry.name : undefined);
    const declaredMimeType =
      typeof fileEntry.type === "string" && fileEntry.type.trim().length > 0
        ? fileEntry.type.trim()
        : undefined;
    const tags = parseFormTags(formData.getAll("tags"));

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const saved = await ctx.assetStore.saveAsset({
      buffer,
      name: filename,
      declaredMimeType,
      tags,
      source: "upload",
    });

    return c.json({ asset: toPublicAssetRecord(saved) }, 201);
  });

  router.get("/:id", async (c) => {
    const id = c.req.param("id");
    const result = await ctx.assetStore.readAssetFile(id);
    if (!result) {
      throw new AppHttpError(404, "ASSET_NOT_FOUND", "Asset not found.");
    }

    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type": result.record.mimeType,
        "Content-Length": String(result.buffer.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, max-age=31536000, immutable",
        ETag: `"${result.record.sha256}"`,
      },
    });
  });

  router.delete("/:id", async (c) => {
    const id = c.req.param("id");
    const deleted = await ctx.assetStore.deleteAsset(id);
    if (!deleted.deleted) {
      throw new AppHttpError(404, "ASSET_NOT_FOUND", "Asset not found.");
    }
    return c.json({ ok: true });
  });

  return router;
}
