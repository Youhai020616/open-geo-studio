import fs from "node:fs";
import path from "node:path";

const WEB_DIST_DIR = path.resolve(process.cwd(), "dist/web");

const SECRET_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  {
    name: "Server secret env reference",
    regex:
      /\b(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|OPENROUTER_API_KEY|DATAFORSEO_LOGIN|DATAFORSEO_PASSWORD|DATAFORSEO|FIRECRAWL_API_KEY|FIRECRAWL|DATABASE_URL|FREEPOST_API_KEY|OPEN_GEO_ACCESS_TOKEN)\b/,
  },
  {
    name: "Google API key literal",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    name: "OpenAI / Anthropic key literal",
    regex: /\bsk-(?:proj|ant)-[A-Za-z0-9_-]{20,}\b/,
  },
  {
    name: "Freepost key literal",
    regex: /\bfp_(?:live|test)_[A-Za-z0-9_-]{16,}\b/,
  },
  {
    name: "Database connection string",
    regex: /\bpostgres(?:ql)?:\/\/[^\s"'`]+/,
  },
];

const TEXT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".html", ".css", ".map"]);

function walkFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function main(): void {
  if (!fs.existsSync(WEB_DIST_DIR)) {
    console.log("dist/web does not exist yet; skipping web bundle secret scan.");
    return;
  }

  const violations: string[] = [];
  for (const filePath of walkFiles(WEB_DIST_DIR)) {
    if (!TEXT_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
      continue;
    }
    const content = fs.readFileSync(filePath, "utf8");
    for (const { name, regex } of SECRET_PATTERNS) {
      const match = content.match(regex);
      if (match) {
        const rel = path.relative(process.cwd(), filePath);
        violations.push(`${rel}: matched ${name} (${match[0]})`);
      }
    }
  }

  if (violations.length > 0) {
    console.error("ERROR: Secret or server env reference leaked into dist/web:");
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log("OK: dist/web passed zero-secret bundle check.");
}

main();
