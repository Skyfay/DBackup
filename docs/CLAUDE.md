# Documentation

VitePress wiki in `docs/`. Content language is English. Tone is clear, concise, and practical - written for self-hosters and sysadmins. No marketing fluff, no restating the obvious.

Local preview: `pnpm docs:dev`.

## Adapter guide template

Every adapter guide (sources, destinations, notifications) follows this section order. Omit a section only when it genuinely does not apply.

```markdown
# Adapter Name

One-sentence description of what this adapter does.

## Supported Versions        (databases only)

Version table.

## Prerequisites             (if needed)

CLI tools, external accounts, or setup required BEFORE configuring in DBackup.

## Configuration

| Field | Description | Default | Required |
| :--- | :--- | :--- | :--- |
| **Field Name** | What it does | `default` | ✅ / ❌ |

## Setup Guide

Numbered steps to configure this adapter in DBackup.
External setup (e.g. "Create Discord webhook") goes in as sub-steps.

## How It Works            (optional, only if non-obvious)

Brief explanation of the backup/upload/notification process.

## Troubleshooting

### Problem Title

\`\`\`
Error message or symptom
\`\`\`

**Solution:** Concrete fix.

## Next Steps

2-3 links to related pages (encryption, retention, restore).
```

### Rules

1. **One config table.** Do not split into "Basic" and "Advanced". One table, all fields.
2. **Required column** on every config table (✅ / ❌).
3. **Field names match the UI exactly.** Use the label a user actually sees.
4. **Provider examples go in `<details>` blocks** - Gmail, MinIO, Synology, and similar external setups.
5. **No comparison tables in individual guides.** Comparisons belong on the category index page.
6. **No "Best Practices" laundry lists.** Fold tips into `::: tip` callouts where they are relevant, or drop them.
7. **Max 5 troubleshooting entries.** Cover errors users actually hit.
8. **100-200 lines per guide.** Past 250 lines, something needs cutting or splitting.

## Index pages

Each category (sources, destinations, notifications) has an index page with a table of all adapters and links, a brief "Choosing" section, shared setup steps if any, and links to the individual guides.

## Content principles

- **Verify every claim against the code.** Config fields, defaults, and feature claims must match `src/lib/adapters/definitions/` and the adapter implementation. Do not document a field that does not exist.
- **Do not document external products.** Link to official docs instead of explaining Gmail, AWS IAM, or Nginx.
- **One source of truth.** Link rather than repeat.
- **Screenshots are optional.** Only when the UI flow is genuinely confusing.

## The changelog page

`docs/changelog.md` holds the releases up to v5.1.0 with the anchors the website and old links point at, so leave them as they are. `<Releases after="v5.1.0" />` above them loads every later GitHub release in the browser, with the tag as its anchor (`#v5.2.0`). A pull request never touches the page for its entry, see Releases and pull requests in the root [CLAUDE.md](../CLAUDE.md).
