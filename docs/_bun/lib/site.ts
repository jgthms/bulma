/**
 * The Jekyll-compatible site builder: reads the docs/ source tree (pages,
 * posts, layouts, includes, data files and static assets) and writes the
 * generated site to docs/_site.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, copyFileSync, writeFileSync } from "fs";
import { dirname, extname, join, posix, relative, sep } from "path";
import { loadConfig, parseYaml, type SiteConfig } from "./config.ts";
import { parseFrontMatter } from "./frontmatter.ts";
import { Context, Template } from "./liquid.ts";
import { Filters } from "./filters.ts";
import { markdownToHtml } from "./markdown.ts";
import { renderHighlightBlock } from "./highlight.ts";

export interface Doc {
  type: "page" | "post";
  /** Path relative to the source directory, using forward slashes. */
  relPath: string;
  ext: string;
  outputExt: string;
  data: Record<string, any>;
  raw: string;
  content: string;
  output: string;
  url: string;
  /** Destination path relative to the output directory. */
  dest: string;
  /** The object exposed to Liquid as `page` / `post`. */
  liquid: Record<string, any>;
}

export interface BuildOptions {
  sourceDir: string;
  destDir: string;
  configFiles?: string[];
  /** Override `site.url` (used by the dev server so links stay on localhost). */
  url?: string;
  /** Remove and recreate the destination directory before writing (default true). */
  clean?: boolean;
  log?: (message: string) => void;
}

export interface BuildResult {
  config: SiteConfig;
  pages: Doc[];
  posts: Doc[];
  staticFiles: string[];
  durationMs: number;
}

interface Layout {
  name: string;
  data: Record<string, any>;
  body: string;
  template: Template;
}

const MARKDOWN_EXTS = new Set([".md", ".markdown", ".mkdown", ".mkdn", ".mkd"]);
const PAGE_EXTS = new Set([".html", ".htm", ".xml", ".md", ".markdown", ".mkdown", ".mkdn", ".mkd"]);
const HEAD_EXTS = new Set([".html", ".htm", ".xml", ".md", ".markdown"]);

export class Site {
  sourceDir: string;
  destDir: string;
  config: SiteConfig;
  includeDir: string;
  layouts: Map<string, Layout> = new Map();
  includeCache = new Map<string, string | null>();
  templateCache = new Map<string, Template>();
  filters: Filters;
  siteLiquid: Record<string, any> = {};
  pages: Doc[] = [];
  posts: Doc[] = [];
  staticFiles: string[] = [];
  renderOptions: any;
  buildTime: Date;

  constructor(private options: BuildOptions) {
    this.sourceDir = options.sourceDir;
    this.destDir = options.destDir;
    this.includeDir = join(this.sourceDir, "_includes");
    this.config = loadConfig(this.sourceDir, options.configFiles ?? []);
    if (options.url) this.config.url = options.url;
    this.buildTime = new Date();
    this.filters = new Filters({ markdown: (input: string) => markdownToHtml(input) });
    this.renderOptions = {
      highlight: (code: string, lang: string) => renderHighlightBlock(code, lang),
      loadInclude: (name: string) => this.loadInclude(name),
      templateCache: this.templateCache,
    };
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  private loadInclude(name: string): string | null {
    const clean = name.replace(/\\/g, "/").replace(/^\.?\//, "");
    if (this.includeCache.has(clean)) return this.includeCache.get(clean)!;
    const path = join(this.includeDir, clean);
    let source: string | null = null;
    if (existsSync(path) && statSync(path).isFile()) source = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    this.includeCache.set(clean, source);
    return source;
  }

  private loadLayouts() {
    const dir = join(this.sourceDir, "_layouts");
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = entry.name.replace(/\.[^.]+$/, "");
      const raw = readFileSync(join(dir, entry.name), "utf8");
      const fm = parseFrontMatter(raw, `_layouts/${entry.name}`);
      this.layouts.set(name, {
        name,
        data: fm.data,
        body: fm.content,
        template: new Template(fm.content, `_layouts/${entry.name}`),
      });
    }
  }

  private loadData(): Record<string, any> {
    const root = join(this.sourceDir, "_data");
    const result: Record<string, any> = {};
    if (!existsSync(root)) return result;
    const walk = (dir: string, target: Record<string, any>) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name.startsWith("_")) continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!target[entry.name] || typeof target[entry.name] !== "object") target[entry.name] = {};
          walk(full, target[entry.name]);
        } else {
          const ext = extname(entry.name).toLowerCase();
          const key = entry.name.slice(0, -extname(entry.name).length);
          const text = readFileSync(full, "utf8").replace(/^\uFEFF/, "");
          if (ext === ".json") target[key] = JSON.parse(text);
          else if (ext === ".yml" || ext === ".yaml") target[key] = parseYaml(text);
        }
      }
    };
    walk(root, result);
    return result;
  }

  private isExcluded(relPath: string): boolean {
    const exclude = this.config.exclude as string[];
    for (const pattern of exclude) {
      const p = pattern.replace(/^\/+|\/+$/g, "");
      if (p === "" ) continue;
      if (relPath === p || relPath.startsWith(p + "/")) return true;
    }
    return false;
  }

  /** Walk the source tree and classify every file. */
  private discover() {
    const sourceDir = this.sourceDir;
    const pages: Doc[] = [];
    const posts: Doc[] = [];
    const statics: string[] = [];

    const walk = (dir: string, relDir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = entry.name;
        const rel = relDir === "" ? name : `${relDir}/${name}`;
        if (name.startsWith("_") || name.startsWith(".")) continue;
        if (relDir === "" && this.isExcluded(rel)) continue;
        if (relDir === "" && this.isExcluded(name)) continue;
        const full = join(dir, name);
        if (entry.isDirectory()) {
          walk(full, rel);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = extname(name).toLowerCase();
        if (relDir === "_posts" || rel.startsWith("_posts/")) {
          // handled through the dedicated _posts walker below
        }
        if (PAGE_EXTS.has(ext) && HEAD_EXTS.has(ext)) {
          const raw = readFileSync(full, "utf8");
          const fm = parseFrontMatter(raw, rel);
          if (fm.hasFrontMatter) {
            pages.push(this.createDoc("page", rel, ext, fm.data, fm.content));
            continue;
          }
        }
        statics.push(rel);
      }
    };
    walk(sourceDir, "");

    // Posts live in _posts (ignored by the page walker because of the underscore)
    const postsDir = join(sourceDir, "_posts");
    if (existsSync(postsDir)) {
      for (const entry of readdirSync(postsDir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
        const ext = extname(entry.name).toLowerCase();
        if (!MARKDOWN_EXTS.has(ext) && !ext === false && !/^\.(html|htm)$/.test(ext)) continue;
        const rel = `_posts/${entry.name}`;
        const raw = readFileSync(join(postsDir, entry.name), "utf8");
        const fm = parseFrontMatter(raw, rel);
        if (!fm.hasFrontMatter) continue;
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})-(.+)$/.exec(entry.name.slice(0, -extname(entry.name).length));
        if (!dateMatch) continue;
        const date = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
        const slug = dateMatch[4];
        const data = { ...fm.data, date, slug };
        posts.push(this.createDoc("post", rel, ext, data, fm.content));
      }
    }

    posts.sort((a, b) => (b.data.date as Date).getTime() - (a.data.date as Date).getTime());
    pages.sort((a, b) => a.relPath.localeCompare(b.relPath));

    this.pages = pages;
    this.posts = posts;
    this.staticFiles = statics;
  }

  private createDoc(type: "page" | "post", relPath: string, ext: string, data: Record<string, any>, content: string): Doc {
    const outputExt = MARKDOWN_EXTS.has(ext) ? ".html" : ext;
    const doc: Doc = {
      type,
      relPath,
      ext,
      outputExt,
      data,
      raw: content,
      content: "",
      output: "",
      url: "",
      dest: "",
      liquid: {},
    };
    if (type === "post") this.computePostUrl(doc);
    else this.computePageUrl(doc);
    return doc;
  }

  private get permalinkStyle(): string {
    return this.config.permalink || "date";
  }

  private computePageUrl(doc: Doc) {
    const rel = doc.relPath;
    const dir = posix.dirname(rel) === "." ? "" : posix.dirname(rel);
    const base = posix.basename(rel, doc.ext);
    let url: string;
    if (doc.data.permalink) {
      const p = String(doc.data.permalink);
      url = p.startsWith("/") ? p : "/" + p;
    } else if (doc.outputExt === ".html") {
      const style = this.permalinkStyle;
      if (base.toLowerCase() === "index") {
        url = "/" + (dir ? dir + "/" : "");
      } else if (style === "pretty") {
        url = "/" + (dir ? dir + "/" : "") + base + "/";
      } else {
        url = "/" + (dir ? dir + "/" : "") + base + ".html";
      }
    } else {
      url = "/" + rel;
    }
    doc.url = url;
    doc.dest = this.urlToDest(url);
  }

  private computePostUrl(doc: Doc) {
    const date = doc.data.date as Date;
    const yyyy = String(date.getFullYear());
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const cats = Array.isArray(doc.data.categories)
      ? doc.data.categories
      : typeof doc.data.categories === "string"
        ? doc.data.categories.split(/\s+/).filter(Boolean)
        : [];
    const slug = doc.data.slug as string;
    const prefix = (cats.length ? "/" + cats.join("/") : "") + `/${yyyy}/${mm}/${dd}`;
    const id = `${prefix}/${slug}`;
    if (this.permalinkStyle === "pretty") doc.url = id + "/";
    else if (this.permalinkStyle === "date") doc.url = id + ".html";
    else doc.url = id + "/";
    doc.dest = this.urlToDest(doc.url);
    doc.data.id = id;
  }

  private urlToDest(url: string): string {
    const u = url.replace(/^\/+/, "");
    if (u === "" || u.endsWith("/")) return u + "index.html";
    return u;
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  build(): BuildResult {
    const start = performance.now();
    const log = this.options.log ?? (() => {});
    this.loadLayouts();
    const data = this.loadData();
    this.discover();

    for (const post of this.posts) this.pageLiquid(post);
    for (const page of this.pages) this.pageLiquid(page);

    const site = {
      ...this.config,
      url: this.config.url ?? "",
      baseurl: this.config.baseurl ?? "",
      time: this.buildTime,
      data,
      posts: this.posts.map((p) => p.liquid),
      pages: this.pages.map((p) => p.liquid),
      static_files: this.staticFiles.map((rel) => ({ path: "/" + rel })),
      collections: {},
      documents: [],
    };
    this.siteLiquid = site;

    // Post Liquid objects need their rendered content / excerpt first.
    for (const post of this.posts) {
      this.renderPostContent(post);
    }

    for (const page of this.pages) {
      this.renderPage(page);
    }
    for (const post of this.posts) {
      this.renderWithLayouts(post, post.liquid);
    }

    // Write output
    if (this.options.clean !== false) {
      rmSync(this.destDir, { recursive: true, force: true });
    }
    mkdirSync(this.destDir, { recursive: true });
    const outputs: [string, string | Uint8Array | Buffer | ArrayBuffer][] = [];
    for (const page of this.pages) outputs.push([page.dest, page.output]);
    for (const post of this.posts) outputs.push([post.dest, post.output]);

    for (const [dest, content] of outputs) {
      const full = join(this.destDir, dest);
      mkdirSync(dirname(full), { recursive: true });
      if (typeof content === "string") writeFileSync(full, content);
      else writeFileSync(full, content as any);
    }
    let copied = 0;
    const incremental = this.options.clean === false;
    for (const rel of this.staticFiles) {
      const src = join(this.sourceDir, rel);
      const dest = join(this.destDir, rel);
      if (incremental && existsSync(dest)) {
        const s = statSync(src);
        const d = statSync(dest);
        if (s.size === d.size && Math.floor(d.mtimeMs) >= Math.floor(s.mtimeMs)) continue;
      }
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      copied++;
    }
    const durationMs = performance.now() - start;
    log(`Built ${this.pages.length} pages, ${this.posts.length} posts and ${copied} static files in ${durationMs.toFixed(0)} ms`);
    return { config: this.config, pages: this.pages, posts: this.posts, staticFiles: this.staticFiles, durationMs };
  }

  private basePayload(doc: Doc): Record<string, any> {
    return {
      site: this.siteLiquid,
      page: doc.liquid,
      layout: {},
      content: doc.raw,
      paginator: undefined,
      jekyll: { environment: "production", version: "bun-jekyll" },
    };
  }

  private pageLiquid(doc: Doc): Record<string, any> {
    const rel = doc.relPath;
    const obj: Record<string, any> = {
      ...doc.data,
      url: doc.url,
      path: rel,
      relative_path: rel,
      name: posix.basename(rel),
      dir: posix.dirname("/" + rel),
      ext: doc.ext,
      output_ext: doc.outputExt,
    };
    if (doc.type === "post") {
      const slug = doc.data.slug;
      obj.id = doc.data.id;
      obj.url = doc.url;
      obj.date = doc.data.date;
      obj.slug = slug;
      obj.categories = doc.data.categories ?? [];
      obj.tags = doc.data.tags ?? [];
      obj.collection = "posts";
      obj.content = "";
      obj.excerpt = "";
    }
    doc.liquid = obj;
    return obj;
  }

  private postLiquid(post: Doc): Record<string, any> {
    return post.liquid;
  }

  private renderLiquid(source: string, doc: Doc, file: string): string {
    const template = new Template(source, file);
    const ctx = new Context(this.basePayload(doc), this.filters, this.renderOptions, doc.relPath);
    return template.render(ctx);
  }

  private convert(doc: Doc, text: string): string {
    if (MARKDOWN_EXTS.has(doc.ext)) return markdownToHtml(text);
    return text;
  }

  /** Render post body + excerpt so `post.content` and `post.excerpt` are available. */
  private renderPostContent(post: Doc) {
    const liquid = post.liquid;
    // content
    const rendered = this.renderLiquid(post.raw, post, post.relPath);
    post.content = this.convert(post, rendered);
    liquid.content = post.content;
    // excerpt: first paragraph of the source
    const sep = typeof this.config.excerpt_separator === "string" ? this.config.excerpt_separator : "\n\n";
    let source = post.raw.replace(/^\s*\n/, "");
    const idx = source.indexOf(sep);
    if (idx !== -1) source = source.slice(0, idx);
    let excerpt = "";
    if (source.trim() !== "") {
      const exRendered = this.renderLiquid(source, post, post.relPath + " (excerpt)");
      excerpt = this.convert(post, exRendered);
    }
    liquid.excerpt = excerpt;
    post.data.excerpt = excerpt;
    // page drop also exposes excerpt for posts
    post.liquid.excerpt = excerpt;
  }

  private renderPage(page: Doc) {
    const liquid = page.liquid;
    const rendered = this.renderLiquid(page.raw, page, page.relPath);
    page.content = this.convert(page, rendered);
    page.output = page.content;
    liquid.content = page.content;
    this.renderWithLayouts(page, liquid);
  }

  private renderWithLayouts(doc: Doc, liquidPage: Record<string, any>) {
    let inner = doc.content;
    let layoutName: string | undefined = doc.data.layout;
    let guard = 0;
    while (layoutName) {
      if (++guard > 20) throw new Error(`Layout loop detected in ${doc.relPath}`);
      const layout = this.layouts.get(layoutName);
      if (!layout) throw new Error(`Layout "${layoutName}" requested by ${doc.relPath} does not exist`);
      const payload: Record<string, any> = {
        site: this.siteLiquid,
        page: liquidPage,
        layout: layout.data,
        content: inner,
        paginator: undefined,
      };
      const ctx = new Context(payload, this.filters, this.renderOptions, layout.name);
      inner = layout.template.render(ctx);
      layoutName = layout.data.layout;
    }
    doc.output = inner;
    liquidPage.content = doc.content;
    if (doc.type === "post") doc.liquid.output = inner;
  }
}

/** Build the docs site once. */
export function buildSite(options: BuildOptions): BuildResult {
  const site = new Site(options);
  return site.build();
}

export function toPosix(p: string): string {
  return p.split(sep).join("/");
}

export function relativePosix(from: string, to: string): string {
  return relative(from, to).split(sep).join("/");
}