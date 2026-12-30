/**
 * Markdown → HTML converter compatible with Jekyll's kramdown (GFM input)
 * + Rouge setup used by the Bulma docs:
 *   - `# headings` get auto ids
 *   - inline code becomes `<code class="language-plaintext highlighter-rouge">`
 *   - fenced code becomes `<div class="language-x highlighter-rouge">…`
 *   - smart quotes and typographic symbols (`...` → …)
 *   - raw HTML blocks are passed through untouched
 */

import { highlightCode, normalizeLang } from "./highlight.ts";

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "base",
  "basefont",
  "blockquote",
  "body",
  "caption",
  "center",
  "col",
  "colgroup",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "frame",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hr",
  "html",
  "iframe",
  "legend",
  "li",
  "link",
  "main",
  "menu",
  "menuitem",
  "nav",
  "noframes",
  "ol",
  "optgroup",
  "option",
  "p",
  "param",
  "pre",
  "script",
  "section",
  "source",
  "style",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "track",
  "ul",
  "video",
  "audio",
  "canvas",
  "svg",
]);

export interface MarkdownOptions {
  /** Apply kramdown smart typography (quotes, ellipsis, dashes). Default true. */
  typography?: boolean;
}

export function markdownToHtml(source: string, options: MarkdownOptions = {}): string {
  const typography = options.typography !== false;
  const text = source.replace(/\r\n?/g, "\n");
  const blocks = parseBlocks(text.split("\n"), typography);
  const body = blocks.filter((b) => b !== "").join("\n\n");
  return body === "" ? "" : body + "\n";
}

// ---------------------------------------------------------------------------
// Block parsing
// ---------------------------------------------------------------------------

function parseBlocks(lines: string[], typography: boolean): string[] {
  const out: string[] = [];
  let i = 0;
  const n = lines.length;

  while (i < n) {
    const line = lines[i];

    // Blank lines are separators
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/.exec(line);
    if (fence) {
      const marker = fence[2][0];
      const markerLen = fence[2].length;
      const lang = fence[3] || "";
      const codeLines: string[] = [];
      i++;
      while (i < n) {
        const close = new RegExp(`^ {0,3}${marker}{${markerLen},}\\s*$`).exec(lines[i]);
        if (close) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      out.push(fencedCode(codeLines.join("\n"), lang));
      continue;
    }

    // Indented code block (4 spaces)
    if (/^( {4}|\t)/.test(line) && !isListContinuationContext(lines, i)) {
      const codeLines: string[] = [];
      while (i < n && (/^( {4}|\t)/.test(lines[i]) || /^\s*$/.test(lines[i]))) {
        if (/^\s*$/.test(lines[i])) {
          // only keep blank lines if the code continues afterwards
          let j = i;
          while (j < n && /^\s*$/.test(lines[j])) j++;
          if (j < n && /^( {4}|\t)/.test(lines[j])) {
            codeLines.push("");
            i++;
            continue;
          }
          break;
        }
        codeLines.push(lines[i].replace(/^( {4}|\t)/, ""));
        i++;
      }
      const code = codeLines.join("\n") + "\n";
      out.push(`<pre class="highlight"><code>${code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code></pre>`);
      continue;
    }

    // ATX heading
    const atx = /^( {0,3})(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (atx) {
      const level = atx[2].length;
      const raw = atx[3];
      const inline = renderInline(raw, typography);
      const id = generateId(stripTags(inline));
      out.push(`<h${level} id="${id}">${inline}</h${level}>`);
      i++;
      continue;
    }

    // Setext heading
    if (i + 1 < n && /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1]) && !/^\s*$/.test(line) && !/^( {0,3})/.test(line) === false) {
      const underline = lines[i + 1].trim();
      if ((underline[0] === "=" || underline[0] === "-") && !/^[*-]\s/.test(line) && !/^\s*(>|#|`{3}|<)/.test(line)) {
        const level = underline[0] === "=" ? 1 : 2;
        const inline = renderInline(line.trim(), typography);
        const id = generateId(stripTags(inline));
        out.push(`<h${level} id="${id}">${inline}</h${level}>`);
        i += 2;
        continue;
      }
    }

    // Thematic break
    if (/^ {0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // Blockquote
    if (/^ {0,3}>/.test(line)) {
      const inner: string[] = [];
      while (i < n && /^ {0,3}>/.test(lines[i])) {
        inner.push(lines[i].replace(/^ {0,3}> ?/, ""));
        i++;
      }
      const innerBlocks = parseBlocks(inner, typography).filter((b) => b !== "");
      const content = innerBlocks.join("\n\n").split("\n").map((l) => (l ? "  " + l : l)).join("\n");
      out.push(`<blockquote>\n${content}\n</blockquote>`);
      continue;
    }

    // Raw HTML block
    if (isHtmlBlockStart(line)) {
      const res = consumeHtmlBlock(lines, i);
      if (res) {
        out.push(res.html);
        i = res.next;
        continue;
      }
    }

    // List
    const listMatch = matchListMarker(line);
    if (listMatch) {
      const res = consumeList(lines, i, typography);
      out.push(res.html);
      i = res.next;
      continue;
    }

    // GFM table
    if (line.includes("|") && i + 1 < n && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const res = consumeTable(lines, i, typography);
      out.push(res.html);
      i = res.next;
      continue;
    }

    // Paragraph: gather until a blank line or another block starter
    const para: string[] = [];
    while (i < n && !/^\s*$/.test(lines[i])) {
      const l = lines[i];
      if (para.length > 0 && isBlockStart(lines, i)) break;
      para.push(l);
      i++;
    }
    out.push(`<p>${renderInline(para.join("\n").trim(), typography)}</p>`);
  }
  return out;
}

function isListContinuationContext(_lines: string[], _i: number): boolean {
  return false;
}

function isBlockStart(lines: string[], i: number): boolean {
  const line = lines[i];
  if (/^ {0,3}(`{3,}|~{3,})/.test(line)) return true;
  if (/^ {0,3}#{1,6}\s/.test(line)) return true;
  if (/^ {0,3}>/.test(line)) return true;
  if (/^ {0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) return true;
  if (matchListMarker(line)) return true;
  if (isHtmlBlockStart(line)) return true;
  return false;
}

function fencedCode(code: string, lang: string): string {
  const l = normalizeLang(lang);
  const content = code === "" ? "" : code + "\n";
  return `<div class="language-${l} highlighter-rouge"><div class="highlight"><pre class="highlight"><code>${highlightCode(content, l)}</code></pre></div></div>`;
}

// ---------------------------------------------------------------------------
// Raw HTML blocks
// ---------------------------------------------------------------------------

function isHtmlBlockStart(line: string): boolean {
  if (!/^ {0,3}</.test(line)) return false;
  const trimmed = line.trimStart();
  if (/^<!--/.test(trimmed)) return true;
  if (/^<![A-Za-z]/.test(trimmed)) return true;
  if (/^<\?/.test(trimmed)) return true;
  const m = /^<\/?([A-Za-z][\w:-]*)/.exec(trimmed);
  if (!m) return false;
  return BLOCK_TAGS.has(m[1].toLowerCase());
}

function consumeHtmlBlock(lines: string[], start: number): { html: string; next: number } | null {
  const first = lines[start];
  const trimmed = first.trimStart();
  const n = lines.length;

  // Comments
  if (trimmed.startsWith("<!--")) {
    let j = start;
    while (j < n && !lines[j].includes("-->")) j++;
    if (j >= n) return { html: lines.slice(start).join("\n"), next: n };
    return { html: lines.slice(start, j + 1).join("\n"), next: j + 1 };
  }

  const m = /^<([A-Za-z][\w:-]*)/.exec(trimmed);
  if (!m) {
    // <!DOCTYPE ...> or <?...?>
    let j = start;
    while (j < n && !lines[j].includes(">")) j++;
    return { html: lines.slice(start, Math.min(j + 1, n)).join("\n"), next: Math.min(j + 1, n) };
  }
  const tag = m[1].toLowerCase();
  // void or self-closing tag: single line
  if (/\/>\s*$/.test(trimmed) || /^<(hr|br|img|input|meta|link|base|col|source|track|area|embed|param|wbr)\b/i.test(trimmed)) {
    return { html: first, next: start + 1 };
  }

  let depth = 0;
  let j = start;
  const openRe = new RegExp(`<${tag}(?=[\\s>/])`, "gi");
  const closeRe = new RegExp(`</${tag}\\s*>`, "gi");
  for (; j < n; j++) {
    const l = lines[j];
    const opens = (l.match(openRe) || []).length;
    const closes = (l.match(closeRe) || []).length;
    depth += opens - closes;
    if (depth <= 0 && j > start) {
      return { html: lines.slice(start, j + 1).join("\n"), next: j + 1 };
    }
    if (depth <= 0 && j === start && closes > 0) {
      return { html: first, next: start + 1 };
    }
  }
  // Unclosed block: take until the first blank line
  let k = start + 1;
  while (k < n && !/^\s*$/.test(lines[k])) k++;
  return { html: lines.slice(start, k).join("\n"), next: k };
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

interface ListMarker {
  indent: number;
  ordered: boolean;
  marker: string;
  contentStart: number;
  content: string;
}

function matchListMarker(line: string): ListMarker | null {
  const m = /^( *)([*+-]|\d{1,9}[.)])( +)([\s\S]*)$/.exec(line);
  if (!m) return null;
  const content = m[4];
  return {
    indent: m[1].length,
    ordered: /\d/.test(m[2]),
    marker: m[2],
    contentStart: m[0].length - content.length,
    content,
  };
}

function consumeList(lines: string[], start: number, typography: boolean): { html: string; next: number } {
  const first = matchListMarker(lines[start])!;
  const baseIndent = first.indent;
  const ordered = first.ordered;
  const startNumber = ordered ? parseInt(first.marker, 10) : 1;
  const items: { lines: string[]; loose: boolean }[] = [];
  let loose = false;
  let i = start;
  const n = lines.length;

  while (i < n) {
    const mk = matchListMarker(lines[i]);
    if (!mk || mk.indent !== baseIndent || mk.ordered !== ordered) break;
    const itemLines: string[] = [mk.content];
    const contentIndent = mk.contentStart;
    i++;
    let sawBlank = false;
    while (i < n) {
      const l = lines[i];
      if (/^\s*$/.test(l)) {
        // Look ahead: does the item continue?
        let j = i;
        while (j < n && /^\s*$/.test(lines[j])) j++;
        if (j >= n) {
          i = j;
          break;
        }
        const nextMk = matchListMarker(lines[j]);
        const nextIndent = lines[j].length - lines[j].trimStart().length;
        if (nextMk && nextMk.indent === baseIndent) {
          // next item of this list
          loose = true;
          i = j;
          break;
        }
        if (nextIndent > baseIndent) {
          sawBlank = true;
          loose = true;
          itemLines.push("");
          i = j;
          continue;
        }
        i = j;
        break;
      }
      const indent = l.length - l.trimStart().length;
      if (indent > baseIndent) {
        // continuation (possibly nested list): strip the content indentation
        const strip = Math.min(indent, contentIndent);
        itemLines.push(l.slice(strip));
        i++;
        continue;
      }
      // lazy continuation line
      if (!matchListMarker(l) && !isBlockStart(lines, i)) {
        itemLines.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    items.push({ lines: itemLines, loose: sawBlank });
  }

  const tag = ordered ? "ol" : "ul";
  const parts: string[] = [];
  for (const item of items) {
    const blocks = parseBlocks(item.lines, typography).filter((b) => b !== "");
    let inner: string;
    if (!loose && blocks.length === 1 && blocks[0].startsWith("<p>") && blocks[0].endsWith("</p>")) {
      inner = blocks[0].slice(3, -4);
      parts.push(`  <li>${inner}</li>`);
    } else if (blocks.length === 1 && blocks[0].startsWith("<p>")) {
      inner = blocks[0].slice(3, -4);
      parts.push(item.loose ? `  <li>${blocks[0]}</li>` : `  <li>${inner}</li>`);
    } else {
      const joined = blocks.join("\n\n");
      const formatted = joined
        .split("\n")
        .map((l) => (l === "" ? "" : "  " + l))
        .join("\n");
      parts.push(`  <li>\n${formatted}\n  </li>`);
    }
  }
  const startAttr = ordered && startNumber !== 1 ? ` start="${startNumber}"` : "";
  return { html: `<${tag}${startAttr}>\n${parts.join("\n")}\n</${tag}>`, next: i };
}

// ---------------------------------------------------------------------------
// Tables (GFM)
// ---------------------------------------------------------------------------

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

function consumeTable(lines: string[], start: number, typography: boolean): { html: string; next: number } {
  const header = splitTableRow(lines[start]);
  const aligns = splitTableRow(lines[start + 1]).map((c) => {
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    if (left && right) return ' style="text-align: center"';
    if (right) return ' style="text-align: right"';
    if (left) return ' style="text-align: left"';
    return "";
  });
  const rows: string[][] = [];
  let i = start + 2;
  while (i < lines.length && lines[i].includes("|") && !/^\s*$/.test(lines[i])) {
    rows.push(splitTableRow(lines[i]));
    i++;
  }
  const head = header.map((c, idx) => `      <th${aligns[idx] ?? ""}>${renderInline(c, typography)}</th>`).join("\n");
  const body = rows
    .map((r) => "    <tr>\n" + r.map((c, idx) => `      <td${aligns[idx] ?? ""}>${renderInline(c, typography)}</td>`).join("\n") + "\n    </tr>")
    .join("\n");
  const html = `<table>\n  <thead>\n    <tr>\n${head}\n    </tr>\n  </thead>\n  <tbody>\n${body}\n  </tbody>\n</table>`;
  return { html, next: i };
}

// ---------------------------------------------------------------------------
// Inline rendering
// ---------------------------------------------------------------------------

function escapeHtmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderInline(text: string, typography = true): string {
  const out: string[] = [];
  let plain = "";
  let prevChar = "\n";

  const flushPlain = () => {
    if (plain === "") return;
    out.push(typography ? smartypants(plain, prevChar) : plain.replace(/&(?![\w#]+;)/g, "&amp;"));
    // track the last visible character for quote context
    const last = plain[plain.length - 1];
    prevChar = last;
    plain = "";
  };

  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    const rest = text.slice(i);

    // Backslash escape
    if (ch === "\\" && i + 1 < n && /[\\`*_{}\[\]()#+\-.!>~|"']/.test(text[i + 1])) {
      flushPlain();
      plain += text[i + 1];
      i += 2;
      continue;
    }

    // Code span
    if (ch === "`") {
      const run = /^`+/.exec(rest)![0];
      const closeIdx = findClosingBackticks(text, i + run.length, run.length);
      if (closeIdx !== -1) {
        flushPlain();
        let code = text.slice(i + run.length, closeIdx);
        code = code.replace(/\n/g, " ");
        if (code.length > 1 && code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        out.push(`<code class="language-plaintext highlighter-rouge">${escapeHtmlText(code)}</code>`);
        prevChar = "`";
        i = closeIdx + run.length;
        continue;
      }
      plain += run;
      i += run.length;
      continue;
    }

    // Inline HTML tag / comment / autolink
    if (ch === "<") {
      const comment = /^<!--[\s\S]*?-->/.exec(rest);
      if (comment) {
        flushPlain();
        out.push(comment[0]);
        prevChar = ">";
        i += comment[0].length;
        continue;
      }
      const auto = /^<((?:https?|mailto|ftp):[^>\s]+)>/.exec(rest);
      if (auto) {
        flushPlain();
        const url = auto[1];
        const label = url.startsWith("mailto:") ? url.slice(7) : url;
        out.push(`<a href="${escapeAttr(url)}">${escapeHtmlText(label)}</a>`);
        i += auto[0].length;
        prevChar = "a";
        continue;
      }
      const tag = /^<\/?[A-Za-z][\w:-]*(?:\s+[^<>]*?)?\/?>/.exec(rest);
      if (tag) {
        flushPlain();
        out.push(tag[0]);
        prevChar = ">";
        i += tag[0].length;
        continue;
      }
    }

    // Image
    if (ch === "!" && text[i + 1] === "[") {
      const m = matchLink(text, i + 1);
      if (m) {
        flushPlain();
        const titleAttr = m.title !== null ? ` title="${escapeAttr(m.title)}"` : "";
        out.push(`<img src="${escapeAttr(m.url)}" alt="${escapeAttr(m.label)}"${titleAttr} />`);
        i = m.end;
        prevChar = "g";
        continue;
      }
    }

    // Link
    if (ch === "[") {
      const m = matchLink(text, i);
      if (m) {
        flushPlain();
        const titleAttr = m.title !== null ? ` title="${escapeAttr(m.title)}"` : "";
        out.push(`<a href="${escapeAttr(m.url)}"${titleAttr}>${renderInline(m.label, typography)}</a>`);
        i = m.end;
        prevChar = "a";
        continue;
      }
    }

    // Strong / emphasis
    if (ch === "*" || ch === "_") {
      const double = text.startsWith(ch + ch, i);
      const isWordCharBefore = /[\p{L}\p{N}]/u.test(prevChar);
      if (ch === "_" && isWordCharBefore) {
        plain += ch;
        i++;
        continue;
      }
      const marker = double ? ch + ch : ch;
      // find closing marker not preceded by whitespace
      const close = findEmphasisClose(text, i + marker.length, marker);
      if (close !== -1 && close > i + marker.length) {
        const innerText = text.slice(i + marker.length, close);
        if (innerText.trim() !== "" && !/^\s/.test(innerText)) {
          flushPlain();
          const inner = renderInline(innerText, typography);
          out.push(double ? `<strong>${inner}</strong>` : `<em>${inner}</em>`);
          prevChar = "x";
          i = close + marker.length;
          continue;
        }
      }
    }

    // Strikethrough ~~text~~
    if (ch === "~" && text[i + 1] === "~") {
      const close = text.indexOf("~~", i + 2);
      if (close !== -1) {
        flushPlain();
        out.push(`<del>${renderInline(text.slice(i + 2, close), typography)}</del>`);
        i = close + 2;
        prevChar = "x";
        continue;
      }
    }

    plain += ch;
    i++;
  }
  flushPlain();
  return out.join("");
}

function findClosingBackticks(text: string, from: number, len: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "`") {
      let run = 0;
      while (text[i + run] === "`") run++;
      if (run === len) return i;
      i += run;
    } else i++;
  }
  return -1;
}

function findEmphasisClose(text: string, from: number, marker: string): number {
  let i = from;
  const markerChar = marker[0];
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      // skip code spans
      const run = /^`+/.exec(text.slice(i))![0];
      const close = findClosingBackticks(text, i + run.length, run.length);
      if (close !== -1) {
        i = close + run.length;
        continue;
      }
    }
    if (ch === markerChar) {
      if (marker.length === 2) {
        if (text.startsWith(marker, i)) {
          // must not be preceded by whitespace and must not be part of a longer run (***)
          if (!/\s/.test(text[i - 1]) && text[i + 2] !== markerChar) return i;
          i += 2;
          continue;
        }
      } else {
        if (!text.startsWith(markerChar + markerChar, i) && !/\s/.test(text[i - 1])) return i;
      }
    }
    i++;
  }
  return -1;
}

interface LinkMatch {
  label: string;
  url: string;
  title: string | null;
  end: number;
}

function matchLink(text: string, start: number): LinkMatch | null {
  // text[start] === '['
  let depth = 0;
  let i = start;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0 || text[i + 1] !== "(") return null;
  const label = text.slice(start + 1, i);
  let j = i + 2;
  // URL possibly wrapped in <>
  let url = "";
  if (text[j] === "<") {
    const end = text.indexOf(">", j);
    if (end === -1) return null;
    url = text.slice(j + 1, end);
    j = end + 1;
  } else {
    let parens = 0;
    while (j < text.length) {
      const ch = text[j];
      if (ch === "\\" && j + 1 < text.length) {
        url += text[j + 1];
        j += 2;
        continue;
      }
      if (/\s/.test(ch)) break;
      if (ch === "(") parens++;
      if (ch === ")") {
        if (parens === 0) break;
        parens--;
      }
      url += ch;
      j++;
    }
  }
  while (j < text.length && /\s/.test(text[j])) j++;
  let title: string | null = null;
  if (text[j] === '"' || text[j] === "'") {
    const q = text[j];
    const end = text.indexOf(q, j + 1);
    if (end === -1) return null;
    title = text.slice(j + 1, end);
    j = end + 1;
    while (j < text.length && /\s/.test(text[j])) j++;
  }
  if (text[j] !== ")") return null;
  return { label, url, title, end: j + 1 };
}

// ---------------------------------------------------------------------------
// Smart typography (kramdown-like)
// ---------------------------------------------------------------------------

function smartypants(s: string, prevBefore: string): string {
  let out = "";
  let prev = prevBefore;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" || ch === '"') {
      const next = s[i + 1] ?? "";
      const prevIsSpace = /^[\s([{<—–]$/.test(prev) || prev === "\n";
      const nextIsSpace = /^[\s)\]}>.,;:!?—–]$/.test(next) || next === "";
      if (ch === "'") {
        if (prevIsSpace && !nextIsSpace) out += "\u2018";
        else out += "\u2019";
      } else {
        if (prevIsSpace || (prev === "" && !nextIsSpace)) out += "\u201c";
        else if (nextIsSpace) out += "\u201d";
        else out += "\u201d";
      }
      prev = ch;
      continue;
    }
    if (ch === "." && s.startsWith("...", i)) {
      out += "\u2026";
      prev = "\u2026";
      i += 2;
      continue;
    }
    if (ch === "-" && s.startsWith("---", i)) {
      out += "\u2014";
      prev = "\u2014";
      i += 2;
      continue;
    }
    if (ch === "-" && s.startsWith("--", i)) {
      out += "\u2013";
      prev = "\u2013";
      i++;
      continue;
    }
    out += ch;
    prev = ch;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

function generateId(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/\s+/g, "-");
}