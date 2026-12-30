import { parseYaml } from "./config.ts";

export interface FrontMatter {
  data: Record<string, any>;
  content: string;
  hasFrontMatter: boolean;
}

const FRONT_MATTER_RE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/;

/**
 * Split a file into YAML front matter and body, like Jekyll's
 * `Jekyll::Document` / `Jekyll::Page` readers.
 */
export function parseFrontMatter(raw: string, file = "<input>"): FrontMatter {
  const match = FRONT_MATTER_RE.exec(raw);
  if (!match) return { data: {}, content: raw.replace(/\r\n/g, "\n"), hasFrontMatter: false };
  let data: Record<string, any>;
  try {
    data = parseYaml(match[1]);
  } catch (e) {
    throw new Error(`Invalid YAML front matter in ${file}: ${(e as Error).message}`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) data = {};
  return { data, content: raw.slice(match[0].length).replace(/\r\n/g, "\n"), hasFrontMatter: true };
}