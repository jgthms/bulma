/**
 * Liquid template engine (Jekyll-compatible subset) written for Bun.
 *
 * Implements the tags used by the Bulma docs templates:
 *   include, capture, highlight, if / elsif / else, unless, for, assign, comment
 * plus the standard output syntax `{{ value | filter: arg }}`.
 *
 * The semantics follow Shopify Liquid / Jekyll where they matter:
 *   - only nil and false are falsy (`empty string` and `[]` are truthy)
 *   - `and` / `or` are evaluated right to left, without parentheses
 *   - `assign` writes to the root scope, so it survives loops and includes
 *   - includes and loops get their own scope, so `include.*` and `forloop.*`
 *     never leak into the caller
 *   - `{%-`, `-%}`, `{{-`, `-}}` trim surrounding whitespace
 */

import { Filters } from "./filters.ts";

export type Html = string;

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

interface TextToken {
  type: "text";
  text: string;
}
interface OutputToken {
  type: "output";
  expr: string;
  line: number;
}
interface TagToken {
  type: "tag";
  name: string;
  args: string;
  line: number;
}
type Token = TextToken | OutputToken | TagToken;

const TRIM_LEFT = /-?$/;
const TRIM_RIGHT = /^-?/;

export interface LiquidFile {
  name: string;
  source: string;
}

/** Split a template into text / output / tag tokens, applying whitespace control. */
export function tokenize(source: string, file = "<string>"): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let ltrimNext = false;

  const pushText = (raw: string) => {
    let text = raw;
    if (ltrimNext) {
      text = text.replace(/^\s+/, "");
      ltrimNext = false;
    }
    if (text.length > 0) tokens.push({ type: "text", text });
  };

  const countLines = (s: string) => {
    let n = 0;
    for (let k = 0; k < s.length; k++) if (s.charCodeAt(k) === 10) n++;
    return n;
  };

  while (i < source.length) {
    const nextOut = source.indexOf("{{", i);
    const nextTag = source.indexOf("{%", i);
    let next = -1;
    let kind: "output" | "tag" = "output";
    if (nextOut !== -1 && (nextTag === -1 || nextOut < nextTag)) {
      next = nextOut;
      kind = "output";
    } else if (nextTag !== -1) {
      next = nextTag;
      kind = "tag";
    }

    if (next === -1) {
      pushText(source.slice(i));
      break;
    }

    // Text before the delimiter
    if (next > i) {
      const chunk = source.slice(i, next);
      // Raw blocks: {% raw %} ... {% endraw %}
      pushText(chunk);
      line += countLines(chunk);
    }

    if (kind === "output") {
      const close = source.indexOf("}}", next + 2);
      if (close === -1) throw liquidError(file, line, "unterminated {{ ... }}");
      let inner = source.slice(next + 2, close);
      let trimLeft = false;
      let trimRight = false;
      if (inner.startsWith("-")) {
        trimLeft = true;
        inner = inner.slice(1);
      }
      if (inner.endsWith("-")) {
        trimRight = true;
        inner = inner.slice(0, -1);
      }
      if (trimLeft) trimLastText(tokens);
      tokens.push({ type: "output", expr: inner.trim(), line });
      line += countLines(source.slice(next, close + 2));
      ltrimNext = trimRight;
      i = close + 2;
      continue;
    }

    // {% ... %}
    const close = findTagClose(source, next + 2);
    if (close === -1) throw liquidError(file, line, "unterminated {% ... %}");
    let inner = source.slice(next + 2, close);
    let trimLeft = false;
    let trimRight = false;
    if (inner.startsWith("-")) {
      trimLeft = true;
      inner = inner.slice(1);
    }
    if (inner.endsWith("-")) {
      trimRight = true;
      inner = inner.slice(0, -1);
    }
    if (trimLeft) trimLastText(tokens);
    inner = inner.trim();
    const match = /^([A-Za-z_][\w-]*)\s*([\s\S]*)$/.exec(inner);
    if (!match) throw liquidError(file, line, `invalid tag {% ${inner} %}`);
    const name = match[1];
    const args = match[2].trim();
    line += countLines(source.slice(next, close + 2));
    i = close + 2;

    if (name === "raw") {
      const end = source.indexOf("{% endraw %}", i);
      const endTrim = source.indexOf("{%- endraw %}", i);
      const endAlt = source.indexOf("{% endraw -%}", i);
      const candidates = [end, endTrim, endAlt].filter((v) => v !== -1);
      if (candidates.length === 0) throw liquidError(file, line, "unterminated {% raw %}");
      const stop = Math.min(...candidates);
      const raw = source.slice(i, stop);
      tokens.push({ type: "text", text: raw });
      line += countLines(raw);
      i = stop + (source.slice(stop).startsWith("{%-") ? 14 : 13);
      ltrimNext = false;
      continue;
    }

    tokens.push({ type: "tag", name, args, line });
    ltrimNext = trimRight;
  }
  return tokens;
}

function findTagClose(source: string, from: number): number {
  // Finds `%}`; quoted strings inside a tag are skipped so that `%}` inside
  // a string literal does not end the tag.
  let i = from;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "%" && source[i + 1] === "}") {
      return i;
    }
    i++;
  }
  return -1;
}

function trimLastText(tokens: Token[]) {
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.text = last.text.replace(/\s+$/, "");
    if (last.text === "") tokens.pop();
  }
}

export function liquidError(file: string, line: number, message: string): Error {
  return new Error(`Liquid error (${file}:${line}): ${message}`);
}

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

type Node =
  | { kind: "text"; text: string }
  | { kind: "output"; expr: string; line: number }
  | { kind: "assign"; name: string; expr: string; line: number }
  | { kind: "capture"; name: string; body: Node[]; line: number }
  | { kind: "if"; branches: { cond: string | null; negate?: boolean; body: Node[] }[]; line: number }
  | {
      kind: "for";
      varName: string;
      collection: string;
      params: ForParams;
      body: Node[];
      elseBody: Node[] | null;
      line: number;
    }
  | {
      kind: "include";
      template: string;
      params: { name: string; value: string }[];
      line: number;
    }
  | { kind: "highlight"; lang: string; body: Node[]; line: number }
  | { kind: "break"; line: number }
  | { kind: "continue"; line: number };

interface ForParams {
  limit: string | null;
  offset: string | null;
  reversed: boolean;
}

class Parser {
  private pos = 0;
  constructor(
    private tokens: Token[],
    private file: string,
  ) {}

  parseAll(): Node[] {
    const { nodes, stop } = this.parseUntil(new Set());
    if (stop) throw liquidError(this.file, stop.line, `unexpected {% ${stop.name} %}`);
    return nodes;
  }

  private parseUntil(stopTags: Set<string>): { nodes: Node[]; stop: TagToken | null } {
    const nodes: Node[] = [];
    while (this.pos < this.tokens.length) {
      const tok = this.tokens[this.pos++];
      if (tok.type === "text") {
        nodes.push({ kind: "text", text: tok.text });
      } else if (tok.type === "output") {
        nodes.push({ kind: "output", expr: tok.expr, line: tok.line });
      } else {
        if (stopTags.has(tok.name)) return { nodes, stop: tok };
        switch (tok.name) {
          case "assign": {
            const m = /^([\w-]+)\s*=\s*([\s\S]+)$/.exec(tok.args);
            if (!m) throw liquidError(this.file, tok.line, `invalid assign: ${tok.args}`);
            nodes.push({ kind: "assign", name: m[1], expr: m[2], line: tok.line });
            break;
          }
          case "capture": {
            const name = tok.args.trim();
            const { nodes: body, stop } = this.parseUntil(new Set(["endcapture"]));
            if (!stop) throw liquidError(this.file, tok.line, "unterminated capture");
            nodes.push({ kind: "capture", name, body, line: tok.line });
            break;
          }
          case "if":
          case "unless": {
            nodes.push(this.parseIf(tok));
            break;
          }
          case "for": {
            nodes.push(this.parseFor(tok));
            break;
          }
          case "include": {
            const { template, params } = parseIncludeArgs(tok.args, this.file, tok.line);
            nodes.push({ kind: "include", template, params, line: tok.line });
            break;
          }
          case "highlight": {
            const lang = tok.args.split(/\s+/)[0] || "plaintext";
            const { nodes: body, stop } = this.parseUntil(new Set(["endhighlight"]));
            if (!stop) throw liquidError(this.file, tok.line, "unterminated highlight");
            nodes.push({ kind: "highlight", lang, body, line: tok.line });
            break;
          }
          case "comment": {
            this.skipComment(tok);
            break;
          }
          case "break":
            nodes.push({ kind: "break", line: tok.line });
            break;
          case "continue":
            nodes.push({ kind: "continue", line: tok.line });
            break;
          default:
            throw liquidError(this.file, tok.line, `unknown tag {% ${tok.name} %}`);
        }
      }
    }
    return { nodes, stop: null };
  }

  private skipComment(open: TagToken) {
    let depth = 1;
    while (this.pos < this.tokens.length) {
      const t = this.tokens[this.pos++];
      if (t.type === "tag") {
        if (t.name === "comment") depth++;
        else if (t.name === "endcomment") {
          depth--;
          if (depth === 0) return;
        }
      }
    }
    throw liquidError(this.file, open.line, "unterminated comment");
  }

  private parseIf(open: TagToken): Node {
    const isUnless = open.name === "unless";
    const branches: { cond: string | null; negate?: boolean; body: Node[] }[] = [];
    const stopSet = new Set(isUnless ? ["endunless"] : ["endif"]);
    let cond: string | null = open.args;
    let negate = isUnless;
    for (;;) {
      const r = this.parseUntil(new Set([...stopSet, "elsif", "else"]));
      branches.push({ cond, negate, body: r.nodes });
      negate = false;
      if (!r.stop) throw liquidError(this.file, open.line, `unterminated ${open.name}`);
      if (r.stop.name === "elsif") {
        cond = r.stop.args;
        continue;
      }
      if (r.stop.name === "else") {
        const tail = this.parseUntil(stopSet);
        if (!tail.stop) throw liquidError(this.file, open.line, `unterminated ${open.name}`);
        branches.push({ cond: null, body: tail.nodes });
      }
      break;
    }
    return { kind: "if", branches, line: open.line };
  }

  private parseFor(open: TagToken): Node {
    // for item in collection [limit:n] [offset:n] [reversed]
    const m = /^([\w-]+)\s+in\s+([\s\S]+)$/.exec(open.args);
    if (!m) throw liquidError(this.file, open.line, `invalid for: ${open.args}`);
    const varName = m[1];
    let rest = m[2].trim();
    const params: ForParams = { limit: null, offset: null, reversed: false };

    // Trailing parameters are keyword pairs at the end of the expression.
    // The collection itself may contain spaces inside brackets or quotes.
    const paramRe = /\s+(limit|offset)\s*:\s*(\S+)|(\s+)(reversed)\s*$/;
    for (;;) {
      const pm = /\s+(limit|offset)\s*:\s*("[^"]*"|'[^']*'|[^\s]+)|(\s+reversed)$/.exec(rest);
      if (!pm) break;
      // Only strip if the parameter sits outside of brackets/quotes
      const idx = pm.index;
      if (!isTopLevel(rest, idx)) break;
      if (pm[3]) {
        params.reversed = true;
        rest = rest.slice(0, idx).trimEnd();
      } else {
        params[pm[1] as "limit" | "offset"] = pm[2];
        rest = rest.slice(0, idx).trimEnd();
      }
    }
    void paramRe;

    const r = this.parseUntil(new Set(["endfor", "else"]));
    let elseBody: Node[] | null = null;
    if (r.stop?.name === "else") {
      const tail = this.parseUntil(new Set(["endfor"]));
      if (!tail.stop) throw liquidError(this.file, open.line, "unterminated for");
      elseBody = tail.nodes;
    } else if (!r.stop) {
      throw liquidError(this.file, open.line, "unterminated for");
    }
    return { kind: "for", varName, collection: rest.trim(), params, body: r.nodes, elseBody, line: open.line };
  }
}

function isTopLevel(str: string, index: number): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < index; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
  }
  return depth === 0 && quote === null;
}

/** Parse `file.html key=value key="quoted value"` include arguments. */
function parseIncludeArgs(args: string, file: string, line: number) {
  // The template name may contain {{ ... }} expressions with spaces inside.
  let i = 0;
  let template = "";
  const n = args.length;
  while (i < n) {
    if (args.startsWith("{{", i)) {
      const close = args.indexOf("}}", i + 2);
      if (close === -1) throw liquidError(file, line, "unterminated include template");
      template += args.slice(i, close + 2);
      i = close + 2;
      continue;
    }
    if (/\s/.test(args[i])) break;
    template += args[i++];
  }
  const params: { name: string; value: string }[] = [];
  while (i < n) {
    while (i < n && /\s/.test(args[i])) i++;
    if (i >= n) break;
    let name = "";
    while (i < n && args[i] !== "=" && !/\s/.test(args[i])) name += args[i++];
    if (args[i] !== "=") throw liquidError(file, line, `invalid include parameter near "${name}"`);
    i++; // =
    let value = "";
    const q = args[i];
    if (q === '"' || q === "'") {
      value = q;
      i++;
      while (i < n && args[i] !== q) value += args[i++];
      if (i >= n) throw liquidError(file, line, "unterminated string in include parameter");
      i++;
      value += q;
    } else {
      while (i < n && !/\s/.test(args[i])) value += args[i++];
    }
    params.push({ name, value });
  }
  if (!template) throw liquidError(file, line, "include without a file name");
  return { template, params };
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface RenderOptions {
  /** Called for `{% highlight lang %}` bodies. */
  highlight?: (code: string, lang: string) => string;
  /** Called for `{% include name %}`. Should return the include file source. */
  loadInclude?: (name: string) => string | null;
  /** Optional hook invoked before an include is rendered (used for caching). */
  onInclude?: (name: string) => void;
  /** Parsed include templates, shared across pages. */
  templateCache?: Map<string, Template>;
}

export interface LoopInfo {
  name: string;
  length: number;
  index: number;
  index0: number;
  rindex: number;
  rindex0: number;
  first: boolean;
  last: boolean;
}

class BreakSignal {}
class ContinueSignal {}

/** Render context: a stack of scopes plus registers. The root scope is index 0. */
export class Context {
  scopes: Record<string, any>[];
  filters: Filters;
  options: RenderOptions;
  file: string;

  constructor(root: Record<string, any>, filters: Filters, options: RenderOptions, file = "<string>") {
    this.scopes = [root];
    this.filters = filters;
    this.options = options;
    this.file = file;
  }

  get(name: string): any {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const scope = this.scopes[i];
      if (Object.prototype.hasOwnProperty.call(scope, name)) return scope[name];
      if (scope instanceof Map && scope.has(name)) return scope.get(name);
    }
    return undefined;
  }

  has(name: string): boolean {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      if (Object.prototype.hasOwnProperty.call(this.scopes[i], name)) return true;
      if (this.scopes[i] instanceof Map && this.scopes[i].has(name)) return true;
    }
    return false;
  }

  /** `assign` always writes to the outermost scope, like Shopify Liquid. */
  set(name: string, value: any) {
    this.scopes[0][name] = value;
  }

  push(scope: Record<string, any> = {}) {
    this.scopes.push(scope);
  }

  pop() {
    this.scopes.pop();
  }

  child(scope: Record<string, any> = {}): Context {
    const ctx = Object.create(Context.prototype) as Context;
    ctx.scopes = [...this.scopes, scope];
    ctx.filters = this.filters;
    ctx.options = this.options;
    ctx.file = this.file;
    return ctx;
  }

  withFile(file: string): Context {
    const ctx = Object.create(Context.prototype) as Context;
    ctx.scopes = this.scopes;
    ctx.filters = this.filters;
    ctx.options = this.options;
    ctx.file = file;
    return ctx;
  }
}

// ---------------------------------------------------------------------------
// Expression evaluation
// ---------------------------------------------------------------------------

/** Split on a separator character at top level (outside quotes and brackets). */
export function splitTopLevel(input: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    else if (ch === sep && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

/** `assign` RHS: either a filtered value or a boolean expression (Liquid 5 allows `a != nil`). */
function evalAssignExpr(expr: string, ctx: Context): any {
  const bar = findTopLevelChar(expr, "|");
  const head = (bar === -1 ? expr : expr.slice(0, bar)).trim();
  if (hasConditionOperator(head)) return evalCondition(head, ctx);
  return evalFiltered(expr, ctx);
}

function hasConditionOperator(expr: string): boolean {
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "[" || ch === "(") { depth++; continue; }
    if (ch === "]" || ch === ")") { depth--; continue; }
    if (depth !== 0) continue;
    const two = expr.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<>" || two === ">=" || two === "<=") return true;
    if (ch === ">" || ch === "<") return true;
    const rest = expr.slice(i);
    if (/^(\s)(and|or|contains)(\s)/.test(rest)) return true;
  }
  return false;
}

/** Parse a filtered expression `value | filter: a, b | filter2` and evaluate it. */
export function evalFiltered(expr: string, ctx: Context): any {
  const segments = splitTopLevel(expr, "|");
  let value = evalAtom(segments[0].trim(), ctx);
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i].trim();
    const colon = findTopLevelChar(seg, ":");
    let name: string;
    let argStr = "";
    if (colon === -1) name = seg;
    else {
      name = seg.slice(0, colon).trim();
      argStr = seg.slice(colon + 1);
    }
    const args = argStr.trim() === "" ? [] : splitTopLevel(argStr, ",").map((a) => a.trim());
    const fn = ctx.filters[name];
    if (!fn) {
      // Jekyll runs Liquid with strict_filters disabled: unknown filters pass input through.
      continue;
    }
    value = fn.call(ctx.filters, value, ...args.map((a) => evalAtom(a, ctx)));
  }
  return value;
}

function findTopLevelChar(s: string, ch: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === ch && depth === 0) return i;
  }
  return -1;
}

const NUMBER_RE = /^-?\d+(\.\d+)?$/;

/** Evaluate a single value: literal, range, or variable lookup chain. */
export function evalAtom(rawInput: string, ctx: Context): any {
  const raw = rawInput.trim();
  if (raw === "") return undefined;
  if (raw[0] === '"' || raw[0] === "'") {
    const q = raw[0];
    if (raw.length >= 2 && raw[raw.length - 1] === q) {
      return raw.slice(1, -1);
    }
    return raw.slice(1);
  }
  if (NUMBER_RE.test(raw)) return Number(raw);
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "nil" || raw === "null") return undefined;
  if (raw === "empty") return EMPTY;
  if (raw === "blank") return BLANK;
  if (raw.startsWith("(") && raw.endsWith(")")) {
    const inner = raw.slice(1, -1);
    const dots = inner.indexOf("..");
    if (dots !== -1) {
      const a = Number(evalAtom(inner.slice(0, dots), ctx));
      const b = Number(evalAtom(inner.slice(dots + 2), ctx));
      const out: number[] = [];
      if (a <= b) for (let v = a; v <= b; v++) out.push(v);
      else for (let v = a; v >= b; v--) out.push(v);
      return out;
    }
  }
  return lookupPath(raw, ctx);
}

export const EMPTY = Symbol("empty");
export const BLANK = Symbol("blank");

function lookupPath(path: string, ctx: Context): any {
  // Grammar: identifier ( '.' key | '[' expression ']' )*
  let i = 0;
  const n = path.length;
  let name = "";
  while (i < n && /[\w-]/.test(path[i])) name += path[i++];
  if (!name) return undefined;
  let value = ctx.get(name);
  while (i < n) {
    const ch = path[i];
    if (ch === ".") {
      i++;
      let key = "";
      while (i < n && /[\w-]/.test(path[i])) key += path[i++];
      value = lookupProperty(value, key);
    } else if (ch === "[") {
      // Find matching bracket
      let depth = 1;
      let j = i + 1;
      let quote: string | null = null;
      while (j < n && depth > 0) {
        const c = path[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === "[") depth++;
        else if (c === "]") depth--;
        j++;
      }
      const inner = path.slice(i + 1, j - 1);
      const key = evalAtom(inner, ctx);
      value = lookupProperty(value, key);
      i = j;
    } else if (/\s/.test(ch)) {
      i++;
    } else {
      // Unexpected character: Liquid would treat the rest as part of the name.
      return undefined;
    }
  }
  return value;
}

export function lookupProperty(obj: any, key: any): any {
  if (obj === null || obj === undefined) return undefined;
  if (key === undefined || key === null) return undefined;
  if (Array.isArray(obj)) {
    if (key === "size") return obj.length;
    if (key === "first") return obj[0];
    if (key === "last") return obj[obj.length - 1];
    const idx = typeof key === "number" ? key : /^-?\d+$/.test(String(key)) ? Number(key) : NaN;
    if (!Number.isNaN(idx)) {
      const real = idx < 0 ? obj.length + idx : idx;
      return real >= 0 && real < obj.length ? obj[real] : undefined;
    }
    return undefined;
  }
  if (typeof obj === "string") {
    if (key === "size") return obj.length;
    const idx = typeof key === "number" ? key : /^-?\d+$/.test(String(key)) ? Number(key) : NaN;
    if (!Number.isNaN(idx)) {
      const real = idx < 0 ? obj.length + idx : idx;
      return real >= 0 && real < obj.length ? obj[real] : undefined;
    }
    return undefined;
  }
  if (obj instanceof Map) {
    if (obj.has(key)) return obj.get(key);
    if (key === "size") return obj.size;
    return undefined;
  }
  if (typeof obj === "object") {
    const k = String(key);
    if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k];
    if (k === "size") return Object.keys(obj).length;
    if (k === "first") {
      const firstKey = Object.keys(obj)[0];
      return firstKey === undefined ? undefined : [firstKey, obj[firstKey]];
    }
    if (k === "last") {
      const keys = Object.keys(obj);
      const lastKey = keys[keys.length - 1];
      return lastKey === undefined ? undefined : [lastKey, obj[lastKey]];
    }
    return undefined;
  }
  return undefined;
}

function hashEntries(obj: any): [any, any][] {
  if (obj instanceof Map) return [...obj.entries()];
  return Object.keys(obj).map((k) => [k, obj[k]]);
}

export function isTruthy(value: any): boolean {
  return !(value === null || value === undefined || value === false);
}

function liquidEquals(a: any, b: any): boolean {
  if (a === EMPTY) return isEmptyValue(b);
  if (b === EMPTY) return isEmptyValue(a);
  if (a === BLANK) return isBlankValue(b);
  if (b === BLANK) return isBlankValue(a);
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a === null || b === null) return a === b;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => liquidEquals(v, b[i]));
  }
  return a === b;
}

function isEmptyValue(v: any): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "string" || Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v).length === 0;
  return false;
}

function isBlankValue(v: any): boolean {
  if (v === null || v === undefined || v === false) return true;
  if (typeof v === "string") return v.trim().length === 0;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v).length === 0;
  return false;
}

/** Split a condition into [operand, (and|or), operand, ...] at top level. */
function splitLogical(cond: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  let i = 0;
  while (i < cond.length) {
    const ch = cond[i];
    if (quote) {
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    if (depth === 0 && /\s/.test(ch)) {
      const m = /^\s+(and|or)\s+/.exec(cond.slice(i));
      if (m) {
        parts.push(cond.slice(start, i).trim());
        parts.push(m[1]);
        i += m[0].length;
        start = i;
        continue;
      }
    }
    i++;
  }
  parts.push(cond.slice(start).trim());
  return parts.filter((p) => p !== "");
}

/** Evaluate a Liquid boolean expression (no parentheses, right-associative). */
export function evalCondition(cond: string, ctx: Context): boolean {
  const parts = splitLogical(cond);
  if (parts.length === 1) return evalComparison(parts[0], ctx);
  // Evaluate right to left: a or b and c  ==  a or (b and c)
  let acc = evalComparison(parts[parts.length - 1], ctx);
  for (let i = parts.length - 2; i >= 1; i -= 2) {
    const op = parts[i];
    const left = evalComparison(parts[i - 1], ctx);
    acc = op === "and" ? left && acc : left || acc;
  }
  return acc;
}

function evalComparison(expr: string, ctx: Context): boolean {
  const parts = splitComparison(expr);
  if (parts.length === 1) return isTruthy(evalAtom(parts[0], ctx));
  const left = evalAtom(parts[0], ctx);
  const op = parts[1];
  const right = evalAtom(parts[2], ctx);
  switch (op) {
    case "==":
      return liquidEquals(left, right);
    case "!=":
    case "<>":
      return !liquidEquals(left, right);
    case "contains":
      return containsCheck(left, right);
    case ">":
    case "<":
    case ">=":
    case "<=": {
      const a = left;
      const b = right;
      if (a === null || a === undefined || b === null || b === undefined) return false;
      if (op === ">") return a > b;
      if (op === "<") return a < b;
      if (op === ">=") return a >= b;
      return a <= b;
    }
    default:
      throw new Error(`Liquid error (${ctx.file}): unknown operator "${op}" in "${expr}"`);
  }
}

function containsCheck(left: any, right: any): boolean {
  if (left === null || left === undefined) return false;
  if (typeof left === "string") return left.includes(stringify(right));
  if (Array.isArray(left)) return left.some((item) => liquidEquals(item, right));
  if (typeof left === "object") return Object.prototype.hasOwnProperty.call(left, stringify(right));
  return false;
}

function splitComparison(expr: string): string[] {
  // Find first comparison operator at top level, outside quotes.
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    if (depth !== 0) continue;
    const two = expr.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<>" || two === ">=" || two === "<=") {
      return [expr.slice(0, i).trim(), two, expr.slice(i + 2).trim()];
    }
    if (ch === ">" || ch === "<") {
      return [expr.slice(0, i).trim(), ch, expr.slice(i + 1).trim()];
    }
    if (/\s/.test(ch) && expr.startsWith("contains", i + 1)) {
      const before = expr.slice(0, i);
      const after = expr.slice(i + 1 + "contains".length);
      if (before.trim() !== "" && /^\s/.test(after)) {
        return [before.trim(), "contains", after.trim()];
      }
    }
  }
  return [expr.trim()];
}

export function stringify(value: any): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return formatRubyDate(value);
  if (Array.isArray(value)) return value.map(stringify).join("");
  if (typeof value === "object") {
    if (typeof value.toString === "function" && value.toString !== Object.prototype.toString) {
      return String(value);
    }
    return (
      "{" +
      hashEntries(value)
        .map(([k, v]) => `${JSON.stringify(k)}=>${inspect(v)}`)
        .join(", ") +
      "}"
    );
  }
  return String(value);
}

function inspect(v: any): string {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(inspect).join(", ") + "]";
  if (typeof v === "object") {
    return "{" + hashEntries(v).map(([k, val]) => `${inspect(k)}=>${inspect(val)}`).join(", ") + "}";
  }
  return String(v);
}

export function formatRubyDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${sign}${oh}${om}`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export class Template {
  nodes: Node[];
  file: string;
  constructor(source: string, file = "<string>") {
    this.file = file;
    this.nodes = new Parser(tokenize(source, file), file).parseAll();
  }

  render(ctx: Context): string {
    return renderNodes(this.nodes, ctx);
  }
}

export function renderNodes(nodes: Node[], ctx: Context): string {
  let out = "";
  for (const node of nodes) {
    const html = renderNode(node, ctx);
    if (html instanceof BreakSignal) throw html;
    if (html instanceof ContinueSignal) throw html;
    out += html;
  }
  return out;
}

function renderNode(node: Node, ctx: Context): string | BreakSignal | ContinueSignal {
  switch (node.kind) {
    case "text":
      return node.text;
    case "output":
      try {
        return stringify(evalFiltered(node.expr, ctx));
      } catch (e) {
        const msg = (e as Error).message;
        if (msg.startsWith("Liquid error")) throw e;
        throw liquidError(ctx.file, node.line, `${msg} in {{ ${node.expr} }}`);
      }
    case "assign":
      ctx.set(node.name, evalAssignExpr(node.expr, ctx));
      return "";
    case "capture":
      ctx.set(node.name, renderNodes(node.body, ctx));
      return "";
    case "if": {
      for (const branch of node.branches) {
        if (branch.cond === null) return renderNodes(branch.body, ctx);
        const ok = evalCondition(branch.cond, ctx);
        if (branch.negate ? !ok : ok) return renderNodes(branch.body, ctx);
      }
      return "";
    }
    case "for":
      return renderFor(node, ctx);
    case "include":
      return renderInclude(node, ctx);
    case "highlight": {
      const code = renderNodes(node.body, ctx);
      if (!ctx.options.highlight) {
        return `<pre><code>${escapeHtml(code)}</code></pre>`;
      }
      return ctx.options.highlight(code, node.lang);
    }
    case "break":
      throw new BreakSignal();
    case "continue":
      throw new ContinueSignal();
  }
}

function evalForCollection(expr: string, ctx: Context): any[] {
  const value = expr.includes("|") ? evalFiltered(expr, ctx) : evalAtom(expr, ctx);
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.slice();
  if (typeof value === "string") return value.length === 0 ? [] : [value];
  if (value instanceof Map) return [...value.entries()];
  if (typeof value === "object") return hashEntries(value);
  return [];
}

function renderFor(node: Extract<Node, { kind: "for" }>, ctx: Context): string {
  let items = evalForCollection(node.collection, ctx);
  if (node.params.reversed) items = items.reverse();
  const offset = node.params.offset ? Number(evalFiltered(node.params.offset, ctx)) || 0 : 0;
  const limit = node.params.limit ? Number(evalFiltered(node.params.limit, ctx)) : null;
  if (offset > 0) items = items.slice(offset);
  if (limit !== null && !Number.isNaN(limit)) items = items.slice(0, limit);

  if (items.length === 0) {
    return node.elseBody ? renderNodes(node.elseBody, ctx) : "";
  }

  const length = items.length;
  const parentForloop = ctx.get("forloop");
  ctx.push({});
  let out = "";
  try {
    for (let i = 0; i < length; i++) {
      const loop: LoopInfo = {
        name: node.varName,
        length,
        index: i + 1,
        index0: i,
        rindex: length - i,
        rindex0: length - i - 1,
        first: i === 0,
        last: i === length - 1,
      };
      const scope = ctx.scopes[ctx.scopes.length - 1];
      scope["forloop"] = loop;
      scope[node.varName] = items[i];
      try {
        out += renderNodes(node.body, ctx);
      } catch (e) {
        if (e instanceof BreakSignal) break;
        if (e instanceof ContinueSignal) continue;
        throw e;
      }
    }
  } finally {
    ctx.pop();
    void parentForloop;
  }
  return out;
}

function renderInclude(node: Extract<Node, { kind: "include" }>, ctx: Context): string {
  let name = node.template;
  if (name.includes("{{")) {
    // Dynamic include name: render the embedded output expressions first.
    name = renderInline(name, ctx);
  }
  const loader = ctx.options.loadInclude;
  if (!loader) throw liquidError(ctx.file, node.line, "includes are not enabled");
  const source = loader(name);
  if (source === null || source === undefined) {
    throw liquidError(ctx.file, node.line, `included file "${name}" was not found in _includes`);
  }
  const params: Record<string, any> = {};
  for (const p of node.params) {
    params[p.name] = evalAtom(p.value, ctx);
  }
  let template = ctx.options.templateCache?.get(name);
  if (!template) {
    template = new Template(source, `_includes/${name}`);
    ctx.options.templateCache?.set(name, template);
  }
  const child = ctx.child({ include: params });
  try {
    return template.render(child);
  } catch (e) {
    if (e instanceof BreakSignal || e instanceof ContinueSignal) throw e;
    throw e;
  }
}

/** Render output tags contained in a small string, without creating a full template tree. */
function renderInline(str: string, ctx: Context): string {
  return str.replace(/\{\{-?([\s\S]*?)-?\}\}/g, (_m, expr) => stringify(evalFiltered(expr.trim(), ctx)));
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}