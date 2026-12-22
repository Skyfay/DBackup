# Marketing Website

`dbackup-website`, the public site at dbackup.app. Next.js 16 App Router with `output: "export"` and `trailingSlash: true`, so it builds to a static bundle in `out/` and ships to Cloudflare. A workspace of its own with its own `pnpm-lock.yaml`.

```bash
pnpm dev     # local dev server
pnpm build   # static export to out/
pnpm type    # tsc --noEmit
pnpm lint    # eslint
```

## Layout

```
src/app/(en)/              English routes at the root: /, /blog, /blog/[slug], /blog/rss.xml, /roadmap, /integrations, /integrations/[slug], and the social cards og.png
src/app/(de)/de/           The same routes in German under /de/
src/app/                   robots.ts, sitemap.ts, global-not-found.tsx and globals.css, shared by both languages
src/components/pages/      One component per page, with its metadata, taking the locale. The route files only wrap them
src/i18n/                  config.ts, translate.ts, provider.tsx and messages/en.json, de.json
src/components/site/       Header, menu, footer, home sections, blog and roadmap parts
src/content/blog/          Posts as <slug>.mdx, translations as <slug>.de.mdx
src/lib/                   blog, content, integrations, highlight, roadmap, seo, site, utils
```

## Effects on touch screens

The effects live in `components/site/fx.tsx` and `globals.css`, and two `@media (hover: none)` blocks there keep iOS Safari from freezing:

- Every endless animation of a big element carries a class the first block stops, like `fx-floor` or `fx-drift`. A new effect joins that list. `fx-border` on a spinning conic layer is left out there instead, since a border standing still at a random angle looks broken. The marquees keep moving, a shifted layer costs the main thread nothing.
- `html` carries `touch-action: manipulation`, so iOS does not hold taps back while it waits for a double tap.
- Decorative layers may reach past the screen, and on touch screens the stand-in of a glow reaches twice its blur further. `<main>` in `RootShell` clips them sideways with `overflow-x: clip`, since on `body` alone mobile browsers let the page scroll sideways anyway. A grid that only sets its columns from `lg` gets `grid-cols-1` below it, or a `truncate` inside sizes the column to the full length of its text.
- No `filter: blur()` goes on a big element without a stand-in from the second block. iOS Safari draws a blur on the main thread, again whenever anything near it repaints, and the large blurred layers held the page for seconds on an iPhone. `will-change` does not save a layer wider than about 1280px with its blur. A soft light is a `Glow` or carries `fx-glow` with `--glow` and `--glow-blur` (touch screens draw a radial gradient instead), a gradient that only gets softer carries `fx-haze` (touch screens drop the blur), and anything else carries `fx-halo` (touch screens leave it out).

## Languages

English lives at `/`, German under `/de/`, with no middleware since the export is static. Each language is a route group with its own root layout, both rendering `RootShell`, so `<html lang>` is right in the HTML. A new page gets a component in `components/pages/` and a route file in both groups. A new language gets its route group, its message file and its entry in `LOCALES`.

- **Copy goes through the messages**, never into the JSX. `src/i18n/messages/en.json` is the source and the type of every key, `de.json` mirrors it key by key and falls back to English for a missing one. The files are i18next JSON, nested keys with `_one` and `_other` for plurals and `{name}` placeholders, so Weblate reads them as they are. `t.rich()` turns tags like `<shine>`, `<link>`, `<code>` and `<br>` into elements. German addresses the reader with "Sie" and writes ß.
- A group of keys and a text never share a name: `roadmap.shipped` is the group of shipped entries, the heading is `roadmap.shippedTitle`.
- Server components call `createTranslator(locale)` and take `locale` as a prop, client components call `useI18n()`, which also gives `path()`. Every internal link goes through `localePath` or `path`.
- `LANGUAGE_SCRIPT` runs in the head before the first paint. Auto follows the first language of the browser the site has, a language picked in the switcher wins and is kept in localStorage as `dbackup-lang`, and crawlers stay on the page they asked for. It is plain ES5 inside a template string, so a regex needs its backslashes doubled.
- Terminal output, log lines, commands, file names and the names of products and adapters stay as they are in every language. The words of the app in the demos are keys. An adapter whose name is a word, like Local Filesystem, carries a `labelKey`.
- The roadmap keeps only structure in `src/lib/roadmap.ts`. Its text lives under `roadmap.items.<slug>`, `roadmap.shipped.<slug>` and `roadmap.milestones.<slug>`, and a slug without messages does not compile.

## Blog

A post is `src/content/blog/<slug>.mdx` with `title`, `date`, `excerpt`, `tags`, `author` and a `cover` with a `tone`. The author is a GitHub username, its avatar shows beside the post. A translation sits beside it as `<slug>.de.mdx` with only `title`, `excerpt` and optionally `tags`. Without a translation the German page shows the English text with a notice, marks it `lang="en"` and points its canonical at the English page.

A post can list the databases it talks about under `databases`, by the slugs of their pages. They are linked in a card at the end of the post, in every language.

A post page takes the color of its `tone` through `data-post-tone` and the `--post-*` variables in `globals.css`, Tailwind knows it as the color `post`. An illustration sits in `public/blog/<slug>.webp` (2400 by 1260) with its social card `public/blog/<slug>.jpg` (1200 by 630). They are drawn in the color of the post on the Blog page of the DBackup Illustrations canvas, with almost no text, so one picture serves every language.

## Integrations

`/integrations/` lists every adapter of `src/lib/content.ts` with a search, and `/integrations/<slug>/` is the page of one database, for the slugs in `DATABASE_SLUGS` of `src/lib/integrations.ts`. That file holds what reads the same in every language: the demo run, the archive, the commands of the Recovery Kit, the compose service and the login snippet. The text of a page lives under `integrations.db.<slug>`, a card under `integrations.cards.<adapter>` and the line under a storage or notification adapter under `integrations.kinds.<adapter>`, and a slug or adapter without its keys does not compile. Snippets are highlighted by `highlight()` during the export, so no highlighter ships to the browser.

Every fact on these pages comes from the code of the adapter, never from the docs alone, which lag behind in places. A version range the code does not check is written as the range the docs support, next to the versions the `core` profile of the dev lab runs, from `DATABASES` in `lab/src/catalog.ts`. A new page gets its slug, its data, its messages in both languages and its slug in `databases` of the posts that talk about it. The footer, the sitemap and the answer on the supported databases on the home page pick it up from `DATABASE_SLUGS`, the answer through a tag named after the slug.

## Releases

A minor or major release adds its entry at the top of `SHIPPED_ITEMS` in `src/lib/roadmap.ts`, with `changelogAnchor` set to its tag (`v5.2.0`, the anchor the changelog page gives a GitHub release) and its text under `roadmap.shipped.<slug>` in both message files. Releases up to v5.1.0 keep the anchors of their headings in `docs/changelog.md`. The roadmap, the latest version in the menu and the New pill on the home page all read that list. The lint guard `tests/unit/lint-guards/website-latest-release.test.ts` fails until the entry exists and names the anchor to use. The site deploys from `main`, so the entry belongs in the release pull request itself: add it to the branch the release bot opens, once the bot has set the version in `package.json`.

## SEO

`pageMetadata()` in `src/lib/seo.ts` sets the title, the description, the canonical, the hreflang alternates and the social cards of a page, and every page builds its metadata with it. The cards are route handlers at `og.png` and `blog/[slug]/og.png`, since a `.png` path makes the host send them as images. The sitemap lists every language a page exists in, with x-default, trailing slashes and a lastmod only where a real date exists. The 404 page is `app/global-not-found.tsx`, served through `not_found_handling` in `wrangler.jsonc`.

Changelog scope for anything in this directory is `**website**`.
