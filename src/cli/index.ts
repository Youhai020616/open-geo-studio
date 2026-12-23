#!/usr/bin/env node
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command, CommanderError } from "commander";
import { registerAuditCommand } from "./commands/audit.js";
import { registerCardCommand } from "./commands/card.js";
import { registerCompareCommand } from "./commands/compare.js";
import { registerExportCommand } from "./commands/export.js";
import { registerFactsCommand } from "./commands/facts.js";
import { registerImpactCommand } from "./commands/impact.js";
import { registerLintCommand } from "./commands/lint.js";
import { registerPlanCommand } from "./commands/plan.js";
import { registerProbeCommand } from "./commands/probe.js";
import { registerRepurposeCommand } from "./commands/repurpose.js";
import { registerStudioCommand } from "./commands/studio.js";
import { registerSyncRulesCommand } from "./commands/sync-rules.js";
import { registerWriteCommand } from "./commands/write.js";
import {
  type CliDeps,
  createCliRuntime,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  formatRedactedError,
} from "./utils.js";

export type { CliDeps, CliRuntime, StudioServerHandle, StudioServerOptions } from "./utils.js";

const CLI_VERSION = "0.1.0";

export function createCliProgram(deps?: Partial<CliDeps>): Command {
  const runtime = createCliRuntime(deps);
  const program = new Command();

  program
    .name("open-geo-studio")
    .description(
      "Local-first open-source GEO Studio: competitor & citation diagnostics, 8-category verifiable fact audit, action plans, BYOK writer, Satori visual cards, 22-platform linter, and ROI impact tracking.",
    )
    .version(CLI_VERSION, "-v, --version", "Output the OpenGEO Studio CLI version")
    .configureOutput({
      writeOut: (str) => runtime.writeStdout(str),
      writeErr: (str) => runtime.writeStderr(str),
    })
    .exitOverride((err) => {
      const mapped = err.exitCode === 0 ? EXIT_OK : EXIT_INVALID_ARGS;
      runtime.setExit(mapped);
      throw err;
    });

  registerStudioCommand(program, runtime);
  registerAuditCommand(program, runtime);
  registerFactsCommand(program, runtime);
  registerCompareCommand(program, runtime);
  registerProbeCommand(program, runtime);
  registerPlanCommand(program, runtime);
  registerImpactCommand(program, runtime);
  registerLintCommand(program, runtime);
  registerWriteCommand(program, runtime);
  registerRepurposeCommand(program, runtime);
  registerCardCommand(program, runtime);
  registerExportCommand(program, runtime);
  registerSyncRulesCommand(program, runtime);

  return program;
}

export async function runCli(
  argv: readonly string[] = process.argv,
  deps?: Partial<CliDeps>,
): Promise<number> {
  let exitCode = EXIT_OK;
  const wrappedDeps: Partial<CliDeps> = {
    ...deps,
    exit: (code: number) => {
      exitCode = code;
      if (deps?.exit) {
        deps.exit(code);
      } else {
        process.exitCode = code;
      }
    },
  };

  const program = createCliProgram(wrappedDeps);
  try {
    await program.parseAsync([...argv]);
    return exitCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      const mapped = error.exitCode === 0 ? EXIT_OK : EXIT_INVALID_ARGS;
      exitCode = mapped;
      return mapped;
    }
    const writeErr =
      deps?.stderr ??
      ((chunk: string) => {
        process.stderr.write(chunk);
      });
    writeErr(`Error: ${formatRedactedError(error)}\n`);
    wrappedDeps.exit?.(EXIT_INVALID_ARGS);
    return EXIT_INVALID_ARGS;
  }
}

function isMainEntrypoint(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) {
    return false;
  }
  const modulePath = fileURLToPath(metaUrl);
  try {
    return realpathSync(argv1) === realpathSync(modulePath);
  } catch {
    return path.resolve(argv1) === path.resolve(modulePath);
  }
}

if (isMainEntrypoint(import.meta.url)) {
  void runCli(process.argv);
}
