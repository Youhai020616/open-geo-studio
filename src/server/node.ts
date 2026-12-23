import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createServerApp } from "./app.js";

export interface StartStudioServerOptions {
  host?: string;
  port?: number;
  dataDir?: string;
  webDistDir?: string;
  open?: boolean;
}

export interface StartedStudioServer {
  url: string;
  host: string;
  port: number;
  csrfToken: string;
  close: () => Promise<void>;
}

function parseEnvPort(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    return undefined;
  }
  return value;
}

function formatBrowserUrl(host: string, port: number): string {
  const normalized = host.trim().toLowerCase();
  if (normalized === "0.0.0.0" || normalized === "::" || normalized === "[::]") {
    return `http://127.0.0.1:${port}`;
  }
  if (normalized.includes(":") && !normalized.startsWith("[")) {
    return `http://[${host}]:${port}`;
  }
  return `http://${host}:${port}`;
}

export function resolveDefaultWebDistDir(moduleUrl: string = import.meta.url): string | undefined {
  const moduleDir = path.dirname(fileURLToPath(moduleUrl));
  const isTsSource = moduleUrl.endsWith(".ts");

  const candidates = isTsSource
    ? [
        // Dev source layout: src/server/node.ts -> dist/web (never serve unbuilt src/web/index.html)
        path.resolve(moduleDir, "../../dist/web"),
      ]
    : [
        // Production bundled server: dist/server/node.js -> dist/web
        path.resolve(moduleDir, "../web"),
        // tsup shared chunk layout: dist/chunk-*.js -> dist/web
        path.resolve(moduleDir, "./web"),
        // Fallback layout
        path.resolve(moduleDir, "../../dist/web"),
      ];

  for (const candidate of candidates) {
    const isRawSrcWeb =
      path.basename(candidate) === "web" && path.basename(path.dirname(candidate)) === "src";
    if (isRawSrcWeb) {
      continue;
    }
    if (existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return undefined;
}

function openUrlInBrowser(url: string): void {
  try {
    let command: string;
    let args: string[];

    if (process.platform === "darwin") {
      command = "open";
      args = [url];
    } else if (process.platform === "win32") {
      command = "cmd";
      args = ["/c", "start", "", url];
    } else {
      command = "xdg-open";
      args = [url];
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {
      // Ignore browser open failure in headless / CI environments.
    });
    child.unref();
  } catch {
    // Ignore browser open failure in headless / CI environments.
  }
}

export async function startStudioServer(
  opts: StartStudioServerOptions = {},
): Promise<StartedStudioServer> {
  const isDevSource = import.meta.url.endsWith(".ts");
  const defaultPort = isDevSource ? 3001 : 3000;

  const host = opts.host?.trim() || process.env.OPEN_GEO_HOST?.trim() || "127.0.0.1";
  const port =
    opts.port !== undefined
      ? opts.port
      : (parseEnvPort(process.env.OPEN_GEO_PORT) ?? parseEnvPort(process.env.PORT) ?? defaultPort);

  const webDistDir = opts.webDistDir ?? resolveDefaultWebDistDir();

  const serverApp = await createServerApp({
    host,
    dataDir: opts.dataDir,
    webDistDir,
  });

  let server: ReturnType<typeof serve>;
  const boundPort = await new Promise<number>((resolve, reject) => {
    try {
      server = serve(
        {
          fetch: serverApp.app.fetch,
          hostname: host,
          port,
        },
        (info) => {
          resolve(info.port);
        },
      );
      server.once("error", (err) => {
        reject(err);
      });
    } catch (err) {
      reject(err);
    }
  }).catch(async (err) => {
    await serverApp.close();
    throw err;
  });

  const url = formatBrowserUrl(host, boundPort);
  let closed = false;

  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await serverApp.close();
  };

  if (opts.open) {
    openUrlInBrowser(url);
  }

  return {
    url,
    host,
    port: boundPort,
    csrfToken: serverApp.csrfToken,
    close,
  };
}

function isMainEntrypoint(): boolean {
  const argvPath = process.argv[1];
  if (!argvPath) {
    return false;
  }
  try {
    const currentFile = realpathSync(fileURLToPath(import.meta.url));
    const entryFile = realpathSync(path.resolve(argvPath));
    return currentFile === entryFile;
  } catch {
    try {
      return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(argvPath);
    } catch {
      return false;
    }
  }
}

if (isMainEntrypoint()) {
  startStudioServer()
    .then((started) => {
      process.stderr.write(
        `OpenGEO Studio server listening on ${started.url} (bind: ${started.host}:${started.port})\n`,
      );

      let shuttingDown = false;
      const shutdown = (signal: string) => {
        if (shuttingDown) {
          return;
        }
        shuttingDown = true;
        process.stderr.write(`\nReceived ${signal}, shutting down OpenGEO Studio server...\n`);
        started
          .close()
          .then(() => {
            process.exit(0);
          })
          .catch(() => {
            process.exit(1);
          });
      };

      process.once("SIGINT", () => shutdown("SIGINT"));
      process.once("SIGTERM", () => shutdown("SIGTERM"));
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Failed to start OpenGEO Studio server: ${message}\n`);
      process.exit(1);
    });
}
