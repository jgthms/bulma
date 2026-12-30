/**
 * Docs display server: serves docs/_site over HTTP with pretty-permalink
 * handling, correct content types, and (in watch mode) automatic rebuilds
 * plus live reload over Server-Sent Events.
 */

import { existsSync, statSync, watch as fsWatch, type FSWatcher } from "fs";
import { extname, join, normalize, resolve, sep } from "path";
import { buildSite } from "./site.ts";

export interface ServerOptions {
  sourceDir: string;
  destDir: string;
  configFiles?: string[];
  port: number;
  hostname: string;
  /** Public URL used for `site.url` so links point back to this server. */
  url: string;
  watch: boolean;
  open?: boolean;
  log?: (msg: string) => void;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
};

const LIVERELOAD_SCRIPT = `
<script data-jekyll-bun-livereload>
(function () {
  if (!window.EventSource) return;
  var source = new EventSource("/__jekyll_bun/livereload");
  source.addEventListener("reload", function () { window.location.reload(); });
  source.onerror = function () { /* server restarting; the browser retries automatically */ };
})();
</script>
`;

export async function startServer(options: ServerOptions) {
  const log = options.log ?? ((msg: string) => console.log(msg));
  const destDir = resolve(options.destDir);
  const sourceDir = resolve(options.sourceDir);
  let firstBuild = true;
  let building = false;
  let pending = false;

  const rebuild = (): boolean => {
    if (building) {
      pending = true;
      return false;
    }
    building = true;
    try {
      const t0 = performance.now();
      buildSite({
        sourceDir: options.sourceDir,
        destDir: options.destDir,
        configFiles: options.configFiles,
        url: options.url,
        clean: firstBuild,
        log: () => {},
      });
      firstBuild = false;
      log(`Rebuilt in ${(performance.now() - t0).toFixed(0)} ms`);
      return true;
    } catch (e) {
      console.error(`\nRebuild failed: ${(e as Error).message}`);
      return false;
    } finally {
      building = false;
      if (pending) {
        pending = false;
        setTimeout(() => {
          if (rebuild()) notifyReload();
        }, 20);
      }
    }
  };

  // ---- Live reload clients (SSE) ------------------------------------------
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const notifyReload = () => {
    for (const controller of clients) {
      try {
        controller.enqueue(encoder.encode("event: reload\ndata: reload\n\n"));
      } catch {
        clients.delete(controller);
      }
    }
  };

  const t0 = performance.now();
  buildSite({
    sourceDir: options.sourceDir,
    destDir: options.destDir,
    configFiles: options.configFiles,
    url: options.url,
    clean: true,
    log: (msg) => log(msg),
  });
  firstBuild = false;
  void t0;

  const injectReload = (html: string): string => {
    const idx = html.toLowerCase().lastIndexOf("</body>");
    if (idx === -1) return html + LIVERELOAD_SCRIPT;
    return html.slice(0, idx) + LIVERELOAD_SCRIPT + html.slice(idx);
  };

  const safeResolve = (urlPath: string): string | null => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return null;
    }
    if (decoded.includes("\0")) return null;
    const rel = normalize(decoded).replace(/^([/\\])+/, "");
    const full = resolve(destDir, rel);
    if (full !== destDir && !full.startsWith(destDir + sep)) return null;
    return full;
  };

  const notFound = (pathname: string) =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>404 Not Found</title></head><body><h1>404 Not Found</h1><p>The requested URL <code>${escapeHtml(pathname)}</code> was not found on this server.</p></body></html>`,
      { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
    );

  const serveFile = async (filePath: string, method: string, inject: boolean): Promise<Response> => {
    const ext = extname(filePath).toLowerCase();
    const type = MIME[ext] ?? "application/octet-stream";
    const headers: Record<string, string> = {
      "content-type": type,
      "cache-control": "no-cache",
      "access-control-allow-origin": "*",
    };
    if (method === "HEAD") {
      const st = statSync(filePath);
      headers["content-length"] = String(st.size);
      return new Response(null, { status: 200, headers });
    }
    if (inject && (ext === ".html" || ext === ".htm")) {
      const html = await Bun.file(filePath).text();
      return new Response(injectReload(html), { status: 200, headers });
    }
    // Bun.file streams the file with zero copies where possible
    return new Response(Bun.file(filePath), { status: 200, headers });
  };

  const handler = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (pathname === "/__jekyll_bun/livereload") {
      let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controllerRef = controller;
          clients.add(controller);
          controller.enqueue(encoder.encode(": connected\n\n"));
          req.signal.addEventListener("abort", () => {
            if (controllerRef) clients.delete(controllerRef);
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          });
        },
        cancel() {
          if (controllerRef) clients.delete(controllerRef);
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        },
      });
    }

    if (pathname === "/__jekyll_bun/status") {
      return Response.json({ ok: true, watching: options.watch });
    }

    if (methodNotAllowed(req.method)) {
      return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }

    const filePath = safeResolve(pathname);
    if (!filePath) return notFound(pathname);

    // Directory: serve index.html
    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      if (!pathname.endsWith("/")) {
        return Response.redirect(url.origin + pathname + "/" + url.search, 301);
      }
      const index = join(filePath, "index.html");
      if (existsSync(index)) return serveFile(index, req.method, options.watch);
      return notFound(pathname);
    }

    if (existsSync(filePath) && statSync(filePath).isFile()) {
      return serveFile(filePath, req.method, options.watch);
    }

    // Pretty permalink: /documentation/elements/button -> redirect to …/button/
    if (!pathname.endsWith("/")) {
      const pretty = join(filePath, "index.html");
      if (existsSync(pretty)) {
        return Response.redirect(url.origin + pathname + "/" + url.search, 301);
      }
      // /documentation/elements/button/index.html requested directly
    } else {
      const index = join(filePath, "index.html");
      if (existsSync(index)) return serveFile(index, req.method, options.watch);
    }

    return notFound(pathname);
  };

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      port: options.port,
      hostname: options.hostname,
      idleTimeout: 0,
      fetch: handler,
      error(e) {
        console.error("Server error:", e);
        return new Response("Internal Server Error", { status: 500 });
      },
    });
  } catch (e) {
    const msg = (e as Error).message;
    throw new Error(`Could not start the server on ${options.hostname}:${options.port} — ${msg}`);
  }

  log(`Server running at ${options.url} (listening on ${options.hostname}:${server.port})`);

  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (options.watch) {
    const ignored = (file: string | null): boolean => {
      if (!file) return true; // Windows may emit anonymous events for our own _site writes
      const p = file.replace(/\\/g, "/");
      if (p.startsWith("_site/") || p === "_site") return true;
      if (p.startsWith("node_modules/") || p.includes("/node_modules/")) return true;
      if (p.includes("/.git/") || p.startsWith(".git/")) return true;
      if (p.startsWith("cyp/") || p.startsWith("e2e/") || p.startsWith("playwright-report/") || p.startsWith("test-results/")) return true;
      return false;
    };
    try {
      watcher = fsWatch(options.sourceDir, { recursive: true }, (_event, filename) => {
        const name = filename ? filename.toString() : null;
        if (ignored(name)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          log(`Change detected${name ? ` (${name})` : ""}, rebuilding…`);
          if (rebuild()) notifyReload();
        }, 150);
      });
      log("Watching for changes… (Ctrl+C to stop)");
    } catch (e) {
      console.error(`File watching is unavailable: ${(e as Error).message}`);
    }
  }

  if (options.open) {
    openBrowser(options.url);
  }

  return {
    server,
    stop() {
      if (timer) clearTimeout(timer);
      watcher?.close();
      for (const c of clients) {
        try {
          c.close();
        } catch {
          /* noop */
        }
      }
      server.stop(true);
    },
  };
}

function methodNotAllowed(method: string): boolean {
  return method !== "GET" && method !== "HEAD";
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function openBrowser(url: string) {
  try {
    const cmd = process.platform === "win32" ? ["cmd", "/c", "start", "", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
    Bun.spawn(cmd as string[], { stdout: "ignore", stderr: "ignore" });
  } catch {
    /* opening a browser is best-effort */
  }
}