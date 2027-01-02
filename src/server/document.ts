import { DOCUMENT_ANSWER_ID, type DocumentAnswer } from "@/lib/core/document-answer";
import { THEME_SCRIPT } from "@/lib/core/theme-script";

interface DocumentParts {
    title: string;
    /** The tags that start the pages, see `ClientFiles`. */
    head: string;
    /** What the first page shows, so it need not ask for it. */
    answer?: DocumentAnswer;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);

/** JSON inside a script element, where only a `<` could end the element or open a comment. */
const scriptJson = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** The document around the pages. Everything the viewer sees is rendered in the browser, by `src/client/main.tsx`. */
export function writeDocument({ title, head, answer }: DocumentParts): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="Manage your database backups easily.">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/logo.svg">
<script>${THEME_SCRIPT}</script>
${head}
</head>
<body class="antialiased">
<div id="app"></div>
<noscript>DBackup needs JavaScript.</noscript>
${answer ? `<script type="application/json" id="${DOCUMENT_ANSWER_ID}">${scriptJson(answer)}</script>\n` : ""}</body>
</html>
`;
}
