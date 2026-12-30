import { existsSync, readFileSync } from "fs";
import { join } from "path";

export interface SiteConfig {
  url?: string;
  baseurl?: string;
  exclude?: string[];
  permalink?: string;
  markdown?: string;
  future?: boolean;
  [key: string]: any;
}

/** Read a YAML file with Bun's built-in parser. */
export function parseYaml(text: string): any {
  if (text.trim() === "") return {};
  return Bun.YAML.parse(text) ?? {};
}

/**
 * Load `_config.yml` and optionally merge additional config files, like
 * `jekyll build --config _config.yml,_config.local.yml`.
 */
export function loadConfig(sourceDir: string, configFiles: string[] = []): SiteConfig {
  const files = configFiles.length > 0 ? configFiles : ["_config.yml"];
  let config: SiteConfig = {};
  for (const file of files) {
    const path = join(sourceDir, file);
    if (!existsSync(path)) {
      if (configFiles.length > 0) throw new Error(`Config file not found: ${path}`);
      continue;
    }
    const data = parseYaml(readFileSync(path, "utf8"));
    config = { ...config, ...data };
  }
  if (!Array.isArray(config.exclude)) config.exclude = [];
  if (config.baseurl === undefined) config.baseurl = "";
  return config;
}

/** Jekyll's default permalink style is `date`; the Bulma docs use `pretty`. */
export function permalinkStyle(config: SiteConfig): string {
  const style = config.permalink;
  if (!style || style === "date") return "date";
  if (style === "pretty" || style === "ordinal" || style === "weekdate" || style === "none") return style;
  // A custom template containing placeholders
  return style;
}