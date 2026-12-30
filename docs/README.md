## Building the documentation

The documentation site is built with a Bun port of Jekyll (`docs/_bun/`). It reads the original Jekyll templates (Liquid layouts, includes, `_data`, `_posts` and pages) and writes the static site to `docs/_site`. Ruby and Jekyll are no longer required.

1. Install [Bun](https://bun.sh/) (1.1 or newer).
2. From the repository root, run `bun install` once.
3. From `docs/`, run `bun run docs:build` to build `_site`.

## Viewing the documentation locally

1. `cd` into the `docs/` directory and run `bun install` once.
2. Build the docs CSS and the site assets:
   ```
   bun run bulma-sass
   bun run deploy
   ```
3. Start the Bun docs server:
   ```
   bun run docs:serve
   ```

This starts an HTTP server at `http://localhost:4000/` that serves `_site` (pretty URLs like `/documentation/elements/button/` work out of the box). When files under `docs/` change, the server rebuilds the site and refreshes the browser through server-sent events. Useful options:

```
bun _bun/cli.ts serve --port 4000 --host 127.0.0.1 --open
bun _bun/cli.ts build --source docs --dest docs/_site
bun _bun/cli.ts clean
```

In your main shell session, if you change anything about the Bulma Sass or CSS, run `bun run start` from the repository root to rebuild `css/bulma.css` (or `bun run bulma-sass` from `docs/`). The running docs server picks up the new CSS automatically.

`bun run start` from `docs/` still watches `website.scss` and rebuilds `assets/css/website.css`; run `bun run deploy` afterwards to regenerate `website.min.css` and `_data/asset_hash.json`, or simply restart `bun run docs:serve`.

## Running the end-to-end tests

The Playwright tests in `docs/e2e/` check the computed styles of the pages in `docs/cyp/`. The expected values live in `docs/e2e/values.js`.

1. `cd` into the `docs/` directory and run `bun install`
1. Install the browser used by the tests: `bunx playwright install chromium`
1. Run the tests with `bun run test:e2e`, or explore them with `bun run test:e2e:ui`

Playwright builds the Bulma CSS used by the test pages and starts `bun _bun/cli.ts serve` on `http://127.0.0.1:4000` by itself. If a server is already running on that port it is reused: in that case, run `bun run bulma-sass` yourself after changing the Bulma Sass.