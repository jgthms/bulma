/**
 * Syntax highlighter that produces Rouge-compatible markup.
 *
 * The docs were originally built with Jekyll + Rouge. The stylesheet
 * (`_sass/docs/highlight.scss`) colours Rouge's short token classes
 * (`.k`, `.nt`, `.s2`, …), so this module tokenises source code into the
 * same class names. It is not a port of Rouge: it is a purpose-built
 * highlighter covering the languages used across the docs (html, css,
 * scss, sass, javascript, bash, json and plain text).
 */

type Tok = [cls: string, text: string];

class TokenSink {
  toks: Tok[] = [];
  push(cls: string, text: string) {
    if (text === "") return;
    const last = this.toks[this.toks.length - 1];
    if (last && last[0] === cls) last[1] += text;
    else this.toks.push([cls, text]);
  }
}

export function escapeCode(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderTokens(toks: Tok[]): string {
  let out = "";
  for (const [cls, text] of toks) {
    if (cls === "") out += escapeCode(text);
    else out += `<span class="${cls}">${escapeCode(text)}</span>`;
  }
  return out;
}

const LANG_ALIASES: Record<string, string> = {
  html: "html",
  htm: "html",
  xml: "html",
  css: "css",
  scss: "scss",
  sass: "sass",
  js: "javascript",
  javascript: "javascript",
  json: "json",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  plaintext: "plaintext",
  text: "plaintext",
  txt: "plaintext",
  "": "plaintext",
};

export function normalizeLang(lang: string): string {
  return LANG_ALIASES[(lang || "").toLowerCase()] ?? "plaintext";
}

export function tokenizeCode(code: string, lang: string): Tok[] {
  const l = normalizeLang(lang);
  switch (l) {
    case "html":
      return htmlLexer(code);
    case "css":
      return cssLexer(code);
    case "scss":
      return scssLexer(code, false);
    case "sass":
      return scssLexer(code, true);
    case "javascript":
      return jsLexer(code);
    case "json":
      return jsonLexer(code);
    case "bash":
      return bashLexer(code);
    default: {
      const sink = new TokenSink();
      sink.push("", code);
      return sink.toks;
    }
  }
}

/** Highlight given code, returning only the inner HTML (`<span>` tokens). */
export function highlightCode(code: string, lang: string): string {
  return renderTokens(tokenizeCode(code, lang));
}

/** Equivalent of Jekyll's `{% highlight lang %}...{% endhighlight %}` output. */
export function renderHighlightBlock(code: string, lang: string): string {
  const clean = code.replace(/^\s+|\s+$/g, "");
  const l = normalizeLang(lang);
  return `<figure class="highlight"><pre><code class="language-${l}" data-lang="${l}">${highlightCode(clean, l)}</code></pre></figure>`;
}

/** Equivalent of kramdown + Rouge output for a fenced code block in Markdown. */
export function renderKramdownCodeBlock(code: string, lang: string): string {
  const l = normalizeLang(lang);
  const text = code.endsWith("\n") ? code : code + "\n";
  return `<div class="language-${l} highlighter-rouge"><div class="highlight"><pre class="highlight"><code>${highlightCode(text, l)}</code></pre></div></div>\n`;
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

function htmlLexer(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  while (i < n) {
    if (code.startsWith("<!--", i)) {
      let end = code.indexOf("-->", i + 4);
      end = end === -1 ? n : end + 3;
      sink.push("c", code.slice(i, end));
      i = end;
    } else if (/^<!doctype/i.test(code.slice(i, i + 9))) {
      let end = code.indexOf(">", i);
      end = end === -1 ? n : end + 1;
      sink.push("cp", code.slice(i, end));
      i = end;
    } else if (code.startsWith("<![CDATA[", i)) {
      let end = code.indexOf("]]>", i);
      end = end === -1 ? n : end + 3;
      sink.push("cp", code.slice(i, end));
      i = end;
    } else if (code.startsWith("<?", i)) {
      let end = code.indexOf("?>", i);
      end = end === -1 ? n : end + 2;
      sink.push("cp", code.slice(i, end));
      i = end;
    } else if (code[i] === "<" && code[i + 1] === "/" && /[A-Za-z]/.test(code[i + 2] ?? "")) {
      const m = /^<\/\s*[\w:.-]+\s*>/.exec(code.slice(i));
      if (m) {
        sink.push("nt", m[0]);
        i += m[0].length;
      } else {
        sink.push("nt", "<");
        i++;
      }
    } else if (code[i] === "<" && /[A-Za-z]/.test(code[i + 1] ?? "")) {
      i = htmlOpenTag(code, i, sink);
    } else {
      // Text node: consume until the next tag start
      let j = i + 1;
      while (j < n && code[j] !== "<") j++;
      sink.push("", code.slice(i, j));
      i = j;
    }
  }
  return sink.toks;
}

function htmlOpenTag(code: string, start: number, sink: TokenSink): number {
  const n = code.length;
  let i = start + 1;
  let name = "";
  while (i < n && /[\w:.-]/.test(code[i])) name += code[i++];
  sink.push("nt", "<" + name);
  // Attributes
  while (i < n) {
    const ch = code[i];
    if (/\s/.test(ch)) {
      let j = i;
      while (j < n && /\s/.test(code[j])) j++;
      sink.push("", code.slice(i, j));
      i = j;
      continue;
    }
    if (ch === ">") {
      sink.push("nt", ">");
      i++;
      break;
    }
    if (ch === "/" && code[i + 1] === ">") {
      sink.push("nt", "/>");
      i += 2;
      return i;
    }
    if (ch === "/") {
      sink.push("nt", "/");
      i++;
      continue;
    }
    if (ch === "=") {
      // attribute value without a name
      i = htmlAttrValue(code, i, sink);
      continue;
    }
    // attribute name (with optional =)
    let attr = "";
    while (i < n && !/[\s=>\/]/.test(code[i])) attr += code[i++];
    if (attr === "") {
      sink.push("", code[i++]);
      continue;
    }
    let look = i;
    while (look < n && /\s/.test(code[look])) look++;
    if (code[look] === "=") {
      const naText = attr + code.slice(i, look) + "=";
      sink.push("na", naText);
      i = look + 1;
      i = htmlAttrValue(code, i, sink);
    } else {
      sink.push("na", attr);
    }
  }
  const lower = name.toLowerCase();
  if (lower === "script" || lower === "style") {
    const closeRe = new RegExp(`</${lower}\\s*>`, "i");
    const rest = code.slice(i);
    const m = closeRe.exec(rest);
    const inner = m ? rest.slice(0, m.index) : rest;
    if (inner.length > 0) {
      const innerToks = lower === "script" ? jsLexer(inner) : cssLexer(inner);
      for (const [c, t] of innerToks) sink.push(c, t);
    }
    if (m) {
      sink.push("nt", m[0]);
      i += m.index + m[0].length;
    } else {
      i = n;
    }
  }
  return i;
}

function htmlAttrValue(code: string, i: number, sink: TokenSink): number {
  const n = code.length;
  // skip whitespace before value
  let j = i;
  while (j < n && /\s/.test(code[j])) j++;
  if (j > i) {
    sink.push("", code.slice(i, j));
    i = j;
  }
  const q = code[i];
  if (q === '"' || q === "'") {
    let k = i + 1;
    while (k < n && code[k] !== q) k++;
    if (k < n) k++;
    sink.push("s", code.slice(i, k));
    return k;
  }
  let k = i;
  while (k < n && !/[\s>]/.test(code[k])) k++;
  if (k > i) sink.push("s", code.slice(i, k));
  return k;
}

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

function cssLexer(code: string): Tok[] {
  // Rouge's CSS lexer behaves differently for a lone value like
  // `var(--bulma-link-text)` (used in the variable tables) than for a full
  // stylesheet. A stylesheet always contains a rule block or declaration.
  if (!/[{};:]/.test(code) || !/[{}]/.test(code)) return cssValueOnly(code);
  return cssStylesheet(code);
}

function cssValueOnly(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  while (i < n) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
    else if ((m = /^[a-zA-Z_-][\w-]*/.exec(rest))) sink.push("nt", m[0]);
    else if ((m = /^\d+(\.\d+)?/.exec(rest))) {
      // matches Rouge: bare numbers are lexer errors in this mode
      const dot = m[0].indexOf(".");
      if (dot === -1) sink.push("err", m[0]);
      else {
        sink.push("err", m[0].slice(0, dot));
        sink.push("o", ".");
        sink.push("err", m[0].slice(dot + 1));
      }
    } else if ((m = /^[().,+\-*/]/.exec(rest))) sink.push("o", m[0]);
    else if ((m = /^\S/.exec(rest))) sink.push("", m[0]);
    else break;
    i += m[0].length;
  }
  return sink.toks;
}

function cssStylesheet(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  let depth = 0;
  let state: "selector" | "prop" | "value" | "atprelude" | "atkeyframes" | "attr" = "selector";
  let atRule = "";
  let lastSig = "";

  const emitSelector = (limit: number) => {
    while (i < limit) {
      const rest = code.slice(i, limit);
      let m: RegExpExecArray | null;
      if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
      else if (rest.startsWith("/*")) {
        let end = rest.indexOf("*/");
        end = end === -1 ? rest.length : end + 2;
        sink.push("c", rest.slice(0, end));
      } else if ((m = /^::?[\w-]+(\([^)]*\))?/.exec(rest))) sink.push("nd", m[0]); // pseudo-classes like :root
      else if ((m = /^\.[\w-]+/.exec(rest))) sink.push("nc", m[0]);
      else if ((m = /^#[\w-]+/.exec(rest))) sink.push("na", m[0]);
      else if ((m = /^\[/.exec(rest))) {
        // attribute selector [data-theme=dark]
        sink.push("o", "[");
        let j = i + 1;
        while (j < limit && code[j] !== "]") {
          const r2 = code.slice(j, limit);
          let m2: RegExpExecArray | null;
          if ((m2 = /^\s+/.exec(r2))) sink.push("", m2[0]);
          else if ((m2 = /^[~|^$*]?=/.exec(r2))) sink.push("o", m2[0]);
          else if ((m2 = /^"[^"]*"|^'[^']*'/.exec(r2))) sink.push("s", m2[0]);
          else if ((m2 = /^[\w-]+/.exec(r2))) sink.push("nt", m2[0]);
          else if ((m2 = /^\S/.exec(r2))) sink.push("o", m2[0]);
          else break;
          j += m2[0].length;
        }
        i = j;
        continue;
      } else if ((m = /^[\w-]+/.exec(rest))) sink.push("nt", m[0]);
      else if ((m = /^[>+~*,]/.exec(rest))) sink.push("o", m[0]);
      else if ((m = /^@[\w-]+/.exec(rest))) {
        atRule = m[0].toLowerCase();
        sink.push("k", m[0]);
        state = "atprelude";
        i += m[0].length;
        return;
      } else if (rest[0] === "{") {
        sink.push("p", "{");
        i++;
        depth++;
        state = "prop";
        return;
      } else if (rest[0] === "}") {
        sink.push("p", "}");
        i++;
        if (depth > 0) depth--;
        state = depth === 0 ? "selector" : "prop";
        return;
      } else if ((m = /^;/.exec(rest))) sink.push("p", ";");
      else if ((m = /^\S/.exec(rest))) sink.push("p", m[0]);
      else break;
      i += m[0].length;
    }
  };

  while (i < n) {
    const rest = code.slice(i);
    if (state === "selector") {
      // Try to consume a selector chunk; stop on { } or @rule
      const before = i;
      if (/^\s/.test(rest) || rest[0] === "@" || rest[0] === "{" || rest[0] === "}" || rest.startsWith("/*")) {
        emitSelector(n);
      } else {
        // selector continues until a structural character at top level
        let j = i;
        while (j < n && code[j] !== "{" && code[j] !== "}" && code[j] !== "@") {
          if (code.startsWith("/*", j)) break;
          j++;
        }
        emitSelector(j);
      }
      if (i === before) {
        // Ensure progress
        sink.push("", code[i++]);
      }
      continue;
    }
    if (state === "atprelude") {
      const before = i;
      let m: RegExpExecArray | null;
      if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
      else if (rest.startsWith("/*")) {
        let end = rest.indexOf("*/");
        end = end === -1 ? rest.length : end + 2;
        sink.push("c", rest.slice(0, end));
      } else if ((m = /^[\w-]+/.exec(rest))) sink.push("n", m[0]);
      else if ((m = /^["'][^"']*["']/.exec(rest))) sink.push("s2", m[0]);
      else if ((m = /^\d+(\.\d+)?[a-z%]*/.exec(rest))) sink.push("m", m[0]);
      else if (rest[0] === "(") {
        // media feature list: (name: value)
        sink.push("p", "(");
        let j = i + 1;
        while (j < n && code[j] !== ")") {
          const r2 = code.slice(j);
          let m2: RegExpExecArray | null;
          if ((m2 = /^\s+/.exec(r2))) sink.push("", m2[0]);
          else if ((m2 = /^[\w-]+/.exec(r2))) sink.push("n", m2[0]);
          else if ((m2 = /^:/.exec(r2))) sink.push("p", m2[0]);
          else if ((m2 = /^\d+(\.\d+)?[a-z%]*/.exec(r2))) sink.push("m", m2[0]);
          else sink.push("p", r2[0]);
          j += m2 ? m2[0].length : 1;
        }
        if (j < n) {
          sink.push("p", ")");
          j++;
        }
        i = j;
        continue;
      } else if (rest[0] === "," || rest[0] === ">") sink.push("o", rest[0]);
      else if ((m = /^\S/.exec(rest))) sink.push("p", m[0]);
      else break;
      i += m[0].length;
      if (i === before) i++;
      // Transition after prelude
      if (i < n && code[i] === "{") {
        sink.push("p", "{");
        i++;
        depth++;
        state = atRule === "@media" || atRule === "@supports" ? "selector" : "prop";
      } else if (i < n && code[i] === ";") {
        sink.push("p", ";");
        i++;
        state = depth === 0 ? "selector" : "prop";
      }
      continue;
    }
    if (state === "prop") {
      let m: RegExpExecArray | null;
      if (depth > 0 && code[i] === "}") {
        sink.push("p", "}");
        i++;
        depth--;
        state = depth === 0 ? "selector" : "prop";
      } else if ((m = /^\s+/.exec(rest))) sink.push("", m[0]), (i += m[0].length);
      else if (rest.startsWith("/*")) {
        let end = rest.indexOf("*/");
        end = end === -1 ? rest.length : end + 2;
        sink.push("c", rest.slice(0, end));
        i += end;
      } else if ((m = /^--[\w-]+/.exec(rest))) {
        sink.push("py", m[0]);
        i += m[0].length;
        // expect colon
        const cm = /^\s*:/.exec(code.slice(i));
        if (cm) {
          const ws = cm[0].slice(0, -1);
          if (ws) sink.push("", ws);
          sink.push("p", ":");
          i += cm[0].length;
          state = "value";
        }
      } else if ((m = /^[a-zA-Z-][\w-]*/.exec(rest))) {
        sink.push("nt", m[0]);
        i += m[0].length;
        const cm = /^\s*:/.exec(code.slice(i));
        if (cm) {
          const ws = cm[0].slice(0, -1);
          if (ws) sink.push("", ws);
          sink.push("p", ":");
          i += cm[0].length;
          state = "value";
        }
      } else if (code[i] === "{") {
        sink.push("p", "{");
        i++;
        depth++;
      } else if ((m = /^\S/.exec(rest))) {
        sink.push("p", m[0]);
        i++;
      } else break;
      continue;
    }
    if (state === "value") {
      let m: RegExpExecArray | null;
      if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
      else if (rest.startsWith("/*")) {
        let end = rest.indexOf("*/");
        end = end === -1 ? rest.length : end + 2;
        sink.push("c", rest.slice(0, end));
        i += end;
        continue;
      } else if (code[i] === ";") {
        sink.push("p", ";");
        i++;
        state = depth === 0 ? "selector" : "prop";
        continue;
      } else if (code[i] === "}") {
        sink.push("p", "}");
        i++;
        depth--;
        state = depth === 0 ? "selector" : "prop";
        continue;
      } else if ((m = /^!\s*important/i.exec(rest))) sink.push("cp", m[0]);
      else if ((m = /^#[0-9a-fA-F]{3,8}\b/.exec(rest))) sink.push("mh", m[0]);
      else if ((m = /^\d+(\.\d+)?([a-zA-Z%]+)?/.exec(rest))) sink.push("m", m[0]);
      else if ((m = /^"[^"]*"|^'[^']*'/.exec(rest))) sink.push("s", m[0]);
      else if ((m = /^[\w-]+/.exec(rest))) sink.push("nt", m[0]);
      else if ((m = /^[(),./+\-*>]/ .exec(rest))) sink.push("o", m[0]);
      else if ((m = /^\S/.exec(rest))) sink.push("", m[0]);
      else break;
      i += m[0].length;
      continue;
    }
  }
  return sink.toks;
}

// ---------------------------------------------------------------------------
// SCSS / Sass
// ---------------------------------------------------------------------------

const SASS_KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "each",
  "while",
  "function",
  "return",
  "include",
  "mixin",
  "extend",
  "use",
  "forward",
  "import",
  "media",
  "supports",
  "at-root",
  "debug",
  "warn",
  "error",
  "content",
  "charset",
]);

function scssLexer(code: string, indented: boolean): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  let prevKeyword = "";
  let stmtStart = true;
  let lastCls = "";
  let lastText = "";

  const setPrev = (cls: string, text: string) => {
    lastCls = cls;
    lastText = text;
  };

  while (i < n) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;

    if ((m = /^\s+/.exec(rest))) {
      const t = m[0];
      sink.push("", t);
      if (t.includes("\n")) stmtStart = true;
      i += t.length;
      continue;
    }
    if (rest.startsWith("//")) {
      let end = rest.indexOf("\n");
      if (end === -1) end = rest.length;
      sink.push("c1", rest.slice(0, end));
      i += end;
      continue;
    }
    if (rest.startsWith("/*")) {
      let end = rest.indexOf("*/");
      end = end === -1 ? rest.length : end + 2;
      sink.push("cm", rest.slice(0, end));
      i += end;
      continue;
    }
    if (indented && rest.startsWith(";")) {
      sink.push("err", ";");
      i++;
      continue;
    }
    if (rest.startsWith("#{")) {
      sink.push("si", "#{");
      i += 2;
      // interpolation body
      while (i < n && code[i] !== "}") {
        const r = code.slice(i);
        let mm: RegExpExecArray | null;
        if ((mm = /^[\w-]+\.[\w-]+/.exec(r))) {
          const dot = mm[0].indexOf(".");
          sink.push("nt", mm[0].slice(0, dot));
          sink.push("o", ".");
          sink.push("nt", mm[0].slice(dot + 1));
        } else if ((mm = /^\$[\w-]+/.exec(r))) sink.push("nv", mm[0]);
        else if ((mm = /^[^$}]+/.exec(r))) sink.push("nt", mm[0]);
        else break;
        i += mm[0].length;
      }
      if (i < n) {
        sink.push("si", "}");
        i++;
      }
      setPrev("si", "}");
      continue;
    }
    if ((m = /^["']/.exec(rest))) {
      const q = m[0];
      let j = i + 1;
      while (j < n && code[j] !== q) {
        if (code[j] === "\\") j++;
        j++;
      }
      if (j < n) j++;
      sink.push(q === '"' ? "s2" : "s1", code.slice(i, j));
      i = j;
      setPrev(q === '"' ? "s2" : "s1", code.slice(0, 0));
      stmtStart = false;
      continue;
    }
    if ((m = /^#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z_-])/.exec(rest))) {
      sink.push("mh", m[0]);
      i += m[0].length;
      setPrev("mh", m[0]);
      stmtStart = false;
      continue;
    }
    if ((m = /^\$[\w-]+/.exec(rest))) {
      const word = m[0];
      if (indented) {
        const after = /^\s*:/.exec(code.slice(i + word.length));
        if (after) {
          sink.push("nv", word);
          i += word.length;
          // emit the colon as punctuation directly
          const cm = /^(\s*):/.exec(code.slice(i))!;
          if (cm[1]) sink.push("", cm[1]);
          sink.push("p", ":");
          i += cm[0].length;
          setPrev("nv", word);
          stmtStart = false;
          continue;
        }
        // Rouge's Sass lexer reports a bare `$name` as an error followed by an identifier
        sink.push("err", "$");
        sink.push("nt", word.slice(1));
        i += word.length;
        setPrev("nt", word.slice(1));
        stmtStart = false;
        continue;
      }
      sink.push("nv", word);
      i += word.length;
      setPrev("nv", word);
      stmtStart = false;
      continue;
    }
    if ((m = /^@([\w-]+)/.exec(rest))) {
      const kw = m[1];
      sink.push("k", m[0]);
      i += m[0].length;
      prevKeyword = kw;
      setPrev("k", m[0]);
      stmtStart = false;
      continue;
    }
    if ((m = /^![\w-]+/.exec(rest))) {
      sink.push("cp", m[0]);
      i += m[0].length;
      setPrev("cp", m[0]);
      continue;
    }
    if ((m = /^\d+(\.\d+)?/.exec(rest))) {
      if (indented) {
        const intPart = /^\d+/.exec(rest)![0];
        sink.push("m", intPart);
        i += intPart.length;
        const tail = /^(\.\d+)?[a-zA-Z%]*/.exec(code.slice(i));
        if (tail && tail[0].length > 0 && /[.a-zA-Z%]/.test(code.slice(i)[0] ?? "")) {
          sink.push("mi", tail[0]);
          i += tail[0].length;
        }
        setPrev("m", intPart);
      } else {
        const unit = /^(\.\d+)?([a-zA-Z%]+)?/.exec(code.slice(i + m[0].length));
        const full = m[0] + (unit ? unit[0] : "");
        sink.push("m", full);
        i += full.length;
        setPrev("m", full);
      }
      stmtStart = false;
      continue;
    }
    if ((m = /^[a-zA-Z_][\w-]*/.exec(rest))) {
      const word = m[0];
      const after = code.slice(i + word.length);
      const isCall = /^\(/.test(after) && !(prevKeyword === "with" || prevKeyword === "use");
      const isKeyword = SASS_KEYWORDS.has(word);
      if (isCall) {
        sink.push("nf", word);
      } else if (prevKeyword === "mixin" || prevKeyword === "function") {
        sink.push("nf", word);
        prevKeyword = "";
      } else if (prevKeyword === "include") {
        if (/^\.[\w-]+\s*\(/.test(after)) sink.push("nd", word);
        else if (/^\.[\w-]+/.test(after)) sink.push("n", word);
        else {
          sink.push("nf", word);
          prevKeyword = "";
        }
      } else if (prevKeyword === "use" || prevKeyword === "forward" || prevKeyword === "as") {
        sink.push("nt", word);
        if (word !== "as" && word !== "with") prevKeyword = "";
      } else if (isKeyword && /^(and|or|not)$/.test(word) === false && (word === "with" || word === "as")) {
        sink.push("nt", word);
      } else if (word === "and" || word === "or" || word === "not" || word === "through" || word === "from") {
        sink.push("o", word);
      } else if (/^\.[\w-]+\s*\(/.test(after)) {
        // namespaced function call: cv.register-vars(
        sink.push("nd", word);
      } else if (/^\./.test(after)) {
        sink.push("n", word);
      } else if (prevKeyword === "use" || prevKeyword === "with") {
        sink.push("nt", word);
      } else if (stmtStart && !indented) {
        sink.push("nt", word);
      } else {
        sink.push("nt", word);
      }
      if (word !== "as" && word !== "with") prevKeyword = prevKeyword === "include" && /^\./.test(after) ? "include" : prevKeyword === "use" || prevKeyword === "forward" ? prevKeyword : "";
      i += word.length;
      setPrev("", word);
      stmtStart = false;
      continue;
    }
    if ((m = /^[{}()[\]]/.exec(rest))) {
      sink.push("p", m[0]);
      i++;
      setPrev("p", m[0]);
      stmtStart = true;
      continue;
    }
    if ((m = /^[:;,.]/.exec(rest))) {
      const ch = m[0];
      if (ch === ":") {
        const prevIsDecl = lastCls === "nv" || (stmtStart && lastCls !== "s2");
        sink.push(prevIsDecl ? "p" : "o", ":");
      } else if (ch === ".") {
        sink.push("o", ".");
      } else if (ch === ",") {
        sink.push("o", ",");
      } else {
        sink.push("p", ";");
      }
      i++;
      setPrev(ch === ":" ? ":" : "", ch);
      if (ch === ";") stmtStart = true;
      continue;
    }
    if ((m = /^[+\-*/%=<>!&|~^?]+/.exec(rest))) {
      sink.push("o", m[0]);
      i += m[0].length;
      setPrev("o", m[0]);
      continue;
    }
    // Anything else: plain character
    sink.push("", code[i]);
    i++;
    stmtStart = false;
  }
  return sink.toks;
}

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------

const JS_KEYWORDS = new Set([
  "var",
  "let",
  "const",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "new",
  "delete",
  "typeof",
  "instanceof",
  "in",
  "of",
  "this",
  "class",
  "extends",
  "super",
  "import",
  "export",
  "from",
  "as",
  "try",
  "catch",
  "finally",
  "throw",
  "yield",
  "async",
  "await",
  "void",
  "static",
  "get",
  "set",
]);
const JS_CONSTANTS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);
const JS_BUILTINS = new Set([
  "console",
  "window",
  "document",
  "Math",
  "JSON",
  "Object",
  "Array",
  "String",
  "Number",
  "Boolean",
  "Promise",
  "Date",
  "Set",
  "Map",
  "Error",
  "parseInt",
  "parseFloat",
  "setTimeout",
  "setInterval",
  "requestAnimationFrame",
]);

function jsLexer(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  let prevSignificant = "";
  while (i < n) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
    else if (rest.startsWith("//")) {
      let end = rest.indexOf("\n");
      if (end === -1) end = rest.length;
      sink.push("c1", rest.slice(0, end));
      i += end;
      continue;
    } else if (rest.startsWith("/*")) {
      let end = rest.indexOf("*/");
      end = end === -1 ? rest.length : end + 2;
      sink.push("cm", rest.slice(0, end));
      i += end;
      continue;
    } else if ((m = /^"(?:[^"\\]|\\.)*"|^'(?:[^'\\]|\\.)*'/.exec(rest))) {
      sink.push(m[0][0] === '"' ? "s2" : "s1", m[0]);
      prevSignificant = "str";
    } else if (rest[0] === "`") {
      // template literal: plain s2 (with ${ } kept as-is)
      let j = i + 1;
      while (j < n && code[j] !== "`") {
        if (code[j] === "\\") j++;
        j++;
      }
      if (j < n) j++;
      sink.push("sb", code.slice(i, j));
      prevSignificant = "str";
      i = j;
      continue;
    } else if ((m = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest))) {
      sink.push(m[0].includes(".") || /[eE]/.test(m[0]) ? "mf" : "mi", m[0]);
      prevSignificant = "num";
    } else if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      const w = m[0];
      const nextNonWs = /^\s*(.)/.exec(code.slice(i + w.length));
      if (JS_CONSTANTS.has(w)) sink.push("kc", w);
      else if (JS_KEYWORDS.has(w)) sink.push("k", w);
      else if (JS_BUILTINS.has(w)) sink.push("nb", w);
      else if (nextNonWs && nextNonWs[1] === "(") sink.push("nx", w);
      else if (w === "npm" || w === "bun") sink.push("", w);
      else sink.push("nx", w);
      prevSignificant = "word";
      i += w.length;
      continue;
    } else if ((m = /^[{}()[\];,.:]/.exec(rest))) {
      sink.push("p", m[0]);
      prevSignificant = m[0];
    } else if ((m = /^[+\-*/%=<>!&|^~?]+/.exec(rest))) {
      sink.push("o", m[0]);
      prevSignificant = m[0];
    } else {
      sink.push("", code[i]);
      i++;
      continue;
    }
    i += m[0].length;
  }
  return sink.toks;
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

function jsonLexer(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  while (i < n) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) sink.push("w", m[0]);
    else if (rest.startsWith("//")) {
      let end = rest.indexOf("\n");
      if (end === -1) end = rest.length;
      sink.push("c1", rest.slice(0, end));
      i += end;
      continue;
    } else if (rest[0] === '"') {
      let j = i + 1;
      while (j < n && code[j] !== '"') {
        if (code[j] === "\\") j++;
        j++;
      }
      if (j < n) j++;
      const str = code.slice(i, j);
      const after = /^\s*:/.exec(code.slice(j));
      sink.push(after ? "nl" : "s2", str);
      i = j;
      continue;
    } else if ((m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(rest))) {
      sink.push(m[0].includes(".") || /[eE]/.test(m[0]) ? "mf" : "mi", m[0]);
    } else if ((m = /^(true|false|null)\b/.exec(rest))) {
      sink.push("kc", m[0]);
    } else if ((m = /^[{}[\]:,]/.exec(rest))) {
      sink.push("p", m[0]);
    } else if ((m = /^[^\s{}[\]:,"]+/.exec(rest))) {
      sink.push("err", m[0]);
    } else {
      sink.push("err", code[i]);
      i++;
      continue;
    }
    i += m[0].length;
  }
  return sink.toks;
}

// ---------------------------------------------------------------------------
// Bash
// ---------------------------------------------------------------------------

const BASH_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "in",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "function",
  "select",
  "time",
]);
const BASH_BUILTINS = new Set([
  "cd",
  "echo",
  "export",
  "source",
  "alias",
  "read",
  "exit",
  "return",
  "set",
  "unset",
  "test",
  "true",
  "false",
]);

function bashLexer(code: string): Tok[] {
  const sink = new TokenSink();
  let i = 0;
  const n = code.length;
  while (i < n) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) sink.push("", m[0]);
    else if (rest.startsWith("//") || (rest[0] === "#" && (i === 0 || /\s/.test(code[i - 1])))) {
      let end = rest.indexOf("\n");
      if (end === -1) end = rest.length;
      sink.push("c1", rest.slice(0, end));
      i += end;
      continue;
    } else if ((m = /^"(?:[^"\\]|\\.)*"|^'[^']*'/.exec(rest))) {
      sink.push(m[0][0] === '"' ? "s2" : "s1", m[0]);
    } else if ((m = /^\$\{[^}]*\}|^\$[A-Za-z_]\w*/.exec(rest))) {
      sink.push("nv", m[0]);
    } else if ((m = /^\d+\b/.exec(rest))) {
      sink.push("m", m[0]);
    } else if ((m = /^[A-Za-z_][\w-]*/.exec(rest))) {
      const w = m[0];
      if (BASH_KEYWORDS.has(w)) sink.push("k", w);
      else if (BASH_BUILTINS.has(w)) sink.push("nb", w);
      else sink.push("", w);
    } else if ((m = /^(\|\||&&|[|&;<>])/.exec(rest))) {
      sink.push("o", m[0]);
    } else if ((m = /^-[A-Za-z-]+/.exec(rest))) {
      sink.push("nv", m[0]);
    } else {
      sink.push("", code[i]);
      i++;
      continue;
    }
    i += m[0].length;
  }
  return sink.toks;
}