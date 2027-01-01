# The look of the dashboard

The visual language of every page under `src/app/dashboard/` and the components it renders. The mechanics (ScrollArea, dialogs, forms, tables, dates, logging) are in [components/CLAUDE.md](../../components/CLAUDE.md), and both apply. Shadcn stays, the look comes from tokens and class choices.

Before you build something, open the component named here for its pattern and follow it. Components without a path are under `src/components/`.

## Page layout

- `layout/dashboard-shell.tsx` pads the content on the `bg-page` canvas. A page adds no outer padding and no background. The breadcrumb names the page, so its `<h1>` is `sr-only`.
- It clips with `overflow-clip`, never `overflow-hidden`. Code can still scroll a hidden box, and `scrollIntoView` then pushes the header out.
- Sections stack with `space-y-4 md:space-y-6`, grids use `gap-4 md:gap-6`. Every grid or flex child that holds text gets `min-w-0`, or a long name widens the page on a phone.
- Every page has a skeleton shaped like it in `pages/loading.tsx`, for its `loading.tsx` and for `DashboardPage`, and exports `metadata` with its title. When the skeleton must not apply to sibling routes, the page moves into a route group. A lint guard checks both.
- A page that fails, or has nothing at all to show, uses `PageProblem`.
- Tabs at the top switch between lists of different records. They are a `PageHead` with `PageTabs`, without counts, and head the card of the list from `md` up. The strip and the table join that card through `joined`, a skeleton or empty state through `JOIN_MIDDLE` or `JOIN_END`, and nothing sits between them. See `vault/keys-tab.tsx`.
- A tab gets an amber or red dot (`TabAttention`) only while its list holds something that is wrong right now and someone can fix, never for a count or something that ran through since.
- A layout that differs between phone and desktop waits for `useIsMobileState()` and shows its skeleton meanwhile, or a phone flashes the desktop version.

## Cards

```tsx
<div className="min-w-0 rounded-xl border bg-card p-4 text-card-foreground shadow-sm md:p-5">
    <div className="flex items-start justify-between gap-3">
        <div>
            <h2 className="font-semibold">Storage by destination</h2>
            <p className="text-sm text-muted-foreground">5.3 GB in 3 destinations</p>
        </div>
        {/* one control, link or timestamp */}
    </div>
    <div className="mt-4">{/* body */}</div>
</div>
```

A card header has the title in sentence case, at most one muted line and at most one control on the right.

## Numbers and text

- Numbers use Geist with `tabular-nums`. `font-mono` is for code, hashes and log output, never for values or labels.
- A headline value is `text-2xl font-semibold tracking-tight tabular-nums md:text-3xl` with its unit split off in small muted text, see `kpi-cards.tsx`.
- A change carries its sign, `+` or `-`. It stays muted unless it is good or bad in itself, like the success rate.
- The numbers of a list or record go into `ExplorerStrip`. Every list with tabs has one. Its icon tile takes a color only when the number needs a look.
- A share of successful runs comes from `successShare`, so every page shows the same number.
- Relative times use `RelativeTime`, absolute ones `DateDisplay`.
- UI text has no em or en dashes. Short facts are joined with a middle dot.

## Color

- Status tokens: `success` for completed, `destructive` for failed, `warning` for partial runs and conflicts, `info` for running and for the newest bar of a chart, nothing else.
- Everything a user acts on takes the color of its task, its tone. A new tone needs a new kind of task, never a new area of the app.

| Tone | Color | Task | Examples |
| :--- | :--- | :--- | :--- |
| `create` | Blue | Adds a new entry | New database, Create job, Clone, the type picker before a form |
| `edit` | Violet | Changes an entry that exists | Edit database, Edit user, Edit template |
| `pick` | Turquoise | Chooses an entry that exists | A saved login, a folder, a file, the databases of a job |
| `filter` | Fuchsia | Narrows what a list shows | The filters of every table |
| `warning` | Amber | Warns before going on, or reports what failed | Save anyway, Restore, the result of a bulk action |
| `destructive` | Red | Loses something | Delete, Remove, Revoke |
| `success` | Green | Reports that all is well | Never on an action |
| `neutral` | Primary | Everything else | Settings, pages, menus, Sign in, Test, Download |

- The tone is set once, where the task starts: `<DialogContent tone="edit">`, `<PopoverContent tone="pick">`, a menu entry's `tone`, `<Button tone="create">`. Everything inside reads it (`bg-tone`, `text-tone`, `border-tone/60`), so nothing picks a task color by hand. A form that adds and edits sets `tone={initialData ? "edit" : "create"}` once.
- Outside a task, switches, checkboxes, radio buttons and picked cards are the soft gray `--control-neutral`. No call site sets a checked color of its own.
- Pages are neutral. Only the button that opens a toned dialog carries its tone, and only the one main action of a view is filled, everything beside it is `outline` or `ghost`. A delete among quiet buttons is `ghost-destructive`, another task there `ghost-tone`.
- A menu entry shows the tone of the dialog it opens. The head of the menu stays neutral.
- People pick their own task colors, so a color always comes from its token. Red text on a red tint is `text-destructive-text`.
- Status colors are used as text, as tints like `border-destructive/30 bg-destructive/5` and as icon tiles like `bg-success/12 text-success`. Sizes, counts, share bars and chart lines stay in `foreground` and `muted-foreground` shades.

How it works is in `docs/developer-guide/core/colors.md`.

## Controls

- A range or view switch is a segmented `Tabs`, not a `Select`. Load the longest range once and cut the shorter ones in the browser, see `upcoming-runs.tsx`.
- Buttons in a card header or banner are `size="sm"` and `outline`, full width on phones. An icon button in a row is `variant="ghost"` with `size-8` and an `aria-label`.
- The New button of a list names what it adds, like New destination, and its dialog has the same title. A list has the same name everywhere.
- A fixed choice whose options differ in what they cost is `ChoiceCards` with a sentence each. A whole number within limits is a `NumberStepper`.
- A setting is a sentence that is true when its switch is on. A flag stored the other way round is turned around in the form. Switches that belong together share a `SwitchList`.

## Lists and rows

- A clickable row is a stretched link (`after:absolute after:inset-0`) with its buttons above it (`relative z-10`), since a button inside a link is invalid HTML. In a DataTable it is `onRowClick`, with a button in the name cell for the keyboard.
- A row button that only matters on hover is hidden from `md` up and always shows below it, since a phone has no hover.
- Rows per page and row height come from the profile through `useTableDefaults`, never from the table. A table whose columns the user picks gets `useTableLayout`.
- A right click opens `renderRowMenu`. On one of several selected rows it offers the actions of the selection. The button at the end of the row stays for keyboard and touch. See `job-menus.tsx`.
- The views of a list are switched with `ViewSwitch`. A phone always gets the cards and no switch. A page whose cards only repeat its table leaves them out of `views`.
- Records seen from several sides, like backups by job and by destination, are one list with a filter per side, not a tab per side.
- Filters that only narrow the list leave `count` out of their options, so each counts what the others leave. When a filter also decides the numbers above the list, rows and counts come from one pure module with `manualFiltering`, see `backup-filters.ts`.
- Quick filters are `QuickFilter` chips beside the search, or one filter named State when they would need a second row.
- Anything at a connection shows whether that connection answers with a dot before its name, see `CopyChip`.
- A list that picks several entries has its search, a checkbox in its head for the entries shown, and a foot with how many are picked. A picked entry that is gone stays on top, so it can be unticked. See `database-checklist.tsx`.
- Data the login may not read shows a quiet note with a lock, never an error toast, see `ClosedNote`.
- A history that can grow long inside a card is a plain `Table` paged from the server, see `server-versions.tsx`.

## Details and pages

- Short details open in a `Sheet` on `bg-card`. More than it holds shows under the list as wide as the page, with the pick in the address, see `destination-details.tsx`.
- A record that is a workspace of its own opens as a page: a back arrow, its name with one line of facts, a `pick` field for another record, its strip, then panes that scroll on their own. See `database-page.tsx`, and `server-page.tsx` for one without panes.
- A record opened from many pages, like a run, carries the page it came from (`runHref(id, from)`), and stepping to its neighbour replaces the address.
- A page of many settings lists its parts on the left with a search. A change waits in `SaveBar`, which names it before and after, and leaving asks first. A part that is a list of records saves at once. A setting two parts show is one stored value, never a second switch. See `settings-client.tsx`.
- A run is told twice, as **Summary** and **Log**. Whatever runs now updates one row in place, never a new line each time. A row opens in one click to all of its lines, never a fold inside a fold. Stages show through `stageLabel`. See `run-center.tsx`.
- An error is told once in plain words, with the raw message in mono, where and when it came up, and a button for the next step, see `ProblemCard`.

## Timelines

- A timeline sits in the card of its DataTable as `aboveRows` and filters the list, whose rows stay hidden until something is picked. The pick shows as a `PickChip`. See `jobs-timeline.tsx`.
- A timeline of days shows as many days as its width has room for, never a switch of 7, 30 or 90 days, see `timeline-nav.tsx`.
- What is planned is dashed, what ran is filled in the color of its outcome.
- Records that belong to a parent sit under a head row per parent, see `databases-timeline.tsx`.

## Banners and charts

- A banner follows `status-banner.tsx` and starts collapsed to its title and one line.
- `ChartContainer` gets a fixed height and full width. Axis text is `fontSize={11}` with `tabular-nums`, without axis or tick lines, the grid horizontal only. Colors come from the tokens through `ChartConfig`, never hex.
- Time is a real time axis or exactly one category per day. One category per measurement warps time. Axis dates use `"MMM d"`, tooltips the user's format. Byte axes step in round units (`byteTicks`).
- Lines are `type="linear"`, a smoothed curve invents a ramp. A measured value over time is one bar per day, and a day nobody measured keeps its empty place.
- A tooltip of a chart is `CHART_TOOLTIP`.

## Dialogs

- A confirmation is a `ConfirmDialog` in the tone of the action. The confirm button names what it does, like "Delete 7 connections", and spins until the request returns.
- The records a dialog is about go into a `DialogItemList`. Rows a bulk action leaves out (`ineligible`) are listed with the reason beforehand.
- A form with more than a handful of fields is split into parts: a list on the left, a `Select` below `md`, a fixed height, a check on complete parts and a count of errors. A part with nothing to choose is left out, and its hidden fields never stop the save. See `connection-form.tsx` and `job-form.tsx`, whose parts are plain data in `*-form-layout.ts`.
- A choice that decides what the rest of a form asks for is a pair of cards, see `connection-mode-choice.tsx`.
- A dialog that creates one of several kinds starts with "Step 1 of 2", a grouped list with a search (`AdapterPickerDialog`) or start cards (`group-start.tsx`). The way back is `DialogBackButton` in the head.
- A field that picks a saved entry is a `PickTrigger` with a `PickList`: entries used by the same kind first, Edit on the row, New and Use none in the foot. New and Edit show only with `useCan`. See `schedule-preset-field.tsx`.
- Existing pickers: `SchedulePicker`, `ConnectionPicker`, `FileBrowserDialog`, `folder-picker-dialog.tsx`, `volume-picker-dialog.tsx`, `encryption-key-picker.tsx`, `user-group-picker.tsx`, `PermissionEditor`.
- A copy of an entry goes through `CloneDialog`, code to copy is a `CodeBlock`.
- A dialog without a main action, like the API trigger or Download, has a `neutral` head and closes with an `outline` Close.
- A bulk action that needs settings opens its own dialog through `dialog` on its `BulkAction` and offers Keep as it is, On and Off, see `destination-alerts-bulk.tsx`.
- A setting that can make backups replace each other, or a change that removes something at many records, shows what happens beside the form, see `file-names-field.tsx` and `retention-consequences.tsx`.
- A secret shown in the clear opens a `warning` dialog that says it was written to the audit log. The request goes out from the click, never from an effect, so a remount does not reveal it twice.
- Popovers and tooltips sit on `bg-raised`, never inverted.

**Deletes.** A key, saved login, connection, job or user moves to Recently deleted through `TrashConfirmDialog`, a bulk delete through `trash` on its `BulkAction`, with `useTrash` for the days, Undo and whether the tick for a permanent delete shows. A delete other records depend on is refused, and its dialog links what holds it. One that only changes other records goes on and says what happens to them. One that loses something nothing else names waits for a checkbox. One that needs a new place for records, like the members of a group, asks for it with `ChoiceCards`.

**Flows of several steps.** Parts that depend on each other in one order are one step at a time (`RestoreSteps`), a page that creates several things stacks its parts as cards (`setup-wizard.tsx`). A page that starts a run which changes something ends in a bar that says in a sentence what it does, and its button asks first (`RestoreBar`).

## All tenants

All tenants reads every tenant and changes none. A page offers no change there and opens the record in its tenant first with `useOpenInTenant`. New asks for the tenant with `TenantPickDialog`, a page of one tenant (`one-tenant-pages.ts`) answers `pickTenant`, and `DashboardPage` asks for it.

## Live data

A page with live state polls with `DashboardRefresh`, any other poll through `useVisibleInterval`, which pauses in a hidden tab. Whatever a poll recomputes must be cheap, see `src/services/dashboard/cache.ts`.

## Before finishing

Check the page at 375px width and in both themes. Loading states are skeletons shaped like the content, and every dialog, popover, menu entry and button of a task carries its tone.
