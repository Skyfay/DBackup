# UI and Design System

**These rules govern every `.tsx` file in the project.** How the dashboard looks (cards, numbers, tones, dialogs, charts) is in [pages/CLAUDE.md](pages/CLAUDE.md), read it before you build or restyle anything a user sees.

Check `src/components/ui/` for an existing primitive first. A raw `<div>` where a primitive exists is the most common source of visual drift here.

## 1. ScrollArea

**Any container that can overflow uses `<ScrollArea>`, never a raw `overflow-y-auto` div**, which renders the native scrollbar next to the styled one.

- **A max-height goes on the viewport, not the root.** The viewport is the element that scrolls, and its `100%` cannot resolve against a parent with only a `max-height`, so a `max-h-*` on the root fails silently:

  ```tsx
  <ScrollArea className="*:data-[slot=scroll-area-viewport]:max-h-[calc(90vh-9rem)]">
  ```

- **In a flex parent it is `className="flex-1 min-h-0"`.** Without `min-h-0` the page grows instead of scrolling.
- Text inside truncates at the width it is given, unless the area is `horizontal`.
- `viewportRef` (our addition) scrolls from code, like to the end of a live log.

## 2. Dialogs

```tsx
<DialogContent tone="create" showCloseButton={false} className={cn(DIALOG_SURFACE, "sm:max-w-xl")}>
    <DialogHead tone="create" icon={KeyRound}>
        <DialogTitle className="text-base">New credential profile</DialogTitle>
        <DialogDescription className={dialogNoteClass("create")}>What this dialog is for</DialogDescription>
    </DialogHead>

    <ScrollArea className="*:data-[slot=scroll-area-viewport]:max-h-[calc(95dvh-9.5rem)]">
        <div className="space-y-4 p-5">{/* body */}</div>
    </ScrollArea>

    <div className={cn(DIALOG_FOOTER, "flex justify-end gap-2")}>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={submit} disabled={isSaving}>
            {isSaving && <Loader2 className="animate-spin" />}
            Save changes
        </Button>
    </div>
</DialogContent>
```

- The parts come from `@/components/ui/confirm-dialog`. Only the body scrolls, and its max-height subtracts head and foot from the `95dvh` of the dialog.
- Every `DialogContent` needs a description, `className="sr-only"` when the design shows none, or `aria-describedby={undefined}`.
- A dialog opened from inside a form may hold a `<form>` of its own, but only inside `DialogContent`, which stops the submit from reaching the form behind it.
- A confirmation is a `ConfirmDialog`, never a `Dialog`, `window.confirm()` or `alert()`. One about a cancel names its own button with `cancelLabel`, so it never shows two Cancels.

## 3. Forms

`react-hook-form` with `zod`. Reference: `src/components/adapter/connection-form.tsx`.

- Every field has a `<FormMessage />`, or it fails validation silently. Labels are `FormLabel`, or `Label` with `htmlFor` outside a `Form`.
- Numeric inputs use `z.coerce.number()`.
- Submit buttons are disabled while pending and show `<Loader2 className="animate-spin" />`. They take their color from the tone of the dialog.
- **Never put a validated field into a tab that is not rendered.** Its `FormMessage` never appears and submitting seems to do nothing. Mount every part with `forceMount`, hide the inactive ones with `data-[state=inactive]:hidden`, and move to the part with the error in the invalid callback of `handleSubmit`.

## 4. Tables

`DataTable` from `@/components/ui/data-table` for any list of records, a plain `<Table>` for small static data. Reference: `src/components/dashboard/users/users-tab.tsx` with `user-columns.tsx`.

- A list whose records a link opens (`?open=<id>`) calls `useOpenFromLink(rows, open)` with null until its rows loaded.
- Row actions that a right click also offers are declared once as data, like `connectionActions`, and rendered by both the menu button and `renderRowMenu`.
- A table that fills a pane of a card takes `frameless`.
- `Table` already sits in a `ScrollArea horizontal`. Never wrap one in an `overflow-x-auto` box. Rows that scroll under a sticky head take the parts of `ui/table` without the `Table` wrapper, see `Grid` in `database-grids.tsx`.

## 5. Color and dark mode

- Use the semantic tokens, they are theme-aware. `text-muted-foreground` is the default for secondary text and icons.
- `bg-page` is the canvas behind the cards. Never paint a page-level area with `bg-background`, which stays white in light mode for dialogs and outline buttons.
- **A raw palette color always ships a `dark:` variant**, like `bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400`. Prefer a `Badge` variant or a status token.
- Dialogs, popovers, menu entries and buttons of a task take a `tone`, see Color in [pages/CLAUDE.md](pages/CLAUDE.md).
- Popovers, menus, selects, context menus and tooltips bring their own surface (`bg-raised`). A call site sets none.

## 6. Tailwind conventions

- No inline `style`, except for computed values like a progress percentage.
- Standard utilities over arbitrary values, conditional classes through `cn()`, mobile-first.
- No `blur-*` or `filter: blur()` on a large element. iOS Safari draws a blur on the main thread, which holds taps for up to seconds, and `will-change` does not reliably save it. A soft light is a radial gradient. A `backdrop-blur` on a small bar or a dialog overlay is fine.

## 7. Icons

`lucide-react` by default. `@iconify/react` only for brand logos. A new adapter registers its icon in `ADAPTER_ICON_MAP` (`src/components/adapter/utils.ts`), otherwise it gets a generic one. The logos of sign-in providers are local data in `src/components/oidc/provider-logos.ts`, drawn by `ProviderLogo` and `ProviderTile`.

## 8. Dates and numbers

Every user has a `timezone`, a `dateFormat` and a `timeFormat`. Every date or time on the screen goes through the shared formatter, a tooltip and a preview included: `<DateDisplay date={x} />` from `@/components/utils/date-display` as an element, `useDateFormatter()` from `@/hooks/use-date-formatter` for a string.

**Forbidden**: `.toLocaleDateString()`, `.toLocaleTimeString()` and `.toLocaleString()` on a `Date`. They read the browser locale and look right only on your own machine.

**The format tokens are the trap.** `"P"` to `"PPP"`, `"p"`, `"pp"` and their combinations are replaced by the user's preference. A literal like `"dd.MM.yyyy"` is used verbatim and ignores it, so use one only where the context fixes the format, like a filename or a compact axis label.

For numbers, `.toLocaleString()` is fine. Check `formatBytes` and `formatDuration` in `@/lib/utils` first.

## 9. Feedback and loading

- Feedback goes through `toast` from `sonner`, without colors or classes of your own. An error usually needs a toast for the user and a log line for diagnostics.
- A button that loads a list again is `RefreshButton`.
- Copying goes through `copyToClipboard` from `@/lib/clipboard`, which also works over plain HTTP. Show Copied only when it answered true, otherwise `COPY_FAILED` in a toast. Never call `navigator.clipboard` yourself.
- Loading shows a `Skeleton` shaped like the content. An empty state explains itself and offers the primary action where it makes sense.

## 10. Logging in components

Never `console.*`, `logger` from `@/lib/logging/logger` works in the browser too. Log the specific field (`{ userId }`), never a whole session, user or config. Client logs land in the browser console where anyone can read them.

## 11. Pages

- A page is a component in `src/components/pages` around `DashboardPage`, which reads its data from the server and hands it to its children, like `vault-page.tsx`. Everything renders in the browser.
- After a change call `pagesChanged()` from `@/client/page-changes`, which has the open page and the frame read their data again. An action made with `change` does it itself.
- Moving between pages and reading the address goes through `@/client/navigation` and `Link` from `@/client/link`, never through the router itself. A link to a page is a `Link`, an `<a>` loads the whole document again.
- A date from the server is its ISO text. Type it with `PageProps<typeof load>` or `Sent<T>`.
- Permission flags come with the data as booleans like `canManage`. Client checks only hide UI. A control deep inside a form reads the same list with `useCan(PERMISSIONS.X.WRITE)`.

## What is enforced automatically

`tests/unit/lint-guards/` fails the build on a raw overflow container, a `max-h` on the ScrollArea root, locale date formatting, a palette color without `dark:` and `info` outside a running status. A rule sees only a `className=` on the same line, and baselines may only be lowered. Everything else in this guide is on you.
