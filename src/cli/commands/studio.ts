import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Command } from "commander";
import {
  type CliRuntime,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
  parsePort,
  type StartStudioServerFn,
} from "../utils.js";

interface StudioCommandOptions {
  port: string;
  host: string;
  open: boolean;
  dataDir?: string;
}

async function loadDefaultStartStudioServer(): Promise<StartStudioServerFn> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateRelPaths = ["../server/node.js", "../../server/node.js", "./server/node.js"];

  let targetSpecifier: string | null = null;
  for (const relPath of candidateRelPaths) {
    const resolvedJs = path.resolve(currentDir, relPath);
    const resolvedTs = resolvedJs.replace(/\.js$/, ".ts");
    if (existsSync(resolvedJs) || existsSync(resolvedTs)) {
      targetSpecifier = pathToFileURL(resolvedJs).href;
      break;
    }
  }

  const moduleUrl = targetSpecifier ?? new URL("../server/node.js", import.meta.url).href;
  const loaded = (await import(moduleUrl)) as {
    startStudioServer?: StartStudioServerFn;
  };
  if (typeof loaded.startStudioServer !== "function") {
    throw new Error("Server entrypoint '../server/node.js' did not export startStudioServer().");
  }
  return loaded.startStudioServer;
}

export function registerStudioCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("studio")
    .description("Start the local-first OpenGEO Studio Web UI and Hono API server")
    .option("-p, --port <port>", "Port to bind", "3000")
    .option("--host <host>", "Host interface to bind (default: 127.0.0.1)", "127.0.0.1")
    .option("--no-open", "Do not automatically open the browser")
    .option("--data-dir <dir>", "Override SQLite and local assets directory")
    .action(async (options: StudioCommandOptions) => {
      const port = parsePort(options.port);
      if (port === null) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --port '${options.port}'. Expected an integer between 0 and 65535.`,
        );
        return;
      }

      const host = options.host.trim();
      if (!host) {
        runtime.fail(EXIT_INVALID_ARGS, "--host cannot be empty.");
        return;
      }

      const dataDir = options.dataDir?.trim()
        ? path.resolve(runtime.cwd(), options.dataDir.trim())
        : undefined;

      try {
        const startServer =
          runtime.deps.startStudioServer ?? (await loadDefaultStartStudioServer());
        const handle = await startServer({
          host,
          port,
          open: options.open,
          dataDir,
        });

        runtime.writeStderrLine(`OpenGEO Studio running at ${handle.url}`);
        runtime.writeStderrLine(`  Host: ${handle.host}  Port: ${handle.port}`);
        if (dataDir) {
          runtime.writeStderrLine(`  Data dir: ${dataDir}`);
        }
        runtime.writeStderrLine("  Press Ctrl+C to stop.");

        if (!runtime.deps.startStudioServer) {
          let closing = false;
          const shutdown = (signal: string) => {
            if (closing) {
              return;
            }
            closing = true;
            runtime.writeStderrLine(`\nReceived ${signal}, shutting down OpenGEO Studio...`);
            handle
              .close()
              .then(() => {
                process.exitCode = EXIT_OK;
              })
              .catch((err: unknown) => {
                runtime.writeStderrLine(`Shutdown error: ${formatRedactedError(err)}`);
                process.exitCode = EXIT_THRESHOLD_FAIL;
              });
          };
          process.once("SIGINT", () => shutdown("SIGINT"));
          process.once("SIGTERM", () => shutdown("SIGTERM"));
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to start OpenGEO Studio server: ${formatRedactedError(error)}`,
        );
      }
    });
}
