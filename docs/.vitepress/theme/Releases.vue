<script setup lang="ts">
// The releases since the switch to GitHub Releases (the `after` prop, like v5.1.0), loaded in the
// browser when the changelog page is opened, so a release shows up there the moment it is published
// (the site is built before the release exists). The older releases stay written out in
// changelog.md below this component.
// The release notes are Markdown written from pull requests, with bare `#123` and `@login` as
// GitHub writes them. They are rendered without raw HTML:
// markdown-it with `html: false` escapes every tag.
import MarkdownIt from "markdown-it"
import { onMounted, ref } from "vue"

const props = defineProps<{ after?: string }>()

const REPO = "Skyfay/DBackup"
const RELEASES_URL = `https://github.com/${REPO}/releases`
const API = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const CACHE_KEY = "dbackup-docs-releases"
const CACHE_MS = 10 * 60 * 1000
const MAX_PAGES = 5

type Release = { name: string; tag: string; date: string | null; prerelease: boolean; url: string; html: string }
type ApiRelease = { name: string | null; tag_name: string; published_at: string | null; prerelease: boolean; draft: boolean; html_url: string; body: string | null }

const releases = ref<Release[]>([])
const state = ref<"loading" | "ready" | "error">("loading")

const md = new MarkdownIt({ html: false, linkify: true, typographer: false })
// Links leave the docs in a new tab and pass nothing on.
const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options))
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  const href = tokens[i].attrGet("href") ?? ""
  if (/^https?:\/\//.test(href)) {
    tokens[i].attrSet("target", "_blank")
    tokens[i].attrSet("rel", "noopener noreferrer")
  }
  return defaultLinkOpen(tokens, i, options, env, self)
}

// GitHub alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) as the custom
// blocks of VitePress, the way VitePress renders them in its own pages. The title is a fixed word,
// never text from the notes.
const ALERTS: Record<string, string> = { note: "NOTE", tip: "TIP", important: "IMPORTANT", warning: "WARNING", caution: "CAUTION" }
md.core.ruler.after("block", "github-alerts", (state) => {
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "blockquote_open") continue
    const open = tokens[i]
    let end = i + 1
    while (end < tokens.length && (tokens[end].type !== "blockquote_close" || tokens[end].level !== open.level)) end++
    const first = tokens.slice(i, end).find((t) => t.type === "inline")
    const match = first ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i.exec(first.content) : null
    if (!first || !match || end === tokens.length) continue
    first.content = first.content.slice(match[0].length)
    open.type = "github_alert_open"
    open.meta = { type: match[1].toLowerCase() }
    tokens[end].type = "github_alert_close"
  }
})
md.renderer.rules.github_alert_open = (tokens, i) => {
  const type = tokens[i].meta.type as string
  return `<div class="${type} custom-block github-alert"><p class="custom-block-title">${ALERTS[type]}</p>\n`
}
md.renderer.rules.github_alert_close = () => "</div>\n"

/**
 * `@login` and `#123` outside code spans as links, as GitHub shows them: a login to its profile
 * (a bot to its app), a number to its pull request or issue (GitHub forwards one to the other).
 */
function linkReferences(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .split("`")
        .map((part, i) =>
          i % 2
            ? part
            : part
                .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\[bot\]/g, "$1[@$2\\[bot\\]](https://github.com/apps/$2)")
                .replace(/(^|[\s(])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\b(?!\[)/g, "$1[@$2](https://github.com/$2)")
                .replace(/(^|[\s(])#(\d+)\b/g, `$1[#$2](https://github.com/${REPO}/issues/$2)`),
        )
        .join("`"),
    )
    .join("\n")
}

/**
 * One heading level down, outside code blocks: the release name is the h2 of the page, so
 * "What's Changed" (`## …`) becomes its h3 and the sections (`### …`) h4.
 */
function demoteHeadings(text: string): string {
  let fence = false
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence
      return !fence && /^#{1,5} /.test(line) ? `#${line}` : line
    })
    .join("\n")
}

function toRelease(r: ApiRelease): Release {
  return {
    name: r.name?.trim() || r.tag_name,
    tag: r.tag_name,
    date: r.published_at,
    prerelease: r.prerelease,
    url: r.html_url,
    html: md.render(linkReferences(demoteHeadings(r.body ?? ""))),
  }
}

async function fetchAll(): Promise<ApiRelease[]> {
  const all: ApiRelease[] = []
  let url: string | null = API
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await fetch(url, { headers: { Accept: "application/vnd.github+json" } })
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    all.push(...((await res.json()) as ApiRelease[]))
    url = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null
  }
  return all
}

/** The releases from this tab's cache (GitHub allows 60 unauthenticated requests an hour), or from GitHub. */
async function load(): Promise<ApiRelease[]> {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as { at: number; data: ApiRelease[] } | null
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.data
  } catch {
    // A broken cache entry is fetched again.
  }
  const data = await fetchAll()
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), data }))
  } catch {
    // Storage full or off: the next visit fetches again.
  }
  return data
}

/** The parts of a tag `vX.Y.Z` or `vX.Y.Z-beta.N`, or null for any other tag. */
function parseTag(tag: string): { core: number[]; pre: string | null } | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(tag)
  return match ? { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? null } : null
}

/** Whether `tag` is a later version than `after` (a prerelease comes before its release). */
function isAfter(tag: string, after: string): boolean {
  const a = parseTag(tag)
  const b = parseTag(after)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i]
  if (a.pre === b.pre) return false
  if (a.pre === null) return true
  if (b.pre === null) return false
  return a.pre.localeCompare(b.pre, "en", { numeric: true }) > 0
}

function formatDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric" }) : ""
}

onMounted(async () => {
  try {
    releases.value = (await load())
      .filter((r) => !r.draft && (!props.after || isAfter(r.tag_name, props.after)))
      .map(toRelease)
    state.value = "ready"
  } catch {
    state.value = "error"
  }
})
</script>

<template>
  <div class="releases">
    <p v-if="state === 'loading'" class="releases-status">Loading the releases from GitHub…</p>
    <div v-else-if="state === 'error'" class="tip custom-block">
      <p>The releases could not be loaded from GitHub just now. Read them on <a :href="RELEASES_URL" target="_blank" rel="noopener noreferrer">GitHub Releases</a>.</p>
    </div>
    <section v-for="release in releases" v-else :key="release.tag" class="release">
      <h2 :id="release.tag">
        <a :href="release.url" target="_blank" rel="noopener noreferrer">{{ release.name }}</a>
        <Badge v-if="release.prerelease" type="warning" text="Prerelease" />
        <a class="header-anchor" :href="`#${release.tag}`" :aria-label="`Permalink to ${release.name}`"></a>
      </h2>
      <p v-if="release.date" class="release-date">{{ formatDate(release.date) }}</p>
      <!-- Rendered by markdown-it with html: false, so the notes cannot inject markup. -->
      <div class="release-body" v-html="release.html"></div>
    </section>
  </div>
</template>

<style scoped>
.releases-status,
.release-date {
  color: var(--vp-c-text-2);
}

.release-date {
  margin-top: -8px;
  font-size: 14px;
}

.release h2 a:not(.header-anchor) {
  color: inherit;
  text-decoration: none;
}
</style>
