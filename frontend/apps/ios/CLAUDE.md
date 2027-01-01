# Pantopus iOS — build context

Conventions for screens, networking, and shared archetypes. Keep this short
and current; longer prose lives in `README.md` and `docs/07-frontend-mobile-app.md`.

## MVVM + `@Observable`

- Each feature folder is `Features/<Feature>/` with at minimum a `…View.swift`
  and a `…ViewModel.swift`.
- View-models are `@Observable @MainActor public final class`. Hold a
  `public private(set) var state: <FeatureState>` (a `Sendable` enum with
  cases like `.loading / .loaded(_) / .empty(_) / .error(message:)`) plus any
  fine-grained published fields the view binds to (`activeIntent`,
  `searchText`, …).
- Views are `public struct …View: View` with `@State private var viewModel:
  <ViewModel>` initialised by the caller. **No side effects in views** — kick
  load in `.task { await viewModel.load() }`, kick refetch in
  `.refreshable { await viewModel.refresh() }`.
- Concurrency is strict. Cross-actor work via `Task { @MainActor in … }` or
  `await` only.

## Adding an endpoint

1. Add a static helper to (or create) `Core/Networking/Endpoints/<Feature>Endpoints.swift`.
   Each helper returns an `Endpoint(method:, path:, query:, body:)` and **must**
   carry a doc-comment with the backend route file + line (e.g.
   `Route backend/routes/gigs.js:3608`).
2. DTOs live under `Core/Networking/Models/<Feature>/<Feature>DTOs.swift` —
   one file per feature. Each DTO is `public struct …: Decodable, Sendable,
   Hashable` (Identifiable when it has an `id`).
3. Call from a view-model via `try await APIClient.shared.request(endpoint)`
   — the assignment-target type drives `T` inference. Use the
   `_ = try await client.request(endpoint, as: T.self)` overload only when
   you need to discard the result.

## Snake_case → camelCase

- **REST DTOs:** declare an inner `enum CodingKeys: String, CodingKey` with
  explicit snake_case mappings on every field that differs. `APIClient` does
  **not** apply `convertFromSnakeCase`.
- **Socket payloads:** `SocketClient` **does** apply `convertFromSnakeCase`,
  so DTOs decoded from socket frames omit explicit `CodingKeys`. See
  `ChatDTOs.swift` for both shapes co-existing.

## Shared archetypes

Reuse before building bespoke. The four shells live under `Features/Shared/`:

| Archetype | Contract | When to reuse |
|-----------|----------|---------------|
| **ListOfRows** | `ListOfRowsView<DataSource: ListOfRowsDataSource>`. Data-source protocol exposes `title / topBarAction / tabs / selectedTab / fab / state` + `load() / refresh() / loadMoreIfNeeded()`. Rows are `RowModel`s with typed `RowLeading` / `RowTrailing`. | Any single-list-of-cells screen: My Homes, My Claims, Mailbox list, drawers. |
| **Wizard** | `WizardShell` + `WizardState` + `WizardChrome` (leading control, progress label, secondary CTA) + `WizardStep`. | Multi-step flows with linear progress: Add Home, Claim Ownership, Invite Owner, Disambiguate. |
| **Form** | `FormShell` + `FormState` (per-`FormFieldState` `original / current / error`) + `FormAggregate` (`isDirty / isValid`) + `FormValidation`. | Single-page editors: Edit Profile, simple settings. |
| **ContentDetail** | `ContentDetailShell<HeaderView, BodyView, CTAView>` + `ContentDetailTopBar`. Generic over three slot views. | Read-only detail surfaces that aren't transactional (Pulse post, public profile, mailbox item). |

Build bespoke only when the design's variable middle section or chrome can't
be expressed as a slot in one of these. The T2.6 Transactional Detail shell
(`Features/ContentDetail/ContentDetailShell.swift`) is a separate bespoke
shell for gig/listing/invoice — its sealed `ContentDetailModule` enum is the
canonical example of how to render a backend-driven `jsonb_modules[]`.

## Big screens (iPad and the iPhone Duo)

Every screen uses the big screens of the open iPhone Duo and every iPad window
(upright, sideways, narrow, Split View), "not the same as iPhone simply"
(founder, 2026-12-20). iPhones, and the closed Duo, look exactly as before.
The helpers live in `Core/Design/Components/` (`ReadableColumn`, `WideLayout`,
`SheetFitsContent`, `CenteredClearOfFold`) and `Features/Shared/`; they decide
by the window's width and the Duo's fold, so a screen on them is right on every
size. **No device checks in `Features/`:** no `userInterfaceIdiom`, `UIDevice`
model checks, `UIScreen.main` or size class used as "is this an iPad". Need a
rule the helpers don't give? Add it to the helpers.

**The two gates.** `WideLayout.isBigScreen` is true in every iPad window and on
the open Duo (and flips when the Duo folds); `WideLayout.mayBeBigScreen` is true
on an iPad or a Duo, folded or open (it never flips). `WideLayout.isPad` only
means "an iPad" (column width, wording): don't lay out by it. Pick a different
view *tree* by `mayBeBigScreen` and decide the split inside it by
`isBigScreen` and the room it has, or switch by value (`AnyLayout`, a modifier's
argument). `if isBigScreen { A } else { B }` rebuilds A or B on every fold, so
scroll, focus and typed text are lost; so does the width form,
`GeometryReader { if width >= X { A } else { B } }`, on every turn, resize or
fold. Keep each part in one slot and change only its frame or arguments.

**Measuring a width.** Measure the room a layout is offered, never the parts
that width sizes: a row whose columns get their widths from its own
`.onGeometryChange` can grow but not shrink, so it is cut off when an iPad turns
upright. Put `.frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)`
right before the `.onGeometryChange`; `maxWidth: .infinity` alone isn't enough.

| You are drawing | Use |
|---|---|
| Any screen in a stack | `.readableColumn()` on the stack's first screen and on every `navigationDestination` (inside the stack: outside it has no effect). A cover or sheet with its own `NavigationStack` puts it on the stack's root. |
| A screen of sections | `WideColumns { … }` in the scroll view, `placeColumn(.leading/.trailing, order:)` on each section, `wideColumnsScreen()` + `wideColumnsMargins()` on the screen: two columns from 738 pt (one each side of the Duo's fold), one column in the written order elsewhere. Without `wideColumnsScreen()` an iPad keeps the page in its reading column. A section that draws differently there reads `\.wideColumnsSplit`; a bar outside the columns takes their margin from `WideLayout.margin(in: width)`. **The Duo trap:** `wideColumnsScreen()` asks for the window on an iPad only; on the open Duo `WideColumns` asks by itself. So a page with panes of its own and no `WideColumns` stays a phone column there: it asks with `readableColumnWidens(from: WideLayout.columnsWidenFrom(…))`, in every state of the page so nothing moves between loading and loaded, and puts its panes on either side of the hinge (`readsPlaceHinge`), never at a fixed width across it. |
| Short fields or tiles that share a row | `FittingColumns(minimum:most:spacing:)`: as many across as fit, one under the other where they don't. |
| A list that opens items | `ListOfRowsView.opensBeside(placeholder:_:)`, `SearchListShell`'s `opensBeside(onItemChanged:_:)` for search results (a `ListRowCard` row opens beside by itself; a row of your own asks first: `@Environment(\.searchResultOpener) var opener`, then `if opener?(result) != true { push(result) }`; without that the rows still push and the place beside the list stays empty), or `ListBesideDetail` for a hand-made list: the list and the opened item side by side from 700 pt, a push elsewhere. The placeholder is a `BesideListNote` (an icon, what the page is, up to three counts the list already has, its main button), never a grey "Pick a …" alone; a `ListOfRows` screen fills it in by itself. A queue whose only row may open by itself passes `opensOnlyRow: true`: never a library, nor a list whose rows are marked read by opening them or hold a secret. The opened view runs inside the list screen (beside it, or over it after narrowing), so under `\.isOpenedBesideList` it hides its own Back (the shells' bars do it with `backHiddenBesideList()`; so does a hand-made bar) and sets no `.navigationTitle`, `.toolbar` items or tab-bar hiding. It also gets `\.besideList`: `close()` where it would pop itself (its item was deleted) and `itemChanged()` when the list should read its rows again; for a screen that only takes `onBack` and `onChanged`, `OpenedBesideList { list in … }` hands them over. A sheet or cover it presents inherits both values: the sheet helpers clear them, and a plain `.sheet` or `.fullScreenCover` puts `.sheetLeavesScreenColumn()` on its content. A direct `ListBesideDetail` passes `hasRows: false` once its list is empty or couldn't be read, so nothing asks to pick a row that isn't there. `SideBySideSplit` is for a whole tab. |
| A hub that keeps pages alive behind the one shown | `readableColumnPreferencesHidden(hidden)` on each kept page, so a hidden page doesn't widen the reading column for the one shown. |
| A map with its list | `MapListHybridShell`: from 720 pt the list is a panel beside the map, and `\.mapListShowsPanel` tells its slots (mark a tapped pin's item in the list rather than snapping to a card rail). |
| A form | `FormShell`: its `FormFieldGroup`s flow into two columns on big screens by themselves, and `livePreview(_:)` puts what is being made beside the fields. A custom group card joins the columns with `formColumnGroup()`. The preview starts at 690 pt. A hand-made one-column form adds `readableColumnBesideFold()`, or `readableColumnBesideFoldWhereAlone()` where something may stand beside it. |
| A wizard | `WizardShell`; `livePreview(contentWidth:_:)` puts what is being made beside the step from 690 pt (a card's width; a page that is read passes `.infinity`), `WizardStepNaming` lists the steps on the left from 1,000 pt (its `uncountedStep` keeps them beside a last screen without a count), and `stepMaxWidth(_:)` lets a step of two sides be wider beside that list. The open Duo is narrower than that: there the step ends at the fold and the preview takes the other side, and half folded a step alone keeps to one page. |
| A detail page | `ContentDetailShell` (`headerBeside()` puts the header and button in a side panel) or `TransactionalDetailShell` (facts and buttons in a side panel by itself). Beside its list a page splits from 840 pt of its own width: ask `\.contentDetailIsBeside`, never work it out from a width. |
| A short sheet | `presentationDetentsFittingContentOnIPad([...])` (with `selection:` if the screen follows the detent) in place of `.presentationDetents` + `.presentationDragIndicator`: a card sized to its content on an iPad, the same detents on phones. A `.large`-only sheet with short content is `presentationDetentsFittingContentOnIPad([.large])`. A `NavigationStack`, `List` or `Form` in a sheet sized to its content needs `.frame(idealHeight:)`, or the sheet collapses; the height counts only where the sheet is sized to its content. The helper's rules sit behind the content, so what is typed stays when an iPad window is resized; the handle is the helper's to say, so don't set your own inside it. **No raw `.presentationDetents(`** in `Features/`. |
| A panel beside a screen (Ask Pantopus, a conversation's details) | `panelBesideOrSheet(isPresented:idealWidth:panel:)`: a column at the window's trailing edge where both fit, a sheet elsewhere. What the panel opens goes in a sheet or a cover. **No `.inspector(`** anywhere: given a binding made in a `body` it lays the screen out again without end, even while closed, and froze the app at launch. |
| A long editor or a whole section in a sheet | `presentationSizingPageOnIPad()` (a page-sized sheet). A short sheet laid out in two columns: `presentationSizingPageFittedOnIPad([.medium, .large], dragIndicator: .visible)`, given the phone's own detents and handle: page-wide and as tall as its content in a regular-width iPad window, those detents everywhere else. With no arguments a phone gets the default full-height sheet. |
| A sheet in which someone types, draws, picks or changes something | `.keepsTypedWords(holdsWork, isBusy: isSending)` in place of `.interactiveDismissDisabled`, never beside one. On a big screen a tap beside a sheet closes it, and half a review would go with it: while the sheet holds work it stays, and its Cancel closes it (so give it one). Empty, or once sent, a tap beside it closes it. Phones and the closed Duo stay as they are. Say `closesOnEscape(enabled:)` with the same condition turned round. Where the page behind keeps the words and the sheet opens with them again, nothing is lost: hold that sheet only while it sends, since a lock would leave only a Cancel that empties it. `FormShell` and `WizardShell` do all this themselves. |
| Your own top bar (Back, Close, ☰) | `topBarSpansWindow()` on the bar, so its buttons sit in the window's corners. |
| A bottom button or dock | `padBottomActionWidth()`: capped width, and off the half-folded Duo's crease. A bar that isn't capped adds `besideFold()` itself (`besideFold(false)` where a layout already keeps off it). |
| A placeholder, empty state or short centered note | `centeredClearOfFold()` (or `centeredClearOfFold(minHeight:)` in a scroll view) in place of `.frame(maxWidth: .infinity, maxHeight: .infinity)`. |
| A grid or carousel | `WideLayout.gridColumns(phone:minimum:spacing:)` (a phone's fixed count, adaptive on big screens) or `GridItem(.adaptive(minimum:))`; cards and loading frames follow the width, not fixed 200–400 pt. |
| A sidebar | `WideLayout.showsSidebar(width:dynamicTypeSize:)` (1,024 pt and up): one rule for every sidebar. |
| Share, web page, camera | `ShareLink`, or `systemShareSheet(isPresented:/item:)` on the Share button itself (a popover from it on iPad); where a shell draws the button, `mainButtonShares(item:items:)` on a wizard, `TopBarAction(dialogs:)` in a list's bar and `buttonDialogs(glass:secondary:)` on a `TransactionalDetailShell`; `presentationSizingPageOnIPad()` on an in-app Safari page; `AVCaptureVideoPreviewLayer.turnsWithScreen(of:)` in a camera preview. |
| A button, chip or row of your own | For an iPad's pointer, in the button's label: `pointerHighlight` on an icon or outline, `pointerLift` on a small filled control or tile, `pointerRowHover` on a row, `pointerCardHover` on a card. The shared buttons, chips and `ListOfRows` rows have theirs. |
| Search results drawn as tiles | `SearchListShell(resultColumns: WideLayout.gridColumns(…))`: a grid on an iPad and the Duo, the list on phones. |
| Keys (an iPad's keyboard) | `sendsOnCommandReturn` on a Send or Post button (with `isSending:` where the page stays open after it has sent, so a held key sends once), `closesOnEscape` on a Close, Cancel or Done button (its own function, "Discard changes?" included), `arrowKeysMove` on a list that opens rows, by its lines where it lies in columns (`ListOfRows` has the arrows, Return and Command-F by itself). A page kept alive behind another, or under a cover, is `keysRest(while:)`. A page's own search box or + is `offersKeys(search:create:)` on the page. Never `appTabCommands`, `appSearchCommand` or `appNewPostCommand` on a screen: they stay in the menus after the person has left it. |
| The fold itself | `readsPlaceHinge` / `readsActiveFold` (Core) or `MomentsDuoScreen` (Moments); never a width guess. |

**More than one window:** on for iPads; iPhones and the Duo keep one. Two windows
run the same screens on the same shared state. Never pick a window with
`connectedScenes … first`: use the view's own (`@Environment(\.appSceneID)`,
`AppScenes.scene(withID:)`) or `AppScenes.current`, the one in use. A sheet or
alert opened by state the whole app shares wraps its binding in
`AppScenes.shared.oneWindow(_:_:in:)`, or it would open in every window; what
waits to be picked up is read through `AppScenes.shared.waiting(_:in:)`, a link
through `DeepLinkRouter.shared.pending(in:)`. "Is a text box being typed in" is
asked per window: `TextEditingState.shared.isEditing(in: appSceneID)`. A size or a
place on the screen is the screen's own `@State`, never shared.

Switch points measured on the devices (December 2026): the open Duo is 867 pt
wide sideways (beside its 84 pt strip, fold at x ≈ 475) and 669 pt upright;
the iPad mini is 744 upright, iPad halves run 375–683, the narrowest window is
375.

Check every changed screen on the iPad (13" sideways at least) and the open
Duo (sideways, upright, half folded like a book), and on an iPhone to confirm it
is unchanged.

## Design tokens — **never hardcode**

- Colour: `Theme.Color.<token>` (`primary600`, `appText`, `successBg`,
  `business`, …). Listing/category accents that need a per-row swatch live on
  the category enum itself (`GigsCategory.color`).
- Spacing: `Spacing.s1 (4) / s2 (8) / s3 (12) / s4 (16) / s5 (20) / s10 (40)
  / s12 (48) / s16 (64)`.
- Type: `.font(.system(size: 14, weight: .semibold))` is the local pattern
  (we don't have a single `Typography` namespace yet — sizes are inlined per
  designer-supplied frame, kept under SwiftLint's eye).
- Icons: `Icon(.pantopusIconCase, size:, strokeWidth:, color:)` only — direct
  `Image(systemName:)` is rejected by `make verify-icons`.
- Radii: `Radii.xs / sm / md / lg / pill`.
- Hex literals in `Features/**` will trip the CI hex-grep guard. Tokens-only.

## State rule

Every fetchable surface ships four states:

1. **Loading** → `FeedSkeletonCard` (`Features/Shared/Feed/FeedComponents.swift`)
   or a hand-rolled shimmer that mirrors the loaded geometry. **Never** a
   `ProgressView` masquerading as a screen-level "Loading…" spinner.
2. **Empty** → `EmptyState` (`Core/Design/Components/EmptyState.swift`) with
   icon + headline + body + primary CTA. Include scope/radius hint when
   relevant.
3. **Loaded** → content.
4. **Error** → headline + body + Retry button wired to `viewModel.refresh()`.

Wrap the screen body in `.offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)`
so the offline strip auto-appears.

## Navigation

- Each tab owns a `…TabRoot` with a `NavigationStack(path:)` and a typed
  `…Route: Hashable` enum.
- To add a destination: extend the route enum, add a `case` in `destination(for:)`,
  and push from the appropriate callback. Keep the route enum case-free of
  closures — only `Hashable` payloads (ids, strings, small structs).
- A page a screen opens by its own state (`navigationDestination(item:)`) can
  hold the app still for seconds when it opens soon after the start: the stack
  makes the page under it again and again. So:
  - never `navigationDestination(isPresented:)`; a flag goes through
    `navigationDestination(item: $flag.asPage)`.
  - the item is a real binding (`$state`, or `$state[…]` through a subscript),
    never a `Binding(get:set:)`, which is another one at every pass.
  - a page that holds closures, or opens pages itself, ends in
    `.pushedPage(key)`, where `key` is everything it is made from
    (`Core/Design/Components/PushedPage.swift`).
  - the page that opens it is kept too (`.pushedPage(key)` where its tab makes
    it), and reads `openBeside` through `ReadsOpenBeside`, never itself.
  - to test it, open it within seconds of a fresh start, several times, and
    watch the main thread's own time (`ps -M`).
- The Place tab's root (Your Place, the saved-address root, the first-run
  screen or My homes) is chosen by `PlaceRootResolver` (`Features/Root/PlaceRoot.swift`)
  and rendered by `placeRootContent` in `HubTabRoot.swift`.

## Menus and questions

A `confirmationDialog` is a bubble pointing at the view it is attached to, on
phones too since iOS 26. So a menu or question about one of several things goes
on the button that asks, on every device, never on the screen (the founder chose
this for every list on 2026-12-25): `dialogsOpenHere { … }` on the button with
`isPresented: DialogPlace.button(id).isPresented($target)`, or
`ListOfRowsView.rowDialogs(_:)` for a row.

## Keyboard

`Core/Design/Components/KeyboardDismissal.swift` holds the app's keyboard rules.
The app's root installs them in its window (`dismissesKeyboardOnTapOutside()`);
a screen shown in a window of its own installs them on its root. While text is
being typed, a tap outside it closes the keyboard (the tap still does its job,
switches and segmented controls included), and so does a drag that starts to
scroll the page, forms included; dragging inside a text box keeps it. The box
drawn around a field uses `typesInFieldOnTap()` so a tap anywhere in it types in
the field: put it after the box's padding and frame, before its background, and
mark what is only drawn in the box (an icon, a "$", a counter)
`.allowsHitTesting(false)`. A view that already follows the field with a Bool
`@FocusState` passes it, `typesInFieldOnTap($focus)`. A field drawn as a bare
line of text, in a card or a system `Form` row, uses `typesInFieldOnTap(reach:)`
last in its chain. One with `.roundedBorder` needs nothing. A control inside the
box (a clear button) does its job and keeps typing; it needs `.buttonStyle(.plain)`
and a solid tap area on its label (`.contentShape(Rectangle())` or `.hitArea`),
because a bare icon loses the tap to the box, and one that finishes the form
calls `Keyboard.close()`. Composer controls and a chat thread that moves the
keyboard itself are `keepsKeyboardOnTap()`; the results under a search box are
`closesKeyboardFirst(_:)`. A Done above the keyboard calls `Keyboard.close()`,
which closes it whichever field has it.

## Parity

For every change, the Android counterpart must:
- expose the same render states,
- carry the same `accessibilityIdentifier(…)` strings (mirror naming as
  Android `Modifier.testTag(…)`),
- hit the same backend endpoint with the same query params.

Don't write new unit tests for a change ([AGENTS.md](../../../AGENTS.md)). If an
intended change breaks an existing test, update or remove it in the same PR, and
mirror the change to Android.

## Testing

For updating the tests that exist:

- Networking-bound projections: drive `APIClient(retryPolicy: .none, session:
  SequencedURLProtocol.makeSession())` with `SequencedURLProtocol.sequence =
  [.status(200, body: …), …]`.
- Tests live under `PantopusTests/Features/<Feature>/<…>Tests.swift` and use
  `@MainActor final class … : XCTestCase`.

## Releases

A release is an `ios-vX.Y.Z` tag: GitHub builds, signs and uploads it to TestFlight. Times, limits and what to do when a
run fails are in [`docs/ci-cd.md`](../../../docs/ci-cd.md), "How long an iPhone release takes".

**When GitHub has no Mac or is broken**, build on a Mac that is signed in to Xcode with an account on the Pantopus team
(about 20 minutes, 20 GB of disk):

1. Cancel the GitHub run, so the two don't take the same build number.
2. In a clean checkout of the release's commit, put the release's `STRIPE_PUBLISHABLE_KEY` and
   `PANTOPUS_LAUNCH_FEATURES` in `.env`, and nothing else.
3. `scripts/local-release.sh build 3.0.0 115` makes the `.ipa` and checks its numbers, server, keys, pushes and
   signature. The build number is one more than TestFlight's newest, of any version. Nothing is sent.
4. `scripts/local-release.sh upload 3.0.0 115` sends it to TestFlight. If that fails, run it again: nothing is rebuilt.

Such a build leaves out what `add-nfc-reading.sh` adds once the store profile has NFC Tag Reading.

## Performance / build

- `make bootstrap && make open` regenerates the project from `project.yml`.
- `make test` runs the unit suite. CI also runs the SwiftLint hex-grep guard;
  it builds without code coverage (see `docs/ci-cd.md`).
