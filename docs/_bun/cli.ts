#!/usr/bin/env bun
/**
 * jekyll-bun CLI — builds and serves the Bulma documentation with Bun.
 *
 *   bun _bun/cli.ts build [--url URL] [--config _config.yml,_config.local.yml]
 *   bun _bun/cli.ts serve [--port 4000] [--host 0.0.0.0] [--no-watch] [--open]
 *   bun _bun/cli.ts clean
 */

import { join, resolve } from "path";
import { buildSite } from "./lib/site.ts";
import { startServer } from "./lib/server.ts";

const DEFAULT_PORT = 4000;

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--") && ["port", "host", "url", "source", "dest", "config"].includes(key)) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const command = positional[0] ?? "build";

const docsDir = resolve(import.meta.dir, "..");
const sourceDir = resolve(String(flags.source ?? docsDir));
const destDir = resolve(String(flags.dest ?? join(sourceDir, "_site")));
const configFiles = typeof flags.config === "string" ? flags.config.split(",").map((s) => s.trim()).filter(Boolean) : [];

if (command === "build") {
  try {
    buildSite({
      sourceDir,
      destDir,
      configFiles,
      url: typeof flags.url === "string" ? flags.url : undefined,
      log: (msg) => console.log(msg),
    });
  } catch (e) {
    console.error(`\nBuild failed: ${(e as Error).message}`);
    if (process.env.DEBUG) console.error(e);
    process.exit(1);
  }
} else if (command === "serve") {
  const port = Number(flags.port ?? process.env.PORT ?? DEFAULT_PORT);
  const hostname = String(flags.host ?? "0.0.0.0");
  const publicUrl = typeof flags.url === "string" ? flags.url : `http://localhost:${port}`;
  try {
    await startServer({
      sourceDir,
      destDir,
      configFiles,
      port,
      hostname,
      url: publicUrl,
      watch: flags.watch !== false && flags["no-watch"] !== true,
      open: flags.open === true,
      log: (msg) => console.log(msg),
    });
  } catch (e) {
    console.error(`\nServe failed: ${(e as Error).message}`);
    if (process.env.DEBUG) console.error(e);
    process.exit(1);
  }
} else if (command === "clean") {
  const { rmSync } = await import("fs");
  rmSync(destDir, { recursive: true, force: true });
  console.log(`Removed ${destDir}`);
} else {
  console.error(`Unknown command "${command}". Expected build, serve or clean.`);
  process.exit(1);
}