# iOS screen inventory for the iPhone Duo and iPad (2026-12-20)

Code audit of `origin/dev` 18d9a25c50 (`frontend/apps/ios`). Every one of the app's 2,389 feature files plus Core, App,
the share extension and the widgets was read or searched; **1,119 screens** are listed below (tab roots, pushed pages,
sheets, full-screen covers, popovers, wizard steps, segment pages, empty/first-run states). A second pass matched every
`.sheet`, `.fullScreenCover`, `.popover`, `navigationDestination` and route switch in the code against this list: no
screen was missing (the names left over were rows, cards and route wrappers). System alerts and confirmation dialogs
are not listed one by one: iOS draws them itself.

Not checked on a device: this is from the code. A simulator walk on the iPad mini, 11-inch, 13-inch and the iPhone Duo
(open upright, open sideways, book, closed) should confirm the C rows and the open questions at the end.

## Grades

- **A — uses the big screen:** a different, richer layout on a wide screen (two columns, list + detail, map beside the
  list, adaptive grid). Many A screens do this on the iPad only or on the Duo only; the row says which.
- **B — centered phone column:** the phone layout in a centered reading column (840 pt on iPad, 672 on the Duo), or a
  sheet shown as a card. Not broken, but the sides are empty and the big screen adds nothing.
- **C — broken or stretched:** runs edge to edge, half-empty sheet, Back or ☰ floating mid-screen, fixed sizes, the
  Duo's fold through buttons, camera sideways, and so on.

| Area | Screens | A | B | C | New since Nov 29 | New: A | New: B | New: C |
|---|---|---|---|---|---|---|---|---|
| Scheduling | 149 | 0 | 104 | 45 | 2 | 0 | 1 | 1 |
| Mail and holiday cards | 139 | 63 | 67 | 9 | 5 | 1 | 1 | 3 |
| Homes, Today briefs, status | 137 | 4 | 120 | 13 | 0 | 0 | 0 | 0 |
| Moments, Pulse, posts | 82 | 18 | 41 | 23 | 2 | 0 | 1 | 1 |
| Businesses, orders, quotes, Dispatch, booking, paying | 164 | 6 | 133 | 25 | 114 | 4 | 86 | 24 |
| Place, Plans, tab bar, side menu, Business Mode tabs | 153 | 20 | 99 | 34 | 33 | 2 | 24 | 7 |
| Profile, Messages, Settings, Wallet, sign-in | 137 | 13 | 102 | 22 | 19 | 0 | 16 | 3 |
| Shared, Support Trains, tasks, search, widgets | 158 | 8 | 111 | 39 | 4 | 0 | 4 | 0 |
| **Total** | **1,119** | **132** | **777** | **210** | **179** | **7** | **133** | **39** |

So **987 of 1,119 screens (88%) don't yet use the big screens**, and **172 of the 179 screens added in the last three
weeks** are among them (39 broken or stretched, 133 a centered phone column).

## App-wide findings (they touch many screens at once)

1. **The iPhone Duo's orientation is unclear from the code.** On every iPhone, the Duo included, the code allows
   upright only except while the card table is up (`AppDelegate` → `CardTableOrientation.supported`;
   `UISupportedInterfaceOrientations` = portrait in `project.yml`), as chosen on Nov 29 ("option B"). But the open
   Duo's own screen is the wide one (951 × 669 pt, fold top to bottom: Nov 1 simulator run), and the Nov 21 walk saw
   the app work in all four Duo poses. So the lock may only stop the open Duo turned the other way (669 pt wide, fold
   across) and the closed Duo sideways. **Checked 12-20 (Stage 0): the open Duo turns both ways; only the closed Duo
   stays upright.**
2. **Sheets: 213 of 458 use raw heights** (`.medium`, `.height`, `.fraction`): half-empty or oddly sized on iPad. Only
   15 use `presentationDetentsFittingContentOnIPad` and 3 use `presentationSizingPageOnIPad`. Long editors open as
   small form sheets, never page-sized.
3. **Wide layouts are mostly iPad-only or Duo-only.** `WideColumns`/`GroupedList` check `WideLayout.isPad`, so the open
   Duo keeps one column on the business page, Settings, Wallet, Help, Home overview, Property details, Support Trains
   and 38 Mail screens. In the other direction, `MomentsDuoScreen.read` returns `.phone` on every iPad, so the 9
   Moments Duo layouts (map, viewer, camera, Post, Studio, Seen by…) show the phone layout on iPad.
4. **Width thresholds leave mid sizes out.** Plans, Pulse and Verified homes switch at 757 pt and the new Pulse at
   700 pt, so the iPad mini upright (744 pt) and the open Duo upright (669 pt) get phone layouts.
5. **Hosts that drop the reading column (edge to edge):** `HomeSchedulingRouteHost` (Home calendar cover: Find a time,
   Who's free, Resources, Schedule visit, Booking detail), `ServiceBookingFlow` (customer booking: Landing, Pick a time,
   Intake, Review, Confirmed, Manage), the link checkout covers (`CheckoutLinks`, column outside the stack), the Mail
   local offer page and Earn wallet on the open Duo, Plans' posted screens and map pick, Ask Pantopus pushes.
6. **Top bars mid-screen on iPad:** the 4 new Business Mode hubs (`BusinessTabHeader`: Orders, Catalog, Money,
   Customers), every Plans screen (`PlanNavBar`, 22 files; 7 composer screens are C for this alone), Your audience, the
   limited-access Home, the plan-picker Cancel and the photo studio Close.
7. **No list + detail where it fits:** business inbox, invoices, customers, quotes, orders queue, received invoices,
   My orders, Homes lists (about 20 `ListOfRowsView` screens), Scheduling inbox. Only Messages, Pulse and Mail split.
8. **The Duo's fold in book posture runs through** centered forms and bottom buttons on most B screens: every Mail form,
   Scheduling footers and docks, the step-up password card (no max width: about 1,330 pt on a 13-inch iPad), App lock,
   the sensitive-screen gate and the task/listing/invoice dock.
9. **Phone-sized pieces inside big screens:** fixed 2-, 3-, 4- and 8-column grids, 208–280 pt carousels, 400 pt loading
   frames, camera scanners that don't rotate in iPad landscape (Wi-Fi QR, handshake, pay code, `CameraScanner`).
10. **System sheets:** the share sheet opens in a plain `.sheet` in about 27 features (an unanchored form sheet on
    iPad, not a popover on the Share button); Safari pages open in phone-sized form sheets.
11. **iPad extras not used at all:** one window only (`UIApplicationSupportsMultipleScenes: false`), no pointer hover,
    no drag and drop, 6 keyboard shortcuts, no sidebar (the side menu is a 400 pt drawer on every size), no
    `.inspector` panels; widgets offer small and medium only (no large or extra-large for iPad).
12. **Settings checked (prerequisites):** launch screen set; iPad allows all four orientations; `UIRequiresFullScreen`
    absent; smallest iPad window 375 × 667; no `UIScreen.main` left; 7 `userInterfaceIdiom` reads (layout helpers,
    the card table, a chat keyboard check and one in `ReinventedMapStart` that treats the Duo as a phone).

## Open questions a device check should answer

- How a plain sheet looks on the open Duo (about 950 pt): if it is a full-width phone sheet, every sheet graded B
  also runs edge to edge there.
- Whether the Duo layouts written for "held sideways" can show at all with the upright lock (finding 1).
- How `.large`-only sheets size on a 13-inch iPad.

## Possibly unreachable (still listed)

`PostcardVerificationView`, `NearbyMapView`, `MapFilterSheet`, `DiscoveryFilterSheet`, HubTabRoot's modal cover,
`MailboxItemDetailView`, `MailboxMapView`/Earn from the Mailbox (deep link only), `ReviewSignupsView`, `GigCancelSheet`,
the Settings placeholder route, and about 20 Scheduling screens with no caller (one-off link, group roster, waitlist,
workflows, templates, gated scheduler).

---

## New screens (added since Nov 29) that don't use the big screen yet — 172

| Grade | Screen | Type | File | How reached | Problem | Better big-screen design |
|---|---|---|---|---|---|---|
| C | Reassign to a teammate | ReassignSheet | Bookings/Core/ReassignSheet.swift:99 | sheet from inbox/detail (business) | `.medium/.large`: half-empty on iPad | fitted card |
| C | A local offer (coupon, postcard, note) | LocalOfferDetailView | Mailbox/LocalOffers/LocalOfferDetailView.swift:19 | push (`navigationDestination(item:)` on the Mailbox) from the Local Offers shelf; Mail split right pane | Pushed without `.readableColumn()`; `mailPadFormWidth` is iPad-only, so on the open Duo (one column) ticket, text and buttons run ~950 pt edge to edge | Add `.readableColumn()`; ticket left, QR + facts + actions right |
| C | Household offer settings | HomeOfferSettingsSheet | Mailbox/LocalOffers/HomeOfferSettingsSheet.swift:116 | sheet from shelf "Manage" and from an offer | Raw `[.medium, .large]` detents: half-empty bottom sheet on iPad; content edge to edge in the sheet | `presentationDetentsFittingContentOnIPad` (fitted card) |
| C | Earn (offer earnings wallet) | MailEarnWalletView | Mailbox/LocalOffers/MailEarnWallet.swift:136 | push from Earn card under the shelf | Same as the offer page: no reading column on the open Duo | Add `.readableColumn()`; balance + tax bar left, history right |
| C | N at this spot (co-located pins) | ReinventedSpotSheet | Feed/Reinvented/ReinventedSpotSheet.swift:100 | Sheet from a stacked pin | Raw `.medium/.large`: half-empty bottom sheet, even on wide screens where the list window could show the stack | Popover at the pin, or list the stack in the list window |
| C | Business Mode Orders tab (Orders · Bookings · Quotes · Inbox) | BusinessOrdersTabRoot + BusinessSubTabHub | Businesses/BusinessMode/BusinessTabRoots.swift:15; BusinessTabScreens.swift:89 | tab root (Business Mode) | own header (BusinessTabHeader :30) sits in the column without topBarSpansWindow, so ☰ floats mid-screen on iPad; sub-tab strip only as wide as the column | header across window; sub-tabs as sidebar; queue left + ticket right |
| C | Business Mode Catalog tab (Items · Hours & booking · Registers) | BusinessCatalogTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:71 | tab root (Business Mode) | same ☰ header mid-screen on iPad | sidebar of sub-tabs; items grid |
| C | Business Mode Money tab (Money, or Invoices · Payments) | BusinessMoneyTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:140 | tab root (Business Mode) | ☰ header mid-screen on iPad | sidebar + money dashboard in columns |
| C | Business Mode Customers tab (Customers · Reviews · Loyalty · Insights) | BusinessCustomersTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:168 | tab root (Business Mode) | ☰ header mid-screen on iPad | sidebar + list/detail |
| C | Fix a business-file line | BusinessFileFixSheet | Businesses/BusinessFile/BusinessFileView.swift:577 | sheet from Business file | raw `.presentationDetents([.medium, .large])`, so half-empty bottom sheet on iPad | fitted card sheet |
| C | Answer a business-file line | BusinessFileAnswerSheet | Businesses/BusinessFile/BusinessFileView.swift:649 | sheet from Business file | raw [.medium, .large] | fitted card sheet |
| C | Reply to a mention | BusinessInboxReplySheet | Businesses/Inbox/BusinessInboxReplySheet.swift:11 | sheet from Mentions | raw [.medium, .large] | fitted card, or reply in the right pane |
| C | Holiday hours | HolidayHoursSheet | Businesses/Locations/LocationHoursSections.swift:190 | sheet over location editor | raw [.medium, .large] | fitted card |
| C | Opening and closing time picker | TimeRangePickerSheet (owned by Scheduling) | presented at Businesses/Locations/LocationHoursSections.swift:57 and PageEditor/Components/HoursEditor.swift:36 | sheet from location editor / Edit page hours | raw `.height(500)` detent: oddly sized bottom sheet on iPad | popover from the day row / fitted card |
| C | Customer history | BusinessCustomerHistorySheet | Businesses/Money/BusinessCustomerHistorySheet.swift:17 | sheet from customers | raw [.medium, .large] | right pane of the customer list |
| C | Payment detail (refund) | BusinessPaymentDetailSheet | Businesses/Money/BusinessPaymentDetailSheet.swift:21 | sheet from Money, Invoices, Customer history | raw [.medium, .large] | right pane / fitted card |
| C | New customers this month | StatementNewCustomersSheet | Businesses/Money/BusinessStatementView.swift:225 | sheet from statement | raw [.medium, .large] | popover / fitted card |
| C | Endorse this business | EndorseSheet | BusinessProfile/Components/EndorsementViews.swift:71 | sheet from business page | raw [.medium, .large] | fitted card |
| C | Store item (choices, add to bag) | StorefrontItemSheet | BusinessProfile/Storefront/StorefrontItemSheet.swift:12 | sheet from storefront section / link | raw [.medium, .large] for a simple item (else [.large]) | fitted card: photo left, choices right |
| C | Invite the owner (share) | SystemShareSheet | BusinessMap/BusinessMapListingCard.swift:251 | sheet from listing card | raw [.medium, .large] share sheet | popover from the button |
| C | Invite to Pantopus (share) | SystemShareSheet | BusinessMap/BusinessMapList.swift:98 | sheet from list | raw [.medium, .large] share sheet | popover from the button |
| C | Book a service (pick a time → details → review → confirmed) | ServiceBookingFlow | ServiceBooking/ServiceBookingFlow.swift:99 | cover from business page Book, map card, local offer, booking links (CheckoutWindow) | cover has its own NavigationStack and no readableColumn; the Scheduling invitee screens run edge to edge | calendar left + times/details right, or a readable column |
| C | Booking chat | BookingChatScreen | ServiceBooking/BookingChat.swift:24 | cover from order tracker; push from booking detail | as a cover the chat runs the whole window (no column) | readable column or list + chat split |
| C | Add to calendar (choose a calendar) | AddToCalendarSheet via BookingCalendarSheets | ServiceBooking/BookingCalendar.swift:69 | sheet from booking confirmed / manage booking | raw `.fraction(0.65)` detent | fitted card / popover |
| C | Pay a payment link | PayLinkCheckoutView | Paying/PayLinkCheckoutView.swift:12 | cover (CheckoutWindow, overFullScreen) from a pay link | `.readableColumn()` is put outside its NavigationStack (CheckoutLinks.swift:85), where it doesn't reach the page, so the page runs edge to edge | centered receipt card: lines left, tip and Pay right |
| C | Paid screen (show the staff) | PaidScreenView | Paying/PaidScreenView.swift:13 | final state of pay link and counter pay | takes its host's width: edge to edge in the link cover | green receipt as a centered card |
| C | Counter link (finding the business) | CounterPayDoor | Paying/CheckoutLinks.swift:141 | cover from a counter link | same outer-column problem | centered card |
| C | Pay a business at the counter | CounterPaySheet | Paying/CounterPaySheet.swift:13 | sheet from business page Pay / local offer; inside the counter-link cover | from a link: edge to edge; as a sheet: form card, uncapped | amount left, lines and tip right; fitted card |
| C | Save a receipt from a link | ClaimReceiptView | Paying/ClaimReceiptView.swift:123 | cover from a receipt link | same outer-column problem | centered card |
| C | Business Mode tab bar (Home · Orders · Catalog · Money · Customers, violet) | RootTabBar(business:) + BusinessModeState.barTabs | Root/BusinessMode.swift:26 | Side menu Switch → a business | Same stretched capsule | Same; Business sidebar on iPad |
| C | Create or ask (Post, Moment, Plan, Find help, business switch) | CreateOrAskSheet | Navigation/CreateOrAskSheet.swift:30 | Sheet from + / menu "Post or ask" | Raw `.medium/.large` detents: an iPad form sheet with tiles on top and empty space below. Fixed 2-column grid | Fitted card sheet or popover from +; tiles 4 across |
| C | Business Mode · Orders (sub-tab hub) | BusinessOrdersTabRoot + BusinessSubTabHub | Businesses/BusinessMode/BusinessTabRoots.swift:15 | Orders tab | BusinessTabHeader (☰ + title) has no `topBarSpansWindow`, so ☰ sits mid-screen on iPad | ☰ in the corner; sub-tabs as a sidebar; list left + detail right |
| C | Business Mode · Catalog / Menu & Hours (hub) | BusinessCatalogTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:71 | Catalog tab | Same header: ☰ mid-screen on iPad | As Orders |
| C | Business Mode · Money (hub) | BusinessMoneyTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:140 | Money tab | Same header problem | As Orders |
| C | Business Mode · Customers (hub) | BusinessCustomersTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:168 | Customers tab | Same header problem | As Orders |
| C | Choose Around you topics | MagazineTopicsSheet | Place/Detail/Magazine/MagazineTopicsSheet.swift:14 | Sheet from the magazine | Raw `.medium/.large`: half-empty form sheet | Fitted card or popover from the chips |
| C | Leave your card | ProfileLeaveCardSheet | Profile/Sources/ProfileCards.swift:79 | sheet from profile action | Raw `[.medium, .large]`: half-empty on iPad | Fitted card |
| C | Hide from this business | HideFromBusinessSheet | Settings/Privacy/KnownBusinesses/KnownBusinessesView.swift:219 | sheet from a business | Raw `[.medium, .large]` | Fitted card |
| C | Verify your phone | PhoneVerificationSheet | PhoneVerification/PhoneVerificationSheet.swift:12 | sheet from Verification center, storefront checkout | Raw `[.medium, .large]` | Fitted card |
| B | Cancel a quote's visit (unschedule vs cancel job) | QuoteVisitCancelView | Bookings/Core/CancelRefundSheet+QuoteVisit.swift:72 | variant inside cancel sheet | stacked choices in tall sheet | two choices side by side in fitted card |
| B | Stop offers from this business? | LocalOfferDetailView dialog | Mailbox/LocalOffers/LocalOfferDetailView.swift:96 | dialog | System dialog | Fine |
| B | Moment or Post? (+ chooser, Plan, quotes, Business) | ReinventedCreateChooser | Feed/Reinvented/ReinventedCreateChooser.swift:93 | Sheet from + | Fitted card on iPad (good); height-fitted phone sheet on the Duo | Popover from + on wide screens |
| B | Catalog tab · Hours & booking page | BusinessCatalogTabRoot.hours | Businesses/BusinessMode/BusinessTabRoots.swift:110 | segment page | booking-setup row over a list of locations | locations list left + location editor/map right |
| B | Catalog tab · Registers page (POS connections) | PosConnectionsPanel | Businesses/Catalog/Import/PosConnectionsPanel.swift:12 (shown at BusinessTabRoots.swift:90) | segment page; also the "Connect your POS" lane in Catalog import | provider cards stacked | provider cards 2–3 across |
| B | Customers tab · Reviews page (one link row) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:241 | segment page | one row on an empty page | reviews list left + reply right, inline |
| B | Customers tab · Loyalty & Offers page (link rows) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:241 | segment page | 1–3 rows on an empty page | tiles with live numbers, 3 across |
| B | Setup hub (Public page & profile / Activity & legal) | BusinessSetupHubView | Businesses/BusinessMode/BusinessTabRoots.swift:308 | push from Business Mode side menu | a short list of link rows | tiles, or list left + opened screen right |
| B | Team activity log | BusinessActivityLogView | Businesses/Activity/BusinessActivityLogView.swift:11 | push from Activity & legal hub | ListOfRows list in column | list + day/person filter sidebar |
| B | Business file (official record) | BusinessFileView | Businesses/BusinessFile/BusinessFileView.swift:16 | push from dashboard / You | cards stacked | official card left, line cards right |
| B | Import catalog: choose a way | CatalogImportSheet (choosing) | Businesses/Catalog/Import/CatalogImportSheet.swift:14 | sheet from Catalog | capped 640; adaptive tiles | page sheet: tiles left, chosen lane right |
| B | Import catalog: reading | CatalogImportReading | Businesses/Catalog/Import/CatalogImportCard.swift:50 | phase of import sheet | centered progress | — |
| B | Import catalog: review and publish | CatalogImportReview | Businesses/Catalog/Import/CatalogImportReview.swift:12 | phase of import sheet | capped 720, one long column of lines | page sheet: sections left, line editor right |
| B | Import catalog: edit one line | CatalogImportLineEditor | Businesses/Catalog/Import/CatalogImportReview.swift:323 | sheet over review | sheet over sheet, uncapped | inline pane beside the list |
| B | Import catalog: you're live | CatalogImportDone | Businesses/Catalog/Import/CatalogImportReview.swift:405 | phase of import sheet | capped 560 | fitted card |
| B | Import catalog: menu camera | SystemCameraPicker | Businesses/Catalog/Import/CatalogImportSheet.swift:79 | cover from import | system camera | — (system) |
| B | Import catalog: photo / file pickers | photosPicker, fileImporter | Businesses/Catalog/Import/CatalogImportSheet.swift:67, :89 | system pickers | system | — (system) |
| B | Claim step: find your business | ClaimFindStep | Businesses/Claim/ClaimFindStep.swift:12 | wizard step 1 of 5 (BusinessClaimWizardView :12; push .createBusiness/.claimBusiness/.claimListing) | WizardShell column; results list | results list left + record/map preview right |
| B | Claim step: is this you? | ClaimIsThisYouStep | Businesses/Claim/ClaimIsThisYouStep.swift:12 | wizard step 2 | record card in column | record card beside the proof choices |
| B | Claim step: prove it (code / website) | ClaimProveStep | Businesses/Claim/ClaimProveStep.swift:14 | wizard step 3 | column | method list left + code entry right |
| B | Claim step: other ways | ClaimOtherWaysStep | Businesses/Claim/ClaimOtherWaysStep.swift:13 | wizard step 4 | way cards stacked | way cards 2 across |
| B | Claim step: confirm or fix your page | ClaimConfirmStep | Businesses/Claim/ClaimConfirmStep.swift:16 | wizard step 5 | very long one-column form | form 2 columns + live page preview |
| B | Business insights | BusinessInsightsView | Businesses/Insights/BusinessInsightsView.swift:17 | owner dashboard frame; Customers tab Insights page | cards stacked; KPI grid fixed 2 columns | dashboard grid: KPIs 4 across, charts 2 columns |
| B | Insights share text | SystemShareSheet | Businesses/Insights/BusinessInsightsView.swift:88 | sheet | share sheet as a sheet | popover from Share |
| B | New invoice: pay-link tab | SendPayLinkTab | Businesses/Invoices/SendPayLinkTab.swift:16 | segment of invoice sheet | column | form + link/QR preview side by side |
| B | New invoice: counter QR tab | CounterQRPanel | Businesses/Invoices/SendPayLinkTab.swift:117 | segment of invoice sheet | QR in column | large QR left, link actions right |
| B | Location editor | BusinessLocationEditorView | Businesses/Locations/BusinessLocationEditorView.swift:13 | sheet from Locations | FormShell form, uncapped | address + map left, weekly hours right |
| B | Mail & Offers campaigns | MailCampaignsView | Businesses/MailOffers/MailCampaignsView.swift:13 | owner dashboard frame (and Loyalty row) | send card + campaign cards in column | campaigns left + campaign dashboard right |
| B | Campaign dashboard | MailCampaignDashboardView | Businesses/MailOffers/MailCampaignDashboardView.swift:14 | frame replacing the campaign list | KPI strip, funnel, budget stacked | KPIs across, funnel + budget in 2 columns |
| B | Mailer composer: what are you sending (step 1 of 4) | MailComposerFormatStep | Businesses/MailOffers/MailComposerOfferStep.swift:15 | sheet from campaigns (MailCampaignComposerSheet :13) | raw [.large] (tall bottom sheet on iPad), uncapped; own header | page sheet: steps left, live mailer preview right |
| B | Mailer composer: offer (step 2) | MailComposerOfferStep | Businesses/MailOffers/MailComposerOfferStep.swift:91 | wizard step 2 | same | form + live postcard preview |
| B | Mailer composer: audience (step 3) | MailComposerAudienceStep | Businesses/MailOffers/MailComposerAudienceStep.swift:14 | wizard step 3 | same | reach map beside the controls |
| B | Mailer composer: budget (step 4) | MailComposerBudgetStep | Businesses/MailOffers/MailComposerBudgetStep.swift:13 | wizard step 4 | same | budget beside the reach estimate |
| B | Mailer composer: sent / refused | MailComposerOutcomeView | Businesses/MailOffers/MailCampaignComposerSheet.swift:230 | final page of composer | centered | fitted card |
| B | Mailer photo picker | photosPicker | Businesses/MailOffers/MailComposerPhotoCard.swift:35 | system picker | system | — (system) |
| B | Scan coupon: camera and code entry | CouponScanSheet | Businesses/MailOffers/CouponScanSheet.swift:15 | sheet from owner dashboard / Loyalty | fixed 280 pt viewfinder; uncapped | camera left, code + subtotal right |
| B | Scan coupon: confirm | CouponScanConfirmView | Businesses/MailOffers/CouponScanResultViews.swift:15 | phase of scan sheet | column | fitted card |
| B | Scan coupon: redeemed / refused | CouponScanResultView | Businesses/MailOffers/CouponScanResultViews.swift:157 | phase of scan sheet | column | fitted card |
| B | Money hub | BusinessMoneyView | Businesses/Money/BusinessMoneyView.swift:17 | push; Money tab | overview, invoices, payments stacked | overview on top, invoices and payments in 2 columns |
| B | People you know (customers) | BusinessCustomersView | Businesses/Money/BusinessCustomersView.swift:15 | push; Customers tab | search, chips, list in column | list left + customer history right |
| B | Monthly statement | BusinessStatementView | Businesses/Money/BusinessStatementView.swift:14 | push from Money | tiles and sections stacked | tiles across; sold + payouts in 2 columns |
| B | Statement CSV share | SystemShareSheet | Businesses/Money/BusinessStatementView.swift:60 | sheet | share sheet as a sheet | popover |
| B | Pickup orders queue | BusinessOrdersView | Businesses/Orders/BusinessOrdersView.swift:14 | push; owner dashboard frame; Orders tab Orders page | tab chips + tickets, capped 720 | status columns (New · Preparing · Ready) side by side |
| B | Decline / cancel an order | BusinessOrderDeclineSheet | Businesses/Orders/BusinessOrderSheets.swift:12 | sheet from queue | raw [.large]: a tall sheet for a short form | fitted card |
| B | Refund an order | BusinessOrderRefundSheet | Businesses/Orders/BusinessOrderSheets.swift:115 | sheet from queue | uncapped | fitted card |
| B | Storefront settings | StorefrontSettingsSheet | Businesses/Orders/StorefrontSettingsSheet.swift:13 | sheet from queue | system Form | page sheet, 2 columns |
| B | Sold out (stock) | StorefrontStockSheet | Businesses/Orders/StorefrontStockSheet.swift:92 | sheet from queue | list | toggle grid 2–3 across |
| B | Punch card setup | PunchCardSetupView | Businesses/PunchCard/PunchCardSetupView.swift:12 | push; owner dashboard frame; Loyalty row | capped 640 | settings left + live card preview right |
| B | Business quotes | BusinessQuotesListView | Businesses/Quotes/BusinessQuotesListView.swift:11 | push; Orders tab Quotes page | ListOfRows | list left + quote/chat right |
| B | Deck of cards at peek | BusinessMapDeck | BusinessMap/BusinessMapDeck.swift:13 | bottom tray over map (narrow only) | phone/closed Duo only | — (wide uses the panel) |
| B | Write a review | BusinessReviewSheet | BusinessReviews/BusinessReviewSheet.swift:12 | sheet from business page, order tracker, chat review ask, receipts | capped 640 | fitted card; photos in a grid |
| B | All reviews | BusinessReviewsSheet | BusinessReviews/BusinessReviewsSheet.swift:94 | sheet from business page | capped 640 list | page sheet: rating summary left, reviews right |
| B | Review photo picker | ReviewPhotoPicker (photosPicker) | BusinessReviews/BusinessReviewPhotos.swift:28 | system picker in review sheet | system | — (system) |
| B | My orders | MyOrdersView | Orders/MyOrdersView.swift:88 | segment of Orders, bookings & rewards | capped 640 | orders left + order tracker right |
| B | Order tracker / pickup pass | OrderTrackerView | Orders/OrderTrackerView.swift:13 | push (.order); inside the bag sheet after placing | capped 640 | steps + pass left, receipt right |
| B | Your bag (checkout) | StorefrontCheckoutSheet | Orders/StorefrontCheckoutSheet.swift:43 | sheet from business page / storefront link | capped 640, one long column | page sheet: lines left, pickup and pay right |
| B | Your bag is empty | StorefrontCheckoutSheet (empty) | Orders/StorefrontCheckoutSheet.swift:111 | state | centered | — |
| B | Pickup time | PickupTimeSheet | Orders/PickupTimes.swift:93 | sheet over bag | raw [.large]; adaptive time grid capped 640 | fitted card |
| B | Buy from a Business Moment | MomentBuySheet | Orders/MomentBuySheet.swift:22 | sheet from Moments viewer | raw [.large] | fitted card |
| B | Quote details | QuoteDetailSheet | Quotes/QuoteDetailSheet.swift:17 | sheet from a chat quote card (ChatQuoteSheets) | uncapped; action bar at bottom | fitted card; lines beside actions |
| B | Send a quote | QuoteSendSheet | Quotes/QuoteSendSheet.swift:13 | sheet from chat, Customer history, Request detail | capped 640 | form left + customer's view preview right |
| B | Bill for the job | QuoteBillSheet | Quotes/QuoteBillSheet.swift:12 | sheet from chat | capped 640 | form + bill preview |
| B | Book the visit | QuoteVisitSheet | Quotes/QuoteVisitSheet.swift:88 | sheet from chat | capped 640 | calendar left + times right |
| B | Add the job to Calendar | QuoteCalendarEditor (system event editor) | Quotes/ChatQuoteSheets.swift:241 | sheet from quote card | system | — (system) |
| B | What do you need? (ask) | DispatchNeedSheet (asking) | Dispatch/DispatchNeedSheet.swift:14 | sheet from + menu (RootTabView), Order, book & shop, Place Today (DispatchNeedEntry) | uncapped | page sheet: ask left, suggestions right |
| B | What do you need? (pick who to ask) | DispatchNeedSheet (drafted) | Dispatch/DispatchNeedSheet.swift:14 | step 2 | business chips in a phone carousel | business cards 2–3 across |
| B | What do you need? (sent) | DispatchNeedSheet (sent) | Dispatch/DispatchNeedSheet.swift:14 | step 3 | column | fitted card |
| B | Request detail (quotes, approve, status) | DispatchDetailView | Dispatch/DispatchDetailView.swift:16 | push (.dispatchDetail); push inside the ask sheet | 3+ quotes in a phone carousel of 250 pt cards | quotes side by side in columns; timeline left |
| B | Approve a quote (terms, deposit) | DispatchApproveSheet | Dispatch/DispatchQuotes.swift:151 | sheet from request | uncapped | terms beside payment |
| B | How the business gets in | DispatchAccessSheet | Dispatch/DispatchQuotes.swift:312 | sheet from request | uncapped | fitted card |
| B | Mark it done (photos) | DispatchDoneSheet | Dispatch/DispatchPhotos.swift:141 | sheet from request | uncapped | photo grid + note side by side |
| B | Dispatch photo picker | PhotosPicker (DispatchPhotoTrayView) | Dispatch/DispatchPhotos.swift:95 | system picker | system | — (system) |
| B | Sell, lend or give away: photos | GoodsSellSheet (.photos) | Dispatch/Goods/GoodsSellSheet.swift:13 | sheet from the ask sheet | uncapped | photo grid + details side by side |
| B | Sell, lend or give away: details | GoodsSellSheet (.details) | Dispatch/Goods/GoodsSellSheet.swift:13 | step 2 | uncapped | form 2 columns |
| B | Sell, lend or give away: done | GoodsSellSheet (.done) | Dispatch/Goods/GoodsSellSheet.swift:13 | step 3 | column | fitted card |
| B | Ways I can help | WaysICanHelpView | Dispatch/Help/WaysICanHelpView.swift:13 | push from Settings | adaptive chips in column | skills left + pool and rates right |
| B | Online booking for an item | ServiceBookingSheet | ServiceBooking/ServiceBookingSheet.swift:178 | sheet from catalog item editor | capped 640 | page sheet, 2 columns |
| B | Apple Calendar event editor | CalendarEventEditor | ServiceBooking/BookingCalendar.swift:126 | sheet | system | — (system) |
| B | Calendar file (.ics) share | ICSShareSheet | ServiceBooking/BookingCalendar.swift:83 | sheet | share sheet as a sheet | popover |
| B | PDF receipt | Quick Look | Paying/PaidScreenView.swift:64 | system viewer | system | — (system) |
| B | Buy a gift card | GiftCardBuySheet | GiftCards/GiftCardBuySheet.swift:23 | sheet from business page | capped 640; adaptive amount chips | fitted card |
| B | Gift card bought / canceled | GiftCardBuySheet (finished) | GiftCards/GiftCardBuySheet.swift:23 | state | column | fitted card |
| B | Orders, bookings & rewards | ActivityHubView | CustomerHub/ActivityHubView.swift:71 | push from side menu (.myOrders, .rewards, old ledger rows) | tab strip (beside fold) + one segment in column | segments as a sidebar; list + detail |
| B | Active segment | CustomerHubView (active) | CustomerHub/CustomerHubView.swift:13 | segment page | ListOfRows | list left + opened item right |
| B | Active: nothing going on (welcome) | ActivityHubView.welcome | CustomerHub/ActivityHubView.swift:188 | empty state | capped 560 card | — |
| B | Receipts segment | CustomerHubView (receipts) | CustomerHub/CustomerHubView.swift:13 | segment page | ListOfRows | list left + receipt right |
| B | Receipt PDF | Quick Look | CustomerHub/CustomerHubView.swift:40 | system viewer | system | — (system) |
| B | Rewards (punch cards, gift cards) | RewardsView | Rewards/RewardsView.swift:12 | segment of Orders, bookings & rewards | cards stacked, capped 640 | card grid 2–3 across |
| B | Order, book & shop | OrderBookShopView | DiscoverBusinesses/OrderBookShopView.swift:142 | push from Today/Pulse 🔍, Today's pill, side menu | chip and shortcut carousels; results one column | results grid 2–3 across + map beside |
| B | Side menu: switcher open (Personal / Homes / Businesses) | NavigationDrawerView.switcherList | Navigation/NavigationDrawerView+Switcher.swift:17 | Tap the menu's "Switch ⌄" pill | Same overlay panel | Sidebar header menu or popover |
| B | Side menu in Business Mode (← Back to Personal, setup rows) | NavigationDrawerView (business context) | Navigation/NavigationDrawerView+Personal.swift:181 | ☰ in Business Mode | Same overlay | Persistent business sidebar |
| B | Orders · Orders | BusinessOrdersView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:22 | Sub-tab | Phone list in the column | Orders list left + order right |
| B | Orders · Bookings | BookingsInboxView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:30 | Sub-tab | Phone list | List + booking detail; calendar view |
| B | Orders · Quotes | BusinessQuotesListView | Businesses/BusinessMode/BusinessTabRoots.swift:39 | Sub-tab | Phone list | List + request detail |
| B | Orders · Inbox | BusinessInboxView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:45 | Sub-tab | Phone list; chats push | Chat-list split, as Messages |
| B | Catalog · Items & stock | BusinessCatalogView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:81 | Sub-tab | Phone list | Item grid 3–4 across + editor beside |
| B | Catalog · Hours & booking | BusinessLocationsView + Booking setup row | Businesses/BusinessMode/BusinessTabRoots.swift:110 | Sub-tab | One column | Locations list + hours editor beside |
| B | Catalog · Registers | PosConnectionsPanel | Businesses/BusinessMode/BusinessTabRoots.swift:93 | Sub-tab | One panel in the column | Fitted; cards 2 across |
| B | Money · Money hub | BusinessMoneyView | Businesses/BusinessMode/BusinessTabRoots.swift:147 | Sub-tab | One column | Figures 2 columns; chart beside the list |
| B | Money · Invoices | BusinessInvoicesView | Businesses/BusinessMode/BusinessTabRoots.swift:155 | Sub-tab (Money hub off) | Phone list | List + invoice detail |
| B | Money · Payments | BusinessPaymentsView | Businesses/BusinessMode/BusinessTabRoots.swift:159 | Sub-tab (Money hub off) | Phone list | List + payout detail |
| B | Customers · Customers | BusinessCustomersView | Businesses/BusinessMode/BusinessTabRoots.swift:175 | Sub-tab | Phone list | List + customer detail |
| B | Customers · Reviews (one link row) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:180 | Sub-tab | One row in an 840 pt page, mostly empty | Show the reviews inline: list + reply pane |
| B | Customers · Loyalty & Offers (link rows) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:190 | Sub-tab | A few rows, mostly empty | Cards 2–3 across, or inline panels |
| B | Customers · Insights | BusinessInsightsView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:193 | Sub-tab | One column of charts | Charts in a 2-column grid |
| B | Business Mode: "Nothing here for your role" / loading | BusinessSubTabHub (EmptyState, Shimmer) | Businesses/BusinessMode/BusinessTabScreens.swift:142 | State of any hub | Centered empty state | Fine |
| B | Business setup hub ("Public page & profile", "Activity & legal") | BusinessSetupHubView | Businesses/BusinessMode/BusinessTabRoots.swift:308 | Push from Business side-menu setup rows | A few link rows (system bar) | Sidebar section, or rows + the opened screen beside |
| B | Story reader (pushed) | StoryReaderScreen / StoryReaderView | Place/Detail/Magazine/StoryReaderView.swift:18, :75 | Push from a magazine card where one page fits | 680 pt measure, centered | Fine; on narrow iPad windows only |
| B | Story opened from a link (no magazine) | LinkedStoryReader | Place/Detail/Magazine/TodayStoryLinks.swift:129 | Push over Today from a link | Single reader page | Open in the magazine split |
| B | Story place map | StoryMapSheet | Place/Detail/Magazine/StoryHeroView.swift:397 | Sheet from a story's map hero | Full map squeezed into a form sheet | Page sheet or full-screen cover |
| B | Reader text settings (Aa) | StoryReaderAaPanel | Place/Detail/Magazine/StoryReaderSettings.swift:34 | Popover (sheet on a phone) | Popover on iPad (fine) | Keep |
| B | Story source web page | MagazineSafari | Place/Detail/Magazine/StorySourcesSection.swift:233 | Sheet from sources / links | Safari in a form sheet | Page sheet, or open in the reader pane |
| B | Add an event to Calendar (system editor) | MagazineEventEditor | Place/Detail/Magazine/MagazineCalendar.swift:134 | Sheet when calendar access is off | System form sheet | Keep |
| B | Prove a link | ProfileLinkProofView | Profile/Sources/ProfileLinkProofView.swift:12 | push in piece editor | Column | Fitted |
| B | Known for (all lines) | ProfileKnownForScreen | Profile/Sources/ProfileKnownFor.swift:159 | sheet from Known-for block | Form sheet + 672 column | Page sheet, lines in 2 columns |
| B | Write a line about name | ProfileWriteLineView | Profile/Sources/ProfileKnownForWrite.swift:181 | push in Known for | Column | Fitted card |
| B | Shake hands: show code / hold phones together | ProfileHandshakeSheet.showing | Profile/Sources/ProfileHandshakeSheet.swift:113 | sheet from top-bar Shake hands (step 1) | `[.large]` bottom sheet; code ≤280 pt | Fitted card; code beside instructions |
| B | Shake hands: confirm / waiting for them | ProfileHandshakeSheet.confirm / waiting | Profile/Sources/ProfileHandshakeSheet.swift:186, :198 | step 2 | Same | Fitted card |
| B | Shake hands: you met name | ProfileMetView | Profile/Sources/ProfileHandshakeSheet.swift:289 | step 3 | Same | Fitted card |
| B | Scan their code (camera) | ProfileHandshakeScanner | Profile/Sources/ProfileHandshakeScanner.swift:14 | push in handshake sheet | Camera inside a form sheet; landscape preview unverified | Full-window camera with centred guide |
| B | Met in person (your handshakes) | ProfileHandshakesList | Profile/Sources/ProfileHandshakesList.swift:51 | sheet from Met in person | List in form sheet | Page sheet, 2-column list |
| B | Ask the record | ProfileAskRecordScreen | Profile/Sources/ProfileAskRecord.swift:168 | sheet from Ask button | `[.large]` bottom sheet, chat in readable width | Page sheet: answers left, record lines right |
| B | Who sees what | ProfileWhoSeesWhat | Profile/Sources/ProfileWhoSeesWhat.swift:87 | push in share sheet | Tracks in readable width | Wider tracks with a preview-as pane beside |
| B | Your shelf editor | ProfileShelfEditor | Profile/Sources/ProfileShelfEditor.swift:194 | push from own profile | Column; picture grid phone-sized | Shelf grid 4–6 across |
| B | Your doors editor | ProfileDoorsEditor | Profile/Sources/ProfileDoors.swift:289 | push from own profile | Column | Form in 2 columns |
| B | Request or pay money (a person) | PersonMoneySheet | Chat/Conversation/PersonMoneySheet.swift:16 | sheet from chat money card / + and from Wallet | Fitted card on iPad (fine) | Keep |
| B | Businesses that know me | KnownBusinessesView | Settings/Privacy/KnownBusinesses/KnownBusinessesView.swift:13 | Privacy sub-screen | List in column | Business cards 2–3 across |
| B | Pay or request: choose a person | PayWalletPersonPicker | Wallet/PayWalletActions.swift:168 | sheet from Wallet Pay / Request | List in form sheet | Popover / fitted card |
| B | Scan a pay code | PayQRScannerSheet | Wallet/PayWalletActions.swift:329 | cover from person picker | Full-screen camera (fine); landscape unverified | Keep |
| B | Invoice opened as a sheet | `invoiceSheet` → InvoiceDetailView | ContentDetail/InvoiceSheet.swift:16 | sheet from chat money cards, invitee booking, My bookings | form sheet on iPad; no column where the sheet fills (Duo) | page-sized sheet with the column, or side panel |
| B | Add a tip before paying (invoice) | InvoiceTipSheet | ContentDetail/InvoiceTipSheet.swift:14 | sheet `[.large]` from invoice | tall sheet for 4 buttons; fixed 2-col grid (fine) | fitted card |
| B | Search — Items tab page | UniversalSearchItemList | UniversalSearch/UniversalSearchItemViews.swift:169 | segment page | single-column list of items | adaptive grid of item cards 3–4 across |
| B | Cancel job? / delete notification | `.alert` / `.confirmationDialog` | Notifications/NoticeActions.swift:196; NotificationsView.swift:42 | system | system | — |

---

## Full inventory by area


---

### Coverage: Scheduling — 326 Swift files, all read or grepped; 149 screens listed.

Paths below are under `frontend/apps/ios/Pantopus/Features/Scheduling/`. Every routed screen is pushed through `SchedulingRouter` (Routing/SchedulingRouter.swift); the `Routing/Stubs/*StubView.swift` files are thin wrappers that only hand the route to the real view. "Not linked" = no caller in the app or a deep link today (the route or view exists and ships).

Grade context: inside a tab stack (`HubRoute.scheduling` / `YouRoute.scheduling`) a pushed screen gets `.readableColumn()` from the tab root, so it is centered (B). Two hosts present Scheduling screens in their own NavigationStack **without** `.readableColumn()`, so those run edge to edge on iPad and the open Duo (C): `HomeSchedulingRouteHost` (Home/Shared/HomeSchedulingKit.swift:328, a full-screen cover from the Home calendar) and `ServiceBookingFlow` (Features/ServiceBooking/ServiceBookingFlow.swift:100, outside this folder, the cover for `/book…` links, business-profile services and local offers).

#### Setup (hub, wizard, onboarding, settings)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Scheduling hub (summary, booking-link card, agenda, manage rows, status footer) | SchedulingHubScreen | Setup/Hub/SchedulingHubScreen.swift:16 | push from You, business menu, Business-mode Catalog | CHANGED | B | phone column, empty sides; bar spans window (OK) | 2 columns: summary + link card left, agenda + manage right |
| Hub first run ("Start setup" hero, no event types yet) | HubEmptyState | Setup/Hub/HubComponents.swift:528 | state of hub | CHANGED | B | centered hero only | hero left + setup checklist / what-you-get right |
| Share booking link from hub (system share) | HubShareSheet | Setup/Hub/SchedulingHubScreen.swift:415 | sheet from hub Share | CHANGED | C | UIActivityViewController in a full sheet: big near-empty sheet on iPad | popover anchored to Share |
| Set up booking link: claim your link | FirstRunWizardScreen | Setup/Wizard/FirstRunWizardScreen.swift:66 | wizard step 1 of 3; push from hub / zero state | OLD | B | WizardShell column (bar spans window, buttons beside fold) | field left + live link-card preview right |
| Set up booking link: meeting type & length | FirstRunWizardScreen | Setup/Wizard/FirstRunWizardScreen.swift:77 | wizard step 2 of 3 | OLD | B | phone column | type cards 2–3 across |
| Set up booking link: weekly hours (+ resume banner) | FirstRunWizardScreen | Setup/Wizard/FirstRunWizardScreen.swift:88 | wizard step 3 of 3 | OLD | B | day rows phone width | 7-day hours grid across + timezone aside |
| Set up booking link: your link is live | FirstRunWizardScreen | Setup/Wizard/FirstRunWizardScreen.swift:103 | wizard success | OLD | B | centered hero | hero + share targets side by side |
| Wizard share sheet (system) | WizardShareSheet | Setup/Wizard/FirstRunWizardScreen.swift:174 | sheet from wizard success | OLD | C | UIActivityViewController in a sheet | popover anchored to Share |
| Home onboarding: choose who's scheduled | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:89 | step 1 of 2; push from hub (Home pillar) | OLD | B | member list in column | member cards 2–3 across |
| Home onboarding: how times combine (collective / round robin) | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:95 | step 2 of 2 | OLD | B | stacked mode cards | mode cards side by side + composed-hours preview |
| Business onboarding: claim business link | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:129 | step 1 of 4; push from hub (Business) | OLD | B | phone column | field left + link preview right |
| Business onboarding: add first service | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:142 | step 2 of 4 | OLD | B | stacked service picker | service templates grid |
| Business onboarding: seat your team | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:148 | step 3 of 4 | OLD | B | team list in column | team grid 2 columns |
| Business onboarding: auto-confirm or approve | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:159 | step 4 of 4 | OLD | B | stacked choices | two option cards side by side |
| Onboarding done: family link / business live | SchedulingOnboardingScreen | Setup/Onboarding/SchedulingOnboardingScreen.swift:175 | wizard success | OLD | B | centered hero | hero + share targets side by side |
| Onboarding share sheet (system) | OnboardingShareSheet | Setup/Onboarding/SchedulingOnboardingScreen.swift:802 | sheet from onboarding success | OLD | C | UIActivityViewController in a sheet | popover anchored to Share |
| Booking settings | SchedulingSettingsScreen | Setup/Settings/SchedulingSettingsScreen.swift:16 | push from hub ••• | CHANGED | B | grouped rows in column | groups in 2 columns, or group list left + detail right |
| Reset link / Disable scheduling confirmations | confirmationDialog | Setup/Settings/SchedulingSettingsScreen.swift:35 | dialog from settings | CHANGED | B | system dialog (adapts) | popover anchored to the row |
| Booking notification preferences (event × channel matrix) | SchedulingNotificationPrefsScreen | Setup/Notifications/SchedulingNotificationPrefsScreen.swift:19 | push from settings | OLD | B | channel chips crammed per row | real table: events as rows, Push/Email/SMS as columns |

#### EventTypes

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Event types / services list (Active / Hidden) | EventTypeListView | EventTypes/List/EventTypeListView.swift:37 | push from hub, booking page, business settings, weekly hours | OLD | B | rows in column | list left + editor right, or service cards 2–3 across |
| Event types first run (template chips) | EventTypesEmptyTemplates | EventTypes/List/EventTypeListView.swift:565 | state of list | OLD | B | centered column | templates grid 3 across |
| Event type ••• menu (custom floating card) | EventTypeOverflowMenu | EventTypes/List/EventTypeListView.swift:694 | popover over list row | OLD | B | custom anchored card; works | system popover/menu |
| Share event type link (system share) | SystemShareSheet (shared) | EventTypes/List/EventTypeListView.swift:103 | sheet from ••• menu | OLD | C | UIActivityViewController in a sheet | popover anchored to the row |
| Event type editor (basics, durations, location, pricing, advanced) | EventTypeEditorView | EventTypes/Editor/EventTypeEditorView.swift:16 | push from list, booking page, one-off, performance | CHANGED | B | long FormShell in column | form 2 columns + live booking-card preview |
| Intake questions editor | IntakeQuestionsEditorView | EventTypes/IntakeQuestions/IntakeQuestionsEditorView.swift:17 | push from event type editor | OLD | B | inline edit group in list | question list left + edit panel right |
| Connected calendars | ConnectedCalendarsView | EventTypes/ConnectedCalendars/ConnectedCalendarsView.swift:84 | push from hub | OLD | B | provider rows in column | provider tiles 2 across + synced accounts panel |

#### Availability

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Availability schedules list | AvailabilityScheduleListView | Availability/ScheduleList/AvailabilityScheduleListView.swift:18 | push from hub, settings, event editor, member hours | OLD | B | cards in column | list left + weekly-hours editor right |
| Schedule actions (default / rename / duplicate / delete) | confirmationDialog | Availability/ScheduleList/AvailabilityScheduleListView.swift:44 | dialog from kebab | OLD | B | system dialog, not anchored to kebab | popover anchored to kebab |
| Weekly hours editor | WeeklyHoursEditorView | Availability/WeeklyHours/WeeklyHoursEditorView.swift:14 | push from schedules list, event editor | OLD | B | day rows in column | 7-column week timeline beside name/timezone/links |
| Copy hours to other days | DayCopyPopover | Availability/WeeklyHours/WeeklyHoursComponents.swift:20 | popover from day row | CHANGED | B | real popover; fine | keep |
| Time range picker (start/end wheels) | TimeRangePickerSheet | Availability/WeeklyHours/WeeklyHoursComponents.swift:384 | sheet from day range, date overrides | CHANGED | C | fixed `.height(500/540)` detent: oddly sized on iPad | popover with compact time pickers on the range chip |
| Date overrides & holidays (calendar, composer, list, holidays) | DateOverridesView | Availability/DateOverrides/DateOverridesView.swift:20 | sheet from weekly hours (default detent); push from member hours | OLD | C | pushed: drawn grabber + Done under the system bar (two headers); 7-col calendar stretches | month calendar left + overrides/holidays right |
| Block a date range | rangeComposer | Availability/DateOverrides/DateOverridesView.swift:418 | sheet from date overrides | OLD | C | `.medium/.large`: half-empty on iPad | fitted card / popover |
| Block off time | BlockOffTimeView | Availability/BlockOffTime/BlockOffTimeView.swift:12 | sheet from weekly hours; push from member hours | OLD | B | short FormShell, tall sheet | fitted card sheet |
| Block off: pick date | BlockDatePickerSheet | Availability/BlockOffTime/BlockOffTimeView.swift:277 | sheet from block off | OLD | C | graphical picker in `.medium/.large` sheet | popover from date field |
| Block off: pick start / end time | BlockTimePickerSheet | Availability/BlockOffTime/BlockOffTimeView.swift:303 | sheet from block off | OLD | C | fixed `.height(320)` | popover with compact time picker |
| Booking limits & notice rules | BookingLimitsView | Availability/BookingLimits/BookingLimitsView.swift:13 | push from event editor, weekly hours | OLD | B | rule cards in column | rule cards 2 columns |

#### BookingPage

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Booking page editor (status, slug, header, services, copy, visibility) | BookingPageManagementView | BookingPage/BookingPageManagementView.swift:17 | push from inbox, insights, roster | OLD | B | long FormShell in column | form left + live public-page preview right |
| Public page preview (read-only render) | BookingPagePreviewView | BookingPage/BookingPagePreviewView.swift:13 | cover from booking page | OLD | C | cover without readableColumn: header, cards and bottom "Pick a time" bar run edge to edge | page in centered column; host card left + services right as on web |
| Share your link (URL, targets, QR, toggles, regenerate) | ShareLinkSheet | SharedUI/ShareLinkSheet.swift:22 | sheet from booking page (`.large`) | OLD | B | long single column in sheet | QR left + link/targets/toggles right, fitted card |
| System share for booking link | BookingLinkActions.presentShare | BookingPage/BookingPageSupport.swift:85 | from share-link sheet Share | OLD | C | UIKit popover with sourceView only: arrow points at the sheet's top-left corner | anchor to the Share button |
| QR code full screen | qrFullScreen | SharedUI/ShareLinkSheet.swift:386 | cover from share-link sheet | OLD | B | centered, QR fixed 184 pt (tiny on 13") | scale QR to screen; QR beside URL in landscape |
| One-off link: configure | OneOffLinkGeneratorView | BookingPage/OneOffLinkGeneratorView.swift:15 | not linked (route only) | CHANGED | B | hides bar + swipe-back with no Back (stuck if pushed, all sizes) | form left + "what they'll see" preview right |
| One-off link: generated result | OneOffLinkGeneratorView | BookingPage/OneOffLinkGeneratorView.swift:152 | state after Generate | CHANGED | B | centered card | link card + share targets side by side |
| Booking page zero state ("Start taking bookings") | BookingPageZeroStateView | BookingPage/BookingPageZeroStateView.swift:12 | not linked | OLD | B | centered empty state | fine as is |

#### Bookings (core + extras)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Bookings inbox (Upcoming / Pending / Past… tabs, search) | BookingsInboxView | Bookings/Core/BookingsInboxView.swift:15 | push from hub, business menu; Business-mode Orders · Bookings | CHANGED | B | list in column | list left + booking detail right (Messages-style split) |
| Booking detail (host) | BookingDetailView | Bookings/Core/BookingDetailView.swift:15 | push from inbox, manual booking, notification; cover from Home calendar | CHANGED | B | centered; edge to edge when opened from Home calendar cover | right pane of inbox split; summary + timeline 2 columns |
| Review / decline request | ApproveDeclineSheet | Bookings/Core/ApproveDeclineSheet.swift:106 | sheet from inbox/detail (`.large`) | CHANGED | B | tall sheet, short content | fitted card |
| Reschedule booking (host) | RescheduleReassignSheet | Bookings/Core/RescheduleReassignSheet.swift:16 | sheet from inbox/detail (`.large`) | CHANGED | B | calendar + times stacked | page sheet: calendar left + times right |
| Reassign to a teammate | ReassignSheet | Bookings/Core/ReassignSheet.swift:99 | sheet from inbox/detail (business) | NEW | C | `.medium/.large`: half-empty on iPad | fitted card |
| Cancel & refund | CancelRefundSheet | Bookings/Core/CancelRefundSheet.swift:302 | sheet from inbox/detail (`.large`) | CHANGED | B | tall sheet | fitted card |
| Cancel a quote's visit (unschedule vs cancel job) | QuoteVisitCancelView | Bookings/Core/CancelRefundSheet+QuoteVisit.swift:72 | variant inside cancel sheet | NEW | B | stacked choices in tall sheet | two choices side by side in fitted card |
| Booking search & filter | BookingFilterSheet | Bookings/Extras/Filter/BookingFilterSheet.swift:14 | sheet from inbox Filter (`.large`) | CHANGED | B | full sheet for chips | popover from Filter, or filter sidebar beside list |
| Manual booking: pick event type | ManualBookingView | Bookings/Extras/ManualBooking/ManualBookingView.swift:103 | wizard step 1 of 4; push from hub, roster | CHANGED | B | WizardShell column | event cards 2 across |
| Manual booking: pick time | ManualBookingView | Bookings/Extras/ManualBooking/ManualBookingView.swift:163 | wizard step 2 of 4 | CHANGED | B | phone day strip + slot rows | calendar left + times right |
| Manual booking: client details | ManualBookingView | Bookings/Extras/ManualBooking/ManualBookingView.swift:272 | wizard step 3 of 4 | CHANGED | B | phone column | form 2 columns |
| Manual booking: review | ManualBookingView | Bookings/Extras/ManualBooking/ManualBookingView.swift:449 | wizard step 4 of 4 | CHANGED | B | phone column | summary left + notify options right |
| Manual booking: created | ManualBookingView | Bookings/Extras/ManualBooking/ManualBookingView.swift:494 | wizard done | CHANGED | B | centered hero | fine |
| Double-book warning (custom dialog) | DoubleBookWarningDialog | Bookings/Extras/DoubleBook/DoubleBookWarningDialog.swift:33 | overlay in manual booking | OLD | B | centered 300 pt card; fine | keep |
| Group roster & seats | GroupRosterView | Bookings/Extras/Roster/GroupRosterView.swift:13 | not linked | OLD | B | sections in column | seated left + waitlist right |
| Send a nudge | SendNudgeSheet | Bookings/Extras/Nudge/SendNudgeSheet.swift:13 | sheet from roster (`.large`) | OLD | B | tall sheet | fitted card |
| Nudge send confirmation | confirmationDialog | Bookings/Extras/Nudge/SendNudgeSheet.swift:90 | dialog in nudge sheet | OLD | B | system dialog | keep |
| Mark no-show (custom dialog) | MarkNoShowDialog | Bookings/Extras/MarkNoShow/MarkNoShowDialog.swift:13 | overlay on roster | OLD | B | centered 300 pt card; fine | keep |
| Waitlist management (host) | WaitlistManagementView | Bookings/Extras/Waitlist/WaitlistManagementView.swift:13 | not linked | OLD | B | rows in column | numbered list + capacity panel aside |
| Join waitlist (invitee) | WaitlistJoinSheet | Bookings/Extras/Waitlist/WaitlistJoinSheet.swift:21 | not linked | OLD | B | `.large`, drawn grabber | fitted card |
| Post-meeting follow-up | BookingFollowUpSheet | Bookings/Extras/FollowUp/BookingFollowUpSheet.swift:13 | not linked | OLD | B | `.large` composer | page sheet: outcome chips left + composer right |

#### Business (team, payments, packages, invoices)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Team booking availability | TeamBookingAvailabilityView | Business/TeamAvailability/TeamBookingAvailabilityView.swift:15 | push from hub, settings, business settings | CHANGED | B | roster in column | roster left + week heat map of the whole team right |
| Pick a service to assign | AssignmentPickerSheet | Business/TeamAvailability/TeamBookingAvailabilityView.swift:298 | sheet from team availability | CHANGED | C | `.medium/.large`: half-empty on iPad | popover from Assignment button |
| My booking hours (member working hours) | MemberWorkingHoursSheet | Business/MemberHours/MemberWorkingHoursSheet.swift:14 | sheet from team availability (`.large`) | OLD | B | day rows in sheet | page sheet with 7-day grid |
| Collective event setup | CollectiveEventSetupSheet | Business/Collective/CollectiveEventSetupSheet.swift:12 | sheet from team availability (`.large`) | OLD | B | tall sheet | fitted card |
| Round-robin assignment | RoundRobinAssignmentSheet | Business/RoundRobin/RoundRobinAssignmentSheet.swift:12 | sheet from team availability (`.large`) | OLD | B | tall sheet | fitted card |
| Business booking settings | BusinessSchedulingSettingsView | Business/Settings/BusinessSchedulingSettingsView.swift:14 | push from hub (Booking rules) | CHANGED | B | groups in column | groups 2 columns |
| Payments setup (Stripe Connect & tax) | PaymentsSetupView | Business/Payments/PaymentsSetupView.swift:14 | push from booking page, settings, Money, invoices, packages | OLD | B | hero + cards stacked | status hero left + account/tax cards right |
| Cancellation & refund policy editor | CancellationPolicyEditorView | Business/Payments/CancellationPolicyEditorView.swift:13 | push from settings, no-show report | OLD | B | presets then preview stacked | presets left + live invitee preview right |
| Packages list (Active / Archived, Stripe gate) | SchedulingPackagesListView | Business/Packages/SchedulingPackagesListView.swift:12 | push from hub, Money | OLD | B | rows in column | package cards grid 2–3 across |
| Package editor | PackageEditorView | Business/Packages/PackageEditorView.swift:13 | push from packages list | OLD | B | FormShell in column | form left + package card preview right |
| Buy a package (checkout) | BuyPackageView | Business/Packages/BuyPackageView.swift:13 | push from booking landing, my packages | CHANGED | B | stacked summary + Pay | order summary left + pay panel right |
| My packages / credits | MyPackagesView | Business/Packages/MyPackagesView.swift:13 | push from Orders / activity hub, buy package | CHANGED | B | credit cards in column | credit cards 2 across |
| Use a credit on a booking | UseCreditSheet | Business/Packages/UseCreditSheet.swift:86 | sheet from my packages | OLD | C | `.medium/.large`: half-empty on iPad | fitted card |
| Invoices list (Stripe gate) | InvoicesListView | Business/Invoices/InvoicesListView.swift:12 | push from Money / Place | CHANGED | B | rows in column | list left + invoice detail right |
| Invoice detail (owner) | SchedulingInvoiceDetailView | Business/Invoices/SchedulingInvoiceDetailView.swift:17 | push from invoices list, notification | CHANGED | B | phone column, docked Send/Share | detail pane of split; wider line-items table |
| Share invoice (system ShareLink) | ShareLink | Business/Invoices/SchedulingInvoiceDetailView.swift:301 | from invoice dock | CHANGED | B | system popover from button; fine | keep |

#### Automations (reminders, workflows, templates)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Default reminders | DefaultRemindersView | Automations/Reminders/DefaultRemindersView.swift:17 | push from settings, event editor; sheet from workflows (`.large`) | OLD | B | pushed: sheet header, Close at column edge | fitted card sheet; rows 2 columns |
| Workflows list (Global / This event type) | WorkflowsListView | Automations/Workflows/WorkflowsListView.swift:16 | not linked (hidden until something sends) | OLD | B | FAB at column's corner | list left + workflow editor right |
| Workflow editor: Build tab | WorkflowEditorView | Automations/Workflows/WorkflowEditorView.swift:113 | push from workflows | OLD | B | sections in column | steps left + live message preview right |
| Workflow editor: Activity tab | WorkflowEditorView | Automations/Workflows/WorkflowEditorView.swift:305 | segment page | OLD | B | list in column | runs table with columns |
| Delete workflow confirmation | confirmationDialog | Automations/Workflows/WorkflowEditorView.swift:74 | dialog | OLD | B | system dialog | keep |
| Trigger picker | TriggerPickerSheet | Automations/Workflows/TriggerPickerSheet.swift:16 | sheet from workflow editor (`.large`) | OLD | B | tall sheet for short list | popover / fitted card |
| Variable picker | VariablePickerSheet | Automations/Templates/VariablePickerSheet.swift:15 | sheet from workflow/template editor | OLD | C | `.medium/.large`: half-empty on iPad | popover anchored to "Insert variable" |
| Message preview (device mock per channel) | MessagePreviewView | Automations/Templates/MessagePreviewView.swift:14 | sheet from workflow/template editor (`.large`); route not linked | OLD | B | one mock at a time behind tabs | all four channel mocks side by side |
| Template library | MessageTemplateLibraryView | Automations/Templates/MessageTemplateLibraryView.swift:15 | push from workflows (hidden) | OLD | B | grouped cards in column | template cards grid |
| Template editor | MessageTemplateEditorView | Automations/Templates/MessageTemplateEditorView.swift:13 | push from library | OLD | B | sections in column | editor left + live preview right |
| Delete template confirmation | confirmationDialog | Automations/Templates/MessageTemplateEditorView.swift:55 | dialog | OLD | B | system dialog | keep |

#### Insights

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Insights dashboard (tiles, trend, top types; "not enough data" empty) | InsightsDashboardView | Insights/InsightsDashboardView.swift:14 | push from hub summary card | OLD | B | fixed 2×2 tiles, chart in column | 4 tiles across; trend + top types side by side |
| Per-event-type performance | PerEventTypePerformanceView | Insights/PerEventTypePerformanceView.swift:13 | push from insights | OLD | B | cards stacked | funnel + breakdown side by side |
| No-show report | NoShowReportView | Insights/NoShowReportView.swift:13 | push from insights | OLD | B | cards stacked | stats row across + ranked list beside |
| Team performance | TeamPerformanceView | Insights/TeamPerformanceView.swift:14 | push from insights | OLD | B | ranked rows in column | member table with metric columns |
| Period & filter | InsightsPeriodFilterSheet | Insights/InsightsPeriodFilterSheet.swift:14 | sheet from each insights screen | OLD | C | `.medium/.large`: half-empty on iPad | popover from period chip |

#### Invitee (public booking flow, customer)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Booking page (host banner, services, packages; paused/empty) | BookingLandingView | Invitee/Discovery/BookingLandingView.swift:14 | cover (ServiceBookingFlow) from `/book/:slug`; push from My bookings / manage | CHANGED | C | in the cover: banner, host card, service rows run edge to edge | banner across; host card left + services/packages right |
| Pick a time (month calendar + slots, host chips) | DiscoverySlotPickerView | Invitee/Discovery/DiscoverySlotPickerView.swift:15 | cover from business-profile service, local offer, `/book` link, one-off link; push from landing | CHANGED | C | edge to edge: 7-col calendar cells huge, slot rows full width | calendar left + times right (Calendly) |
| No availability ("nothing open") | NoAvailabilityView | Invitee/Discovery/NoAvailabilityView.swift:13 | not linked | OLD | B | centered state | fine |
| Your details (intake form) | InviteeIntakeFormView | Invitee/Confirm/InviteeIntakeFormView.swift:17 | push from pick a time | CHANGED | C | in cover: fields and bottom CTA edge to edge | booking summary left + form right |
| Review & confirm (price, credit, policy) | InviteeReviewConfirmView | Invitee/Confirm/InviteeReviewConfirmView.swift:15 | push from intake | CHANGED | C | in cover: edge to edge, CTA across window | summary left + pay panel right |
| Booking confirmed (hero, money, timeline, receipt) | InviteeConfirmedView | Invitee/Confirm/InviteeConfirmedView.swift:14 | push from review; My bookings | CHANGED | C | in cover: edge to edge; confetti band fixed 300 pt | hero left + summary/receipt right |
| Your booking (manage: reschedule, cancel, pay, chat) | InviteeManageBookingView | Invitee/Confirm/InviteeManageBookingView.swift:16 | push from Orders/My bookings/confirmed; cover via `/booking/:token` | CHANGED | C | edge to edge from the link cover; centered when pushed | summary left + actions right |
| Reschedule (invitee) | InviteeRescheduleView | Invitee/Confirm/InviteeRescheduleView.swift:13 | sheet from manage (own stack, default detent) | CHANGED | B | calendar + times stacked in sheet | page sheet: calendar left + times right |
| Cancel booking (invitee) | CancelBookingSheet | Invitee/Confirm/CancelBookingSheet.swift:13 | sheet from manage (`.fraction(0.65)`) | CHANGED | C | fraction detent: odd size on iPad | fitted card |
| Add to calendar (providers) | AddToCalendarSheet | SharedUI/AddToCalendarSheet.swift:84 | sheet from confirmed/manage via BookingCalendar (`.fraction(0.65)`) | CHANGED | C | fraction detent | popover from button / fitted card |
| Share .ics file (system share) | ICSShareSheet | Invitee/Confirm/InviteeConfirmedView.swift:431 | sheet after "Download .ics" | CHANGED | C | UIActivityViewController in a sheet | popover anchored to the row |
| Booking policy blocked (cutoff / partial refund) | PolicyBlockedView | Invitee/Edge/PolicyBlockedView.swift:14 | push from manage | OLD | B | centered; edge to edge inside link cover | summary left + policy + actions right |
| Policy-blocked choice confirmation | confirmationDialog | Invitee/Edge/PolicyBlockedView.swift:32 | dialog | OLD | B | system dialog | keep |
| Cancellation policy (read-only) | CancellationPolicySheet | SharedUI/CancellationPolicySheet.swift:53 | sheet from review, policy blocked | OLD | C | `.medium/.large`: half-empty on iPad | fitted card / popover |
| Slot taken (full screen) | SlotTakenScreenView | Invitee/Edge/SlotTakenScreenView.swift:13 | not linked | OLD | B | centered | fine |
| Payment failed / retry (declined, hold expired, uncertain) | PaymentFailedView | Invitee/Edge/PaymentFailedView.swift:13 | not linked | OLD | B | centered halo + dock | fine |
| Link unavailable / expired / paused / secret code | TerminalStateView | Invitee/Edge/TerminalStateView.swift:14 | not linked | OLD | B | centered halo + dock | fine |
| Open in app hand-off | DeepLinkHandoffView | Invitee/Edge/DeepLinkHandoffView.swift:14 | not linked | OLD | B | centered | fine |
| My bookings (Upcoming / Past) | MyBookingsView | Invitee/Edge/MyBookingsView.swift:14 | Bookings segment of Orders, bookings & rewards; `/app/scheduling/my-bookings`; my packages | CHANGED | B | list in column | list left + booking right |
| Recurring series: set weekday, time, count | RecurringSetupView | Invitee/Edge/RecurringSetupView.swift:81 | not linked; step 1 of 2 | OLD | B | stacked controls + preview | controls left + occurrence preview right |
| Recurring series: review | RecurringSetupView | Invitee/Edge/RecurringSetupView.swift:113 | step 2 of 2 | OLD | B | recap in column | recap left + totals right |
| Recurring series: booked | RecurringSetupView | Invitee/Edge/RecurringSetupView.swift:641 | done | OLD | B | centered | fine |

#### Home (home calendar tools, resources, visits)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Home calendar "create" menu (event, find a time, resource, visit) | HomeCalendarCreateMenu | Home/Calendar/HomeCalendarCreateMenu.swift:49 | sheet from Home calendar FAB | OLD | C | fixed `.height(340)` | popover from FAB / fitted card |
| Home scheduling cover (Done + own stack) | HomeSchedulingRouteHost | Home/Shared/HomeSchedulingKit.swift:328 | cover from Home calendar | OLD | C | no readableColumn: every screen opened through it runs edge to edge | add readableColumn to root + destinations (or page sheet) |
| Find a time: setup (members, mode, length, window) | FindATimeSetupView | Home/FindATime/FindATimeSetupView.swift:15 | cover from create menu; push from who's free | OLD | C | edge to edge FormShell in cover | members left + options right |
| Find a time: computing | FindATimeSetupView | Home/FindATime/FindATimeSetupView.swift:490 | state after Next | OLD | C | edge to edge (centered spinner OK) | fine once in column |
| Find a time: date window | dateSheet | Home/FindATime/FindATimeSetupView.swift:471 | sheet from setup | OLD | C | `.medium` form with two pickers | popover with range calendar |
| Suggested times (ranked, Best, send proposal) | FindATimeSuggestedView | Home/FindATime/FindATimeSuggestedView.swift:14 | push from setup, who's free | OLD | C | edge to edge list + sticky send bar | ranked list left + member free/busy grid right |
| Edit find-a-time (setup in a sheet) | FindATimeSetupView | Home/FindATime/FindATimeSuggestedView.swift:56 | sheet from suggested (own stack) | OLD | B | default sheet | page sheet 2 columns |
| Poll response (Works / If needed / Can't) | PollResponseView | Home/FindATime/PollResponseView.swift:13 | push from suggested | OLD | C | edge to edge in cover + submit bar | times as a grid of columns |
| Who's free (members × time heat grid) | WhosFreeView | Home/FindATime/WhosFreeView.swift:13 | cover from Home calendar | OLD | C | 6-col heat grid stretched across window | full week grid (days × hours), members down the side |
| Free block options | popoverCard | Home/FindATime/WhosFreeView.swift:382 | popover from heat cell | OLD | B | real popover, fixed 134 pt; fine | keep |
| Permission-gated scheduler (read-only agenda) | GatedSchedulerView | Home/GatedScheduler/GatedSchedulerView.swift:15 | not linked | OLD | B | agenda in column | month grid left + agenda right |
| My household availability (exposure settings) | MyHouseholdAvailabilityView | Home/HouseholdAvailability/MyHouseholdAvailabilityView.swift:13 | not linked | OLD | B | settings list in column | groups 2 columns |
| Hide my free/busy confirmation | confirmationDialog | Home/HouseholdAvailability/MyHouseholdAvailabilityView.swift:29 | dialog | OLD | B | system dialog | keep |
| Bookable resources list | ResourceListView | Home/Resources/ResourceListView.swift:16 | cover from create menu ("Book a resource") | OLD | C | edge to edge in cover | resource cards grid / list + detail |
| Resources first run (templates) | ResourceListView | Home/Resources/ResourceListView.swift:107 | state of list | OLD | C | edge to edge in cover | templates grid |
| Resource detail (rules, upcoming, approvals, Book this) | ResourceDetailView | Home/Resources/ResourceDetailView.swift:12 | push from resources list | OLD | C | edge to edge + sticky CTA | rules left + booking calendar right |
| Resource editor | ResourceEditorView | Home/Resources/ResourceEditorView.swift:13 | push from list/detail | OLD | C | edge to edge FormShell | form 2 columns |
| Delete resource (custom dialog) | ResourceDeleteDialog | Home/Resources/ResourceEditorView.swift:432 | overlay on editor | OLD | B | centered 320 pt card | keep |
| Book a resource (hour grid, for whom) | BookResourceView | Home/Resources/BookResourceView.swift:13 | push from resource detail | OLD | C | fixed 4-col hour grid stretched edge to edge | day timeline across + for-whom panel beside |
| Book a resource: booked / request sent | BookResourceView | Home/Resources/BookResourceView.swift:252 | state after submit | OLD | C | edge to edge in cover | centered card |
| Schedule a visit | ScheduleVisitView | Home/Resources/ScheduleVisitView.swift:12 | cover from create menu | OLD | C | edge to edge FormShell | form 2 columns |
| Visit detail | VisitDetailView | Home/Resources/VisitDetailView.swift:13 | push from schedule visit | OLD | C | edge to edge in cover | details left + actions right |
| Edit visit | VisitEditSheet | Home/Resources/VisitDetailView.swift:412 | sheet from visit detail (default) | OLD | B | default sheet | fitted card |
| Cancel visit confirmation | confirmationDialog | Home/Resources/VisitDetailView.swift:73 | dialog | OLD | B | system dialog | keep |

#### Polish (notification channels)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Notification channels (Push / Email / SMS, more channels) | NotificationChannelManagerView | Polish/H15/NotificationChannelManagerView.swift:22 | push from settings | OLD | B | rows in column | channel cards across + legend aside |
| Connect a channel (push ask, email verify, SMS code, connected, push denied) | NotificationChannelPromptView | Polish/H15/NotificationChannelPromptView.swift:15 | sheet from channels (`[.large, .fraction(0.75)]`) | OLD | C | fraction detent; centered hero in tall sheet | fitted card |
| Notification permission screen | NotificationPermissionScreenView | Polish/H15/NotificationPermissionScreen.swift:14 | not linked | OLD | B | centered prompt | fine |

#### SharedUI (sheets reused across areas)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| That time was just taken (409 recovery, nearest times) | SlotTakenSheet | SharedUI/SlotTakenSheet.swift:17 | sheet from review, host + invitee reschedule, recurring, book resource, manual booking | CHANGED | C | 5 of 6 callers `.medium/.large`: half-empty on iPad | fitted card |
| Timezone selector (search, detected, common) | TimezoneSelectorSheet | SharedUI/TimezoneSelectorSheet.swift:16 | sheet from pick a time, intake, both reschedules, suggested, weekly hours, member hours, business settings | OLD | C | 3 callers `.medium/.large`, rest default/`.large` | popover from timezone chip |

#### Unsure

- Whether the open iPhone Duo shows sheets as full-width phone sheets (the layer's comments say iPhones, the Duo included, keep phone sheets). If so, every sheet graded B here also runs ~950 pt edge to edge on the open Duo, because no Scheduling sheet limits its content width. Not checked on a device.
- How iPadOS sizes the `.large`-only and default sheets (form vs tall bottom sheet); graded B ("nothing gained") rather than C.
- Routed here but drawn outside this folder, so not graded: Home calendar `HubRoute.homeCalendar` / `SchedulingRoute.homeCalendar` (Features/Homes/Calendar/HomeCalendarView.swift), Home event detail (Features/Homes/Calendar/EventDetailView.swift), Home event editor (Features/Homes/Calendar/CalendarEventFormRoute.swift), Payouts & earnings (Features/Wallet/Scheduling/PayoutsEarningsView.swift), Booking chat (Features/ServiceBooking/BookingChat.swift, pushed with `navigationDestination(item:)` from booking detail and manage booking, so it gets no readableColumn), Apple Calendar editor and `.ics` flow host (Features/ServiceBooking/BookingCalendar.swift), invoice pay sheet (`.invoiceSheet`), Stripe PaymentSheet (third party, from buy package and review & confirm).
- `ServiceBookingFlow` (Features/ServiceBooking/ServiceBookingFlow.swift:100) causes the C grades on the invitee screens; the fix belongs in that file (add readableColumn to its root and destinations).
- `SchedulingStubScaffold` (Routing/Stubs/SchedulingStubScaffold.swift:16) is no longer used by any route. It is not a screen.
- Plain system `.alert`s (~27, e.g. "Couldn't save", "Delete event type?") are not listed. The system draws them, and they adapt on their own.
- The unused `addToCalendarSheet` modifier and `EdgeShare` (Invitee/Edge/EdgeSheets.swift:114, EdgeSupport.swift:153) would present add-to-calendar at `.medium/.large` and a share popover anchored to the top-left corner if anything used them.
- Many of these screens are behind launch cut #5 `publicScheduling`, and the home tools are also behind `householdExtras` (Features/Root/HubTabRoot.swift:5028). Invoices, packages, payments and payouts are always on.

#### Shared problems

- No Scheduling screen uses the big screen: there are 0 uses of WideColumns, PlaceColumns, a split view, horizontalSizeClass, ViewThatFits or the widening/fold helpers. Every pushed screen is the phone layout in the reading column, and there are no A grades in this area.
- 0 sheets use `presentationDetentsFittingContentOnIPad` or `presentationSizingPageOnIPad`. 27 sheet presentations use raw `.medium`, `.height(…)` or `.fraction(…)` detents (plus add-to-calendar's `.fraction(0.65)` in ServiceBooking/BookingCalendar.swift) (Insights ×4, timezone ×3, slot-taken ×5, pickers, policy, credit, assignment, reassign, cancel, add-to-calendar, create menu, channel prompt).
- Two hosts drop the reading column. `HomeSchedulingRouteHost` (the Home-calendar cover) runs Find a time, Suggested, Poll, Who's free, Resources (list, detail, editor, book), Schedule visit, Visit detail and Booking detail edge to edge. `ServiceBookingFlow` does the same for Landing, Pick a time, Intake, Review, Confirmed, Manage and Policy blocked.
- Bottom-pinned buttons that a screen draws itself never use `readableColumnBesideFold`. That covers the invitee footers and docks, the hub status footer, the one-off Generate bar, the find-a-time send bar, the poll submit bar, the recurring dock, the policy/payment/terminal/hand-off docks and the buy-package Pay button. With the Duo half folded like a book, the fold runs through them. WizardShell and FormShell screens are fine.
- 5 system share sheets are UIActivityViewController wrapped in a `.sheet` (hub, wizard, onboarding, event types, .ics). `BookingLinkActions.presentShare` anchors its popover to the presenting view with no sourceRect, so the arrow points at the top-left corner. On iPad all of them should be popovers anchored to the Share button.
- Screens built as sheets but also routed keep their sheet chrome when pushed. Date overrides shows a drawn grabber and Done under a second, system bar. Default reminders and Message preview put Close at the column's right edge. Block off time works.
- Date and time pickers sit in half sheets with fixed heights (time range 500/540 pt, block-off time 320 pt, block-off date, find-a-time window). On iPad they should be popovers on the field.
- Some sizes and grids don't scale: the create menu is 340 pt tall, the QR is 184 pt, the who's-free popover is 134 pt wide, the book-resource hour grid has 4 fixed columns and the Insights tiles are a fixed 2×2. The SlotPicker and Date overrides 7-column calendars stretch to the full column, or edge to edge inside the covers.
- Most custom top bars already have `topBarSpansWindow` (SetupTopBar, SettingsTopBar52, AutoTopBar, InsightsTopBar, BizTopBar, PkgTopBar, FormShell, WizardShell, inbox, detail, event types, landing Back), so Back sits in the corner on iPad. The exception is AutoSheetHeader on pushed screens.

---

### Coverage: Mailbox, CeremonialMail, CeremonialMailOpen — 307 Swift files, all read or grepped; 139 screens listed.

Paths are under `frontend/apps/ios/Pantopus/Features/`. "Mail split" = the Mail tab's two columns (`MailSplitView`, Mailbox left, opened screen right) on an iPad window ≥ 800 pt and on the open Duo held sideways; every screen the Mailbox opens lands in its right pane there. "Duo column" = one reading column on the open Duo (no split). "improved" = the card round's server switch ("cards on big screens").

#### Mailbox / MailboxRoot (the Mail tab)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| The Mailbox (hero, drawers, tabs, mail by day) | MailboxRootView | Mailbox/MailboxRoot/MailboxRootView.swift:16 | tab root (Mail); push from Place / You (.mailboxRoot) | CHANGED | A (iPad ≥800 + Duo sideways) | Duo upright open and iPad <800 / pushed: one list (640 pt on iPad, reading column on Duo; 420 pt only with "improved") | Split on the upright open Duo too; alone, pieces 2 across |
| Incoming mail (Me / Home / Biz drawers) | MailboxPieceList | Mailbox/MailboxRoot/MailboxRootView.swift:253 | segment page (Incoming tab + drawer chips) | CHANGED | A (in Mail split) | Alone: full-width pieces in one column | Pieces 2 across when the Mailbox stands alone |
| Counter (bills and things to act on) | MailCounterShelf | Mailbox/MailboxRoot/MailboxShelves.swift:16 | segment page (Counter tab) | OLD | A (in Mail split) | Alone: phone column | Due list left, item right |
| Vault (folders, filed mail, search) | MailVaultShelf | Mailbox/MailboxRoot/MailboxShelves.swift:137 | segment page (Vault tab) | OLD | A (in Mail split) | Folder grid fixed at 2 across even at 640 pt | Folders left, folder's mail right; adaptive folder grid |
| Sent (cards and letters you sent) | MailSentShelf | Mailbox/Sent/MailSentShelf.swift:15 | segment page (Sent, from hero) | CHANGED | A (in Mail split) | Alone: phone list | Keep split; alone 2 across |
| Home drawer locked ("Verify your home") | MailClosedHomeDrawer | Mailbox/MailboxRoot/MailboxShelves.swift:345 | segment page (unverified Home drawer) | OLD | B | Prompt in list column; right pane says only "Pick a piece" | Put the verify prompt in the right pane |
| Mailbox empty / error / loading | MailboxPieceList (EmptyState, ErrorState) | Mailbox/MailboxRoot/MailboxRootView.swift:324 | state | CHANGED | B | Empty card in the list column | Empty illustration in the right pane |
| Right pane before a piece is picked | MailPiecePlaceholder | Mailbox/MailboxRoot/MailSideBySide.swift:280 | Mail split right pane | CHANGED | A (both) | — | Keep (could show today's summary) |
| Christmas cards in the empty right pane | MailCardsPane | Mailbox/MailboxRoot/MailCardsPane.swift:16 | Mail split right pane, iPad, "improved" | NEW | A (iPad only) | Duo sideways shows the plain placeholder | Same pane on the Duo |

#### Mailbox / MailDetail (a piece of mail, its variants and sheets)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Letter page (plain letter) | GenericMailDetailLayout.plainLetterPage | Mailbox/MailDetail/Variants/GenericMailDetailLayout.swift:368 | push (.mailItemDetail) from Mailbox / search / vault; Mail split right pane | OLD | A (iPad side panel ≥760 + Mail split) | Duo column: one column, actions at the end | Letter left, envelope + actions right on the Duo too |
| Letter page with card / booklet / bundle (pinned actions) | GenericMailDetailLayout.pinnedActionsPage | Mailbox/MailDetail/Variants/GenericMailDetailLayout.swift:78 | same | OLD | A (iPad panel) | Duo column: actions pinned at bottom | Panel beside on the Duo |
| Plain mail as cards (no letter) | GenericMailDetailLayout.cards | Mailbox/MailDetail/Variants/GenericMailDetailLayout.swift:203 | same (generic categories) | OLD | A (iPad panel) | Duo column | Panel beside on the Duo |
| Booklet reader (page or all-pages grid) | BookletPager | Mailbox/MailDetail/Components/BookletPager.swift:34 | inside a booklet's letter page | OLD | A (both: two-page spread where it fits, grid 3–4 across) | Upright iPad: one page | Keep |
| Booklet laid open across both halves | HubTabRoot.laidOpenBooklet + BookletPager | Root/HubTabRoot.swift:1113 | "Lay it open as two pages" in Mail split | CHANGED | A (both) | — | Keep |
| Booklet without a letter | BookletDetailLayout | Mailbox/MailDetail/Variants/BookletDetailLayout.swift:23 | push (.mailItemDetail, booklet) | OLD | A (iPad panel) | Duo column | Panel beside |
| Certified mail | CertifiedDetailLayout | Mailbox/MailDetail/Variants/CertifiedDetailLayout.swift:23 | push (certified; launch cut Mail extras) | OLD | A (iPad panel) | Duo column | Panel beside |
| Community notice | CommunityDetailLayout | Mailbox/MailDetail/Variants/CommunityDetailLayout.swift:31 | push (community; Mail extras) | OLD | A (iPad panel) | Duo column; small mini map | Map beside details |
| Coupon by mail | CouponDetailLayout | Mailbox/MailDetail/Variants/CouponDetailLayout.swift:18 | push (coupon) | OLD | A (iPad panel) | Duo column | Coupon left, code + actions right |
| Gig by mail (bid) | GigMailDetailLayout | Mailbox/MailDetail/Variants/GigMailDetailLayout.swift:20 | push (gig; launch cut Open gigs) | OLD | A (iPad panel) | Duo column | Panel beside |
| Memory / keepsake | MemoryDetailLayout | Mailbox/MailDetail/Variants/MemoryDetailLayout.swift:18 | push (memory; Mail extras) | OLD | A (iPad panel) | Duo column | Photo large left, words right |
| Package (tracking) | PackageDetailLayout | Mailbox/MailDetail/Variants/PackageDetailLayout.swift:17 | push (package; Household extras) | OLD | A (iPad panel) | Duo column | Timeline beside actions |
| Party invitation | PartyDetailLayout | Mailbox/MailDetail/Variants/PartyDetailLayout.swift:19 | push (party; Mail extras) | OLD | A (iPad panel) | Duo column; small map | Map + RSVP beside invite |
| Records / statement | RecordsDetailLayout | Mailbox/MailDetail/Variants/RecordsDetailLayout.swift:21 | push (records) | OLD | A (iPad panel) | Letterhead fixed 176×211 pt stays tiny | Larger page preview beside facts |
| Mail page loading / error | LoadingLayout, ErrorLayout | Mailbox/MailDetail/MailDetailView.swift:598 | state | OLD | B | Phone skeleton, no panel | Skeleton in the panel layout |
| Who sent it (envelope turned over) | MailSenderSheet | Mailbox/MailDetail/Letter/MailSenderSheet.swift:12 | sheet from letter page | OLD | B (fitted card on iPad) | — | Envelope beside its trail |
| Who sent it, over a card on the table | MailSenderSheet | Mailbox/HolidayCards/Table/CardTableHost.swift:201 | sheet from card table | OLD | C | Raw `[.medium, .large]` detents: half-empty bottom sheet on iPad | `presentationDetentsFittingContentOnIPad` as on the letter page |
| File in the Vault / Save to vault | MailVaultFolderPickers | Mailbox/MailDetail/MailDetailView.swift:655 | dialog; `[.large]` list sheet at large text | OLD | B | Large-text sheet is a tall list | Fitted card |
| Done? / Shred? / Dismiss confirmations | MailDetailView dialogs | Mailbox/MailDetail/MailDetailView.swift:184 | confirmation dialogs | OLD | B | System dialog | Fine |
| Attachment / PDF preview | quickLookPreview | Mailbox/MailDetail/MailDetailView.swift:206 | system Quick Look | OLD | A (system, fills window) | — | Keep |
| A reply to your card (joined card) | MailReplyPage → CardTableJoinedPage | Mailbox/MailDetail/MailReplyPage.swift:12 | cover from letter page | OLD | A (both) | — | Keep |
| Block / report the replier | MailReplyPage dialogs + ReportUserSheet | Mailbox/MailDetail/MailReplyPage.swift:41 | dialog + sheet (sheet owned by Profile) | OLD | B | Report form is a default sheet | Fitted card |
| Certified: sign confirmation | CertifiedConfirmGate | Mailbox/ItemDetail/Bodies/Components/CertifiedConfirmGate.swift:13 | sheet, opens itself on certified mail | OLD | B (fitted on iPad) | — | Fine |
| Certified: terms | CertifiedTermsSheet | Mailbox/ItemDetail/Bodies/Components/CertifiedTermsSheet.swift:17 | sheet from certified mail | OLD | B (fitted on iPad) | Long terms in a fitted card | Page sheet for long terms |

#### Mailbox / ItemDetail

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Old mail item page (not routed) | MailboxItemDetailView + MailboxItemDetailShell | Mailbox/ItemDetail/MailboxItemDetailView.swift:29 | not reached (its own comment: "NOT ROUTED"; preview only) | OLD | C | No wide layout at all (would be the phone page) | Ignore or delete; `MailDetailView` replaced it |

#### Mailbox / LocalOffers (all new)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| A local offer (coupon, postcard, note) | LocalOfferDetailView | Mailbox/LocalOffers/LocalOfferDetailView.swift:19 | push (`navigationDestination(item:)` on the Mailbox) from the Local Offers shelf; Mail split right pane | NEW | C (Duo) | Pushed without `.readableColumn()`; `mailPadFormWidth` is iPad-only, so on the open Duo (one column) ticket, text and buttons run ~950 pt edge to edge | Add `.readableColumn()`; ticket left, QR + facts + actions right |
| Stop offers from this business? | LocalOfferDetailView dialog | Mailbox/LocalOffers/LocalOfferDetailView.swift:96 | dialog | NEW | B | System dialog | Fine |
| Household offer settings | HomeOfferSettingsSheet | Mailbox/LocalOffers/HomeOfferSettingsSheet.swift:116 | sheet from shelf "Manage" and from an offer | NEW | C (iPad) | Raw `[.medium, .large]` detents: half-empty bottom sheet on iPad; content edge to edge in the sheet | `presentationDetentsFittingContentOnIPad` (fitted card) |
| Earn (offer earnings wallet) | MailEarnWalletView | Mailbox/LocalOffers/MailEarnWallet.swift:136 | push from Earn card under the shelf | NEW | C (Duo) | Same as the offer page: no reading column on the open Duo | Add `.readableColumn()`; balance + tax bar left, history right |

#### Mailbox / MailDay

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My mail day (sort today's pieces) | MailDayView | Mailbox/MailDay/MailDayView.swift:26 | push (.mailDay) from Place card / Mail | OLD | A (iPad only) | Duo column | Two columns on the Duo too (Needs a call · Reviewed) |
| Mail day empty / loading / error | MailDayView.emptyBody | Mailbox/MailDay/MailDayView.swift:302 | state | OLD | B | Phone column | Fine |
| Mail day settings | MailDayView.settingsShell | Mailbox/MailDay/MailDayView.swift:360 | in-screen page (gear) | OLD | B | 560 pt form | Form in 2 columns |
| Where should this piece go? | MailDayView dialog | Mailbox/MailDay/MailDayView.swift:227 | dialog | OLD | B | System dialog | Fine |

#### Mailbox / Stamps

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Stamps: digital stamp wallet | StampsRealWalletBody | Mailbox/Stamps/StampsView.swift:130 | push (.stamps) from Mailbox ⋯ | OLD | A (iPad only) | Duo column | 2 columns on the Duo |
| Stamps: collection | StampCollectionSection | Mailbox/Stamps/StampsView.swift:827 | segment page (Stamps, digital stamps off) | OLD | A (iPad grid) | Duo list | Grid on the Duo |
| Stamps: mailbox themes | StampsThemesBody | Mailbox/Stamps/StampsView.swift:981 | segment page (Themes) | OLD | A (iPad grid) | Duo list | Grid on the Duo |
| Stamps loading / error | StampsLoadingBody, StampsErrorBody | Mailbox/Stamps/StampsView.swift:770 | state | OLD | B | — | Fine |
| Stamp books (buy stamps) | StampBooksSheet | Mailbox/HolidayCards/MailStampBooksView.swift:303 | sheet from Stamps, card flow, seal table, Mailbox card row | OLD | B | `[.large]` tall sheet, three books stacked | Books side by side in a fitted/page sheet |
| App Store refund request | StampPurchaseHelp (`.refundRequestSheet`) | Mailbox/HolidayCards/StampPurchaseHelp.swift:5 | system sheet from stamp books | OLD | B (system) | — | Leave |

#### Mailbox / Records

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Home records (assets) | HomeRecordsView | Mailbox/Records/HomeRecordsView.swift:19 | push (.homeRecords) from Mailbox ⋯ | OLD | A (iPad grid) | Duo list | Grid on the Duo |
| One asset's records | HomeRecordsView.assetDetail | Mailbox/Records/HomeRecordsView.swift:252 | in-screen page (tap asset) | OLD | A (iPad 2 columns) | Duo column | Assets list left, asset right |
| Mail to link (suggestions) | HomeRecordsView.suggestionsSheet | Mailbox/Records/HomeRecordsView.swift:397 | sheet | OLD | B | Default sheet | Fitted card |
| Link to which asset? | HomeRecordsView dialog | Mailbox/Records/HomeRecordsView.swift:51 | dialog | OLD | B | System dialog | Fine |

#### Mailbox / Unboxing

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Unboxing: take condition photos | UnboxingView.captureBody | Mailbox/Unboxing/UnboxingView.swift:184 | push (.unboxing) from a package letter | OLD | A (iPad only) | Duo column | Photos beside findings on the Duo |
| Unboxing: filed summary | UnboxingView.filedBody | Mailbox/Unboxing/UnboxingView.swift:280 | step 2 | OLD | A (iPad only) | Duo column | Same |
| Unboxing unavailable / loading | UnboxingView | Mailbox/Unboxing/UnboxingView.swift:146 | state | OLD | B | — | Fine |
| Add a condition photo (camera or library) | UnboxingView dialog | Mailbox/Unboxing/UnboxingView.swift:98 | dialog | OLD | B | System dialog | Fine |
| Camera | SystemCameraPicker | Mailbox/Unboxing/UnboxingView.swift:111 | full-screen cover (system) | OLD | A (system, fills screen) | — | Leave |
| Photo library | photosPicker | Mailbox/Unboxing/UnboxingView.swift:118 | system picker | OLD | B (system) | — | Leave |

#### Mailbox / Translation

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Translation of a letter | MailTranslationView | Mailbox/Translation/MailTranslationView.swift:22 | push (.mailTranslation) from letter ⋯ Translate | OLD | A (iPad panel ≥760) | Duo column | Panel on the Duo too |
| Side by side / Translated / Original | SideBySideView, TranslationReadingView | Mailbox/Translation/Components/SideBySide.swift:64 | segment toggle | OLD | B | Side-by-side columns squeezed into the main column | Original and translation full width side by side |
| Translation loading / error | TranslationLoadingBody, TranslationErrorBody | Mailbox/Translation/MailTranslationView.swift:346 | state | OLD | B | — | Fine |

#### Mailbox / MailParty, MailboxMap, Earn, Disambiguate

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Mail party: find or start one | MailPartyView.discoverFrame | Mailbox/MailParty/MailPartyView.swift:111 | push (.mailParty) from Mailbox ⋯ (Mail extras) | OLD | B | List in reading column | Sessions left, items to start from right |
| Mail party: live session | MailPartyView.liveFrame | Mailbox/MailParty/MailPartyView.swift:255 | in-screen (join / start) | OLD | A (iPad only) | Duo column | 2 columns on the Duo |
| Mailbox spots map (list) | MailboxMapView | Mailbox/MailboxMap/MailboxMapView.swift:24 | push (.mailboxMap); no button in the Mailbox calls it | OLD | A (iPad: map fills, cards on leading side) | Duo: map + bottom sheet squeezed into reading column | Map beside list on the Duo |
| Mailbox spot details | MailboxMapView (selected state) | Mailbox/MailboxMap/MailboxMapView.swift:107 | in-screen (tap pin) | OLD | A (iPad card beside map) | Duo: map shrinks to a 230 pt strip | Map beside details on the Duo |
| Earn: offers | EarnOffersTab | Mailbox/Earn/EarnOffersTab.swift:14 | push (.earn, deep link), Offers tab | OLD | A (iPad grid, 2 across) | Duo list; iPad kept to the 840 pt column | 3 across on a big iPad |
| Earn: earnings | EarnView.populatedColumns | Mailbox/Earn/EarnView.swift:136 | Earnings tab | OLD | A (iPad 2 columns) | Duo column | 2 columns on the Duo |
| Earn empty / loading / error | EarnView.emptyScroll | Mailbox/Earn/EarnView.swift:270 | state | OLD | B | — | Fine |
| Offer code | EarnOffersTab alert | Mailbox/Earn/EarnOffersTab.swift:29 | alert | OLD | B | System alert | Fine |
| Who is this mail for? (scanned envelope) | DisambiguateMailFormView | Mailbox/Disambiguate/DisambiguateMailFormView.swift:15 | DEBUG-only sheet (You tab) | OLD | B | Its two columns never split inside a form sheet | Page sheet if it ever ships |

#### Mailbox / Sent, PackageGig, Search, Vacation, RoutingQueue, Community, MailTask, Vault

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| A card you sent | MailSentPieceView | Mailbox/Sent/MailSentPieceView.swift:17 | push (.mailSentCard) from Sent; Mail split right pane | CHANGED | A (iPad panel ≥760) | Duo: 560 pt column | Card left, trail + actions right on the Duo |
| Your card as they'll see it (table preview) | CardTablePreviewCover → CardTableScreen | Mailbox/HolidayCards/Table/CardTableLinkViews.swift:304 | cover from a sent card and from Look it over | CHANGED | A (both) | — | Keep |
| Their reply with your card | CardTableJoinedPage | Mailbox/Sent/MailSentPieceView.swift:553 | cover from a sent card | CHANGED | A (both) | — | Keep |
| Take your card back? | dialogs | Mailbox/Sent/MailSentPieceView.swift:523 | dialog (also Sent shelf :230) | CHANGED | B | System dialog | Fine |
| A travelling card's journey | CardJourneyPage | Mailbox/HolidayCards/Table/CardTableTravelReader.swift:73 | in-app browser from Sent and card table | OLD | B (system browser) | — | Leave |
| Ask for help with a package (form) | PackageGigView.formFrame | Mailbox/PackageGig/PackageGigView.swift:101 | push (.packageGig) from package letter / mail task | OLD | B | 640 pt form | Form left, package context card right |
| Task posted | PackageGigView.successFrame | Mailbox/PackageGig/PackageGigView.swift:297 | in-screen | OLD | B | — | Fine |
| Package task alert | PackageGigView alert | Mailbox/PackageGig/PackageGigView.swift:46 | alert | OLD | B | System alert | Fine |
| Search all mail | MailboxSearchView | Mailbox/Search/MailboxSearchView.swift:12 | push (.mailboxSearch); in Mail split it takes the Mailbox column | OLD | A (in Mail split) | Alone: one full-width result list | Results left, piece right (as in the split) |
| Hold my mail: set dates | VacationSchedulingBody | Mailbox/Vacation/VacationHoldView.swift:182 | push (.vacationHold) from ⋯ / hold banner | OLD | A (iPad only) | Duo column | 2 columns on the Duo |
| Hold my mail: hold is on | VacationActiveBody | Mailbox/Vacation/VacationHoldView.swift:350 | state | OLD | A (iPad only) | Duo column | Same |
| Pick a date | VacationDatePickerSheet | Mailbox/Vacation/VacationHoldView.swift:746 | sheet | OLD | B (fitted card on iPad) | — | Fine |
| End the hold? | VacationHoldView dialog | Mailbox/Vacation/VacationHoldView.swift:105 | dialog | OLD | B | System dialog | Fine |
| Route this mail (who is it for?) | MailRoutingQueueView | Mailbox/RoutingQueue/MailRoutingQueueView.swift:16 | push (.mailRoutingQueue) from Mailbox header | OLD | B | Form column, one card at a time | Queue left, routing card right |
| Community mail feed | CommunityMailView | Mailbox/Community/CommunityMailView.swift:17 | push (.communityMail) from ⋯ (Mail extras) | OLD | A (iPad grid, 2 across) | Duo list; iPad kept to 840 pt | 3 across on a big iPad |
| Flag this item? | CommunityMailView dialog | Mailbox/Community/CommunityMailView.swift:36 | dialog | OLD | B | System dialog | Fine |
| Mail tasks | MailTaskListView | Mailbox/MailTask/MailTaskListView.swift:26 | push (.mailTaskList) from ⋯ / letter "Create task" | OLD | A (iPad grid) | Duo list | Tasks left, task right |
| New task from a letter | MailTaskListView (create mode) | Mailbox/MailTask/MailTaskListView.swift:121 | mode of the same screen | OLD | B | 640 pt form | Source letter beside the form |
| Post as task? / task alert | MailTaskListView dialogs | Mailbox/MailTask/MailTaskListView.swift:44 | alert + dialog | OLD | B | System dialog | Fine |
| One mail task | MailTaskView | Mailbox/MailTask/MailTaskView.swift:25 | push (.mailTask) | OLD | A (iPad only) | Duo column | 2 columns on the Duo |
| Mail task confirmation | MailTaskView dialog | Mailbox/MailTask/MailTaskView.swift:45 | dialog | OLD | B | System dialog | Fine |
| Vault list (all saved mail) | VaultListView | Mailbox/Vault/VaultListView.swift:14 | push (.mailboxVault) from Unboxing; Place | OLD | B | One shared list (ListOfRows) | Folders left, items right |

#### Mailbox / HolidayCards: the send flow

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Send a card: Who it's for | HolidayCardToStep | Mailbox/HolidayCards/HolidayCardSteps.swift:65 | wizard step 1 of 5 (push .christmasCards; fills the Mail tab on iPad with "improved") | CHANGED | A (iPad desk, "improved", card chosen) | Otherwise and on the Duo: 560 pt column | Card beside the search on the Duo too |
| Pick a card (grid or shelves) | HolidayCardPickStep, HolidayCardShelves | Mailbox/HolidayCards/HolidayCardSteps.swift:594 | wizard step 2 | CHANGED | A (iPad page; open Duo with "improved") | Duo without "improved": 2 across | Keep |
| A collection's page ("All 15") | HolidayCardCollectionPage | Mailbox/HolidayCards/HolidayCardCollectionPage.swift:14 | overlay from shelves | OLD | A (iPad page) | Duo: 2–3 across | Keep |
| Card rack (one card at full size) | HolidayCardRack | Mailbox/HolidayCards/HolidayCardRack.swift:17 | cover from Pick a card | CHANGED | A (both: fold-aware; iPad card beside words) | — | Keep |
| Press-and-hold card preview | HolidayCardHoldPreview | Mailbox/HolidayCards/HolidayCardShelves.swift:485 | context-menu preview | OLD | B | Fixed 340 pt preview everywhere | Larger preview on iPad |
| Write on the back | HolidayCardWriteStep | Mailbox/HolidayCards/HolidayCardSteps.swift:906 | wizard step 3 | CHANGED | A (both: desk with front + back on iPad / open Duo with "improved"; iPad 2 columns) | Duo without "improved": card turns over | Keep |
| Sign your card | CardTableSignPad | Mailbox/HolidayCards/Table/CardTableSignature.swift:142 | sheet from Write | OLD | C (iPad) | Raw `[.medium, .large]` detents | Fitted card |
| Help with the note (suggested notes) | HolidayCardNoteHelpSheet | Mailbox/HolidayCards/HolidayCardNoteHelp.swift:209 | sheet from Write | OLD | C (iPad) | Raw `[.medium, .large]` detents | Fitted card or panel beside the note |
| Pick a contact (email) | ContactPickerSheet (system) | Mailbox/HolidayCards/HolidayCardSteps.swift:90 | sheet from Who it's for | CHANGED | B (system) | — | Leave |
| Card photo from the library | photosPicker | Mailbox/HolidayCards/Media/HolidayCardMediaRow.swift:115 | system picker from Write | OLD | B (system) | — | Leave |
| Make a photo card (crop, style, caption) | HolidayCardPhotoStudio | Mailbox/HolidayCards/Media/HolidayCardPhotoStudio.swift:19 | full-screen cover from Pick a card | CHANGED | C | ✕ Close sits inside the centered 560 pt column (mid-screen on iPad and open Duo, no `topBarSpansWindow`); card capped at 340 pt; fold through the column | Big crop canvas left, styles + caption right; ✕ top-left |
| Seal it for the day | HolidayCardSealStep | Mailbox/HolidayCards/HolidayCardSealViews.swift:16 | wizard step 4 | OLD | A (iPad only) | Duo: phone page, on purpose | Envelope left, choices right on the Duo |
| Where does it start? (travelling card town) | CardTravelTownSheet | Mailbox/HolidayCards/HolidayCardTravelViews.swift:57 | sheet from flow and Pass it on | OLD | C (iPad) | Raw `[.medium, .large]` detents | Fitted card |
| Look it over | HolidayCardLookStep | Mailbox/HolidayCards/HolidayCardLookStep.swift:21 | wizard step 5 | CHANGED | A (both: desk with "improved"; iPad 2 columns) | Duo without "improved": phone page | Keep |
| Look it over: a list of people | HolidayCardListLookStep | Mailbox/HolidayCards/HolidayCardListViews.swift:89 | wizard step 5 (list) | OLD | A (iPad only) | Duo: phone page | 2 columns on the Duo |
| Sealing by hand at the table | CardTableSendCover → CardTableSendPage | Mailbox/HolidayCards/HolidayCardSealTable.swift:261 | cover from "Seal and send" | CHANGED | A (both, card table) | — | Keep |
| Share the card's link (system share) | SystemShareSheet | Mailbox/HolidayCards/HolidayCardSealTable.swift:289 | sheet (also link actions, Pass it on) | CHANGED | B (system) | — | Leave |
| On its way / Your card is ready | HolidayCardSentView | Mailbox/HolidayCards/HolidayCardSealViews.swift:285 | wizard end | OLD | B | 560 pt column on every screen | Card + link beside next steps |
| Today's card | HolidayCardSentView (today) | Mailbox/HolidayCards/HolidayCardSealViews.swift:285 | push when today's card was already sent | OLD | B | 560 pt column | Same |
| Cards sent to a list | HolidayCardListSentView | Mailbox/HolidayCards/HolidayCardListViews.swift:235 | wizard end (list) | OLD | B | List in 560 pt column | Grid of sent cards |
| Christmas cards closed | HolidayCardsClosedView | Mailbox/HolidayCards/HolidayCardSealViews.swift:422 | state (season closed) | OLD | B | — | Fine |
| Card flow loading / error | HolidayCardFlowView | Mailbox/HolidayCards/HolidayCardFlowView.swift:19 | state | CHANGED | B | — | Fine |
| Take your card back? (flow, list, seal table) | dialogs | Mailbox/HolidayCards/HolidayCardSealViews.swift:391 | dialog (also ListViews :314, SealTable :292) | OLD | B | System dialog | Fine |

#### Mailbox / HolidayCards: the card table (reading, replying, sharing)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| A card on the table (received) | MailCardTablePage → CardTableScreen | Mailbox/HolidayCards/Table/CardTableHost.swift:165 | cover from a card's letter page (tab root's cover slot) | CHANGED | A (both: pages meet at the hinge; iPad landscape front + back side by side) | — | Keep |
| Card table ⋯ menu | CardTableControls.menu | Mailbox/HolidayCards/Table/CardTableControls.swift:117 | custom drop-down | CHANGED | B | Fixed 240 pt menu in the corner | Fine |
| Read the verse / read it in print | CardTableVerseBookmark | Mailbox/HolidayCards/Table/CardTableVerseBookmark.swift:38 | overlay over the table | OLD | B | 560 pt bookmark centered | Beside the card on wide screens |
| The card's own photo, full screen | CardPhotoViewer | Mailbox/HolidayCards/Media/CardPhotoViewer.swift:33 | overlay from the print | OLD | A (both, fills window, zoom) | — | Keep |
| Write one back | CardTableReplySheet | Mailbox/HolidayCards/Table/CardTableReply.swift:53 | cover from card table | CHANGED | B | 460 pt sheet centered on the cloth; on the half-folded Duo the fold runs through the writing | Card on the left page, reply on the right (as Joined and Pass it on do) |
| The joined card (card + reply) | CardTableJoinedPage | Mailbox/HolidayCards/Table/CardTableJoinedPage.swift:16 | cover from table / reply / Sent | CHANGED | A (both) | — | Keep |
| Pass it on (travelling card) | CardTablePassOnPage | Mailbox/HolidayCards/Table/CardTablePassOn.swift:14 | cover from card table | CHANGED | A (Duo only) | iPad: phone layout (260 pt card over a 520 pt sheet) | Card beside the form on iPad |
| Sealing the passed-on card | CardPassOnSealPage | Mailbox/HolidayCards/Table/CardTablePassOn.swift:440 | cover from Pass it on | CHANGED | A (both, card table) | — | Keep |
| Share this card | CardTableShareSheet | Mailbox/HolidayCards/Table/CardTableShareSheet.swift:16 | sheet from card table, Sent, sealing | CHANGED | B | Content-height detent; 520 pt, preview stacked above options | Fitted card, preview beside options |
| Share as a video (Picture / Video) | CardShareVideoSection | Mailbox/HolidayCards/Table/CardTableShareVideo.swift:67 | segment page in share sheet | OLD | B | Same sheet | Same |
| Share to other apps | request.makeView() (system share) | Mailbox/HolidayCards/Table/CardTableShareSheet.swift:114 | sheet from share sheet | CHANGED | B (system) | — | Leave |
| Shred / Block over the table | MailCardTablePage dialogs | Mailbox/HolidayCards/Table/CardTableHost.swift:209 | dialogs | OLD | B | System dialog | Fine |
| Report this card | ReportUserSheet (owned by Profile) | Mailbox/HolidayCards/Table/CardTableHost.swift:237 | sheet from card table | OLD | B | Default sheet | Fitted card |
| Welcome letter on the table | CardTableLetterHost → CardTableScreen | Mailbox/HolidayCards/Table/CardTableLetter.swift:93 | push (.mailWelcome, card table on) → cover | OLD | A (both, card table) | — | Keep |
| A Christmas card on its letter page (card table off) | HolidayCardView | Mailbox/HolidayCards/HolidayCardView.swift:17 | hero of the letter page | CHANGED | A (iPad panel) | Card capped at 420 pt in the main column | Larger card on wide screens |

#### CeremonialMail (write a letter)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Write a letter: who to | CeremonialMailWizardView.decideStep | CeremonialMail/CeremonialMailWizardView.swift:76 | wizard step 1 of 5 (push .ceremonialMail) | OLD | B | 640 pt form; fold through the fields | Results list beside the search |
| Address it | CeremonialMailWizardView.verifyStep | CeremonialMail/CeremonialMailWizardView.swift:243 | wizard step 2 of 5 | OLD | B | 640 pt form | Fine as a form; fitted |
| Write it (stationery, ink, seal, note) | CeremonialMailWizardView.composeStep | CeremonialMail/CeremonialMailWizardView.swift:343 | wizard step 3 of 5 | OLD | B | Pickers stacked over the text box; no preview | Live letter preview beside the editor |
| Seal and send | CeremonialMailWizardView.commitStep | CeremonialMail/CeremonialMailWizardView.swift:519 | wizard step 4 of 5 | OLD | B | Review card only | Letter preview beside the review |
| Letter sealed | CeremonialMailWizardView.successStep | CeremonialMail/CeremonialMailWizardView.swift:611 | wizard step 5 of 5 | OLD | B | — | Fine |

#### CeremonialMailOpen (open a letter)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Letter on the porch (sealed, then breaking the seal) | PorchFrame | CeremonialMailOpen/CeremonialMailOpenView.swift:249 | push (.ceremonialMailOpen; .mailWelcome with card table off) | OLD | B | Envelope fixed at 320×220 pt stays small; background fills | Envelope scaled to the window |
| Reading the letter | ReadingFrame | CeremonialMailOpen/CeremonialMailOpenView.swift:551 | phase 3 | OLD | B | 640 pt paper column | Paper with sender + postmark panel beside; two pages on the Duo |
| Reply hand-off | ReplyHandoffFrame | CeremonialMailOpen/CeremonialMailOpenView.swift:907 | phase 4 | OLD | B | 640 pt column | Letter left, compose right |
| Ceremonial letter loading / error | CeremonialMailOpenView.loadingFrame / errorFrame | CeremonialMailOpen/CeremonialMailOpenView.swift:93 | state | OLD | B | — | Fine |

#### Unsure

- Duo held sideways vs. the app's orientation lock: on any iPhone, the Duo included, the app allows only upright (`CardTableOrientation.supported` in `AppDelegate`, and `UISupportedInterfaceOrientations` = Portrait in project.yml). It allows sideways only while a card table, joined card or card rack is up with "improved" on. The Mail split, the booklet spread and "Lay it open" all depend on "the open Duo held sideways". That needs checking on a Duo: either the open inner screen counts as upright, or those layouts can't show.
- Sheet width on the open Duo is unchecked. It has a regular-width class, and no sheet in this area limits its content's width, so sheets may run ~950 pt wide.
- `MailboxMapView` and `EarnView` have routes but no button in the Mailbox calls `openMap` / `openEarn` (Earn opens from a deep link). They may be unreachable from the UI.
- `StampsPopulatedBody` / `StampsEmptyBody` (the sample postage wallet) are only in previews ("the screen never shows it"), so they aren't listed.
- Not listed because they aren't screens: `WaitingCardLanding` (logic only, opens the card's letter page), `MailPeekSheet`, `CardTableLetterSheet`, `CardTableFrontPage`, `CardPhotoFrontPage` (drawings), `LocalOffersShelf` (a card).
- Screens presented from this area but owned elsewhere: `CounterPaySheet`, `ServiceBookingFlow`, `MomentsProfilePage` (from a local offer), `WalletView` (from Earn wallet), `ReportUserSheet`, `ContactPickerSheet`, `SystemShareSheet`. They aren't graded beyond the rows above.

#### Shared problems

- iPad only: most of Mail's two-column layouts (`WideColumns`, `MailPadPanelPage`, `MailItemDetailShell` side panel, adaptive grids) check `WideLayout.isPad`. The open Duo in one column gets the phone column for Mail Day, Stamps, Records, Unboxing, Translation, Vacation, Mail tasks, Earn, Party live, every mail-piece variant and the Sent card. That is 38 rows graded A for iPad only.
- Pushed screens skip `.readableColumn()`: the two `navigationDestination`s on the Mailbox (offer, Earn wallet) aren't HubTabRoot routes, and `mailPad*` widths are iPad-only, so both run edge to edge on the open Duo.
- Raw detents on 6 sheets: `HomeOfferSettingsSheet`, `MailSenderSheet` over the card table, `CardTravelTownSheet` (2 places), `CardTableSignPad` and `HolidayCardNoteHelpSheet` use `[.medium, .large]`; `StampBooksSheet` (4 places) uses `[.large]`. The letter page's sender sheet, certified sheets and date picker already use `presentationDetentsFittingContentOnIPad`.
- No Mail screen uses `readableColumnBesideFold()`. On the half-folded Duo the fold runs through the forms' fields and bottom buttons: Ceremonial compose, Package gig, New mail task, Route this mail, Hold my mail, Mail Day settings, Write one back, the photo studio.
- The card flow's best layouts on the Duo (Pick a page, the Write and Look desks) only show while the server's "improved" switch is on. Without it the open Duo gets the 560 pt phone page.
- A 560 pt phone column on every screen size for the flow's end screens (On its way, Today's card, list sent), the photo studio, the reply sheet and the share sheet.
- Several big iPad screens stay inside the 840 pt reading column with only 2 cards across (Community feed, Earn offers, Mail tasks grid) instead of widening with `wideColumnsScreen()`.

---

### Coverage: Homes, Hub, Status, ReviewClaims, TokenAccept, SavedPlaces, IdentityCenter, Guidance — 315 Swift files, all read or grepped; 137 screens listed.

Paths are under `frontend/apps/ios/Pantopus/Features/`. "Hub/You stacks" means the screen is a push in HubTabRoot and YouTabRoot, so it sits in `.readableColumn()` (840 pt column on iPad, 672 pt on the Duo). Grades: A = uses the big screen, B = centered phone column / system card, C = broken or stretched.

#### Homes (256 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My homes list | MyHomesListView | Homes/MyHomesListView.swift:13 | push from side menu "My homes" (Hub/You stacks) | OLD | B | ListOfRows phone list in column, empty sides | Home cards grid 2–3 across, or list left + Home overview right |
| Finish or check a member removal | HomeMemberRemovalView | Homes/Members/HomeMemberRemovalView.swift:9 | sheet from My homes ("Check an unfinished removal") and from Members (remove member) | OLD | B | Plain text page in default sheet; Duo phone sheet runs full width (no readableWidth) | Fitted card sheet (`presentationDetentsFittingContentOnIPad`) + readableWidth |
| Home overview (dashboard) | HomeDashboardView | Homes/HomeDashboardView.swift:14 | push from My homes, Place, side menu, links (Hub/You stacks) | OLD | A (iPad only) | iPad: intelligence cards + overview in 2 cols inside the 840 column; Duo 1 col; fixed 4-across quick-action tiles stretch (~200 pt each); + button at column edge; loading/error 400 pt fixed | Duo 2 cols too (PlaceColumns); quick actions 6–8 across or a side rail; tabs as sidebar |
| Home with limited access (waiting state) | HomeDashboardView.limitedEntry | Homes/HomeDashboardView.swift:255 | state of Home overview (no access yet) | OLD | C | System bar hidden; plain "Back" text button sits inside the column (mid-screen on iPad); bare text | Use ContentDetailShell top bar + centered card |
| Brand-new Home first-run overview | BrandNewHomeSection | Homes/HomeDashboardComponents.swift:188 | overview state for a just-added Home | OLD | B | Setup cards one column (no WideColumns branch) | Setup checklist as 2-col grid |
| "Create" menu from the + button | FABSheet (FABCreateCTA) | Shared/ContentDetail/CTAs.swift:58 | sheet from Home overview + (file in Shared) | OLD | C | Raw `.fraction(0.35)`/`.medium` detents: half-empty bottom sheet on iPad | Popover anchored to + on iPad; fitted card elsewhere |
| Invite an owner | InviteOwnerFormView | Homes/InviteOwner/InviteOwnerFormView.swift:13 | sheet from Home overview; sheet (+NavigationStack) from Owners | OLD | B | Default sheet; empty/error states fixed minHeight 520; Duo full-width sheet | Page sheet on iPad; people/share slider left, preview right |
| Your home's record | HomeRecordView | Homes/HomeRecord/HomeRecordView.swift:12 | push from Home overview "Your home's record" | OLD | B | Blocks in one column; 230 pt picture, fixed 4-across photo-year grid stretch | 2 cols: picture/map + facts left, value/timeline right |
| This home's record over an address lookup | HomeRecordView (HomeRecordCover) | Homes/HomeRecord/HomeRecordEntry.swift:127 | full-screen cover from Place launch lookup (signed out) | OLD | B | In readableColumn (good); same one-column page | Same 2-col layout |
| Household tasks | HouseholdTasksListView | Homes/Tasks/HouseholdTasksListView.swift:15 | push from Home overview, My homes | OLD | B | List only, empty sides | List left + task detail right |
| Task details | HouseholdTaskDetailView | Homes/Tasks/HouseholdTaskDetailView.swift:4 | push from Tasks; push from Place Today agenda | OLD | B | System inset Form in column | Detail pane beside the task list |
| Add / edit a task | AddHouseholdTaskFormView | Homes/Tasks/AddHouseholdTaskFormView.swift:16 | push from Tasks, Home overview +, Task details Edit | OLD | B | One-column FormShell | Form 2 cols (what/who left, when/repeat right) |
| Due date calendar | (inline sheet in AddHouseholdTaskFormView) | Homes/Tasks/AddHouseholdTaskFormView.swift:130 | sheet from Add task due-date field | OLD | C | Raw `[.medium,.large]` detents: graphical calendar in half-empty sheet on iPad | Popover anchored to the field |
| Repeat schedule | HomeTaskRecurrenceView | Homes/Tasks/HomeTaskRecurrenceView.swift:3 | sheet from Task details | OLD | B | Form in default sheet; Duo full width | Fitted card sheet |
| Time zone picker | TimezoneSelectorSheet | Scheduling/SharedUI/TimezoneSelectorSheet.swift:16 | sheet over Repeat schedule (file in Scheduling) | OLD | B | Sheet on a sheet | Popover list |
| Private task attachments | HomeTaskMediaView | Homes/Tasks/HomeTaskMediaView.swift:4 | sheet from Task details | OLD | B | File preview (minHeight 280) stacked under list | Page sheet: list left, big preview right |
| Find help for this task (publish as Gig) | HomeTaskGigView | Homes/Tasks/HomeTaskGigView.swift:3 | sheet from Task details (only while Open gigs is on) | OLD | B | Form sheet | Fitted card; helper-view preview beside form |
| Home calendar | HomeCalendarView | Homes/Calendar/HomeCalendarView.swift:15 | push from Home overview | OLD | B | Week strip + agenda in column; fixed 160 pt Retry button | Month grid left + agenda right; week columns |
| New calendar item menu | HomeCalendarCreateMenu | Scheduling/Home/Calendar/HomeCalendarCreateMenu.swift:49 | sheet from Calendar + (file in Scheduling) | OLD | C | Raw `.height(340)` detent | Popover from + / fitted card |
| Who's free, Find a time, bookings | HomeSchedulingRouteHost | Scheduling/Home/Shared/HomeSchedulingKit.swift:328 | full-screen cover from Calendar (file in Scheduling) | OLD | C | Own NavigationStack, no readableColumn: content edge to edge on iPad and Duo | Push into the Home stack, or readableColumn; free-time grid across |
| Add / edit an event | CalendarEventFormRoute → AddEventFormView | Homes/Calendar/CalendarEventFormRoute.swift:16; AddEventFormView.swift:20 | push from Calendar create menu, Event details Edit | OLD | B | One-column FormShell (loading/error bars span window, good) | Form 2 cols; mini calendar beside time fields |
| Event details | EventDetailView | Homes/Calendar/EventDetailView.swift:172 | push from Calendar agenda; Scheduling home stubs | OLD | B | ContentDetailShell one column; 400 pt loading frame | Details left + attendees/place right |
| Bills (Upcoming / Paid / All) | BillsListView | Homes/Bills/BillsListView.swift:11 | push from Home overview | OLD | B | List only | List left + bill detail right; trends panel |
| Bill details | BillDetailView | Homes/Bills/BillDetailView.swift:145 | push from Bills | OLD | B | One column; 400 pt loading/error | Detail pane beside list |
| Add / edit bill, step 1: details | AddBillWizardView.DetailsStep | Homes/Bills/AddBillWizardView.swift:64 | push from Bills, Home overview + | OLD | B | Wizard in column (CTA capped on iPad) | One-page 2-col form on wide screens |
| Add bill, step 2: schedule | AddBillWizardView.ScheduleStep | Homes/Bills/AddBillWizardView.swift:137 | wizard step 2 of 4 | OLD | B | Same | Merge with step 1 on wide |
| Add bill, step 3: review | AddBillWizardView.ReviewStep | Homes/Bills/AddBillWizardView.swift:189 | wizard step 3 of 4 | OLD | B | Same | Review beside form |
| Add bill, step 4: done | AddBillWizardView.SuccessStep | Homes/Bills/AddBillWizardView.swift:247 | wizard step 4 of 4 | OLD | B | Same | Fitted card |
| Polls | PollsListView | Homes/Polls/PollsListView.swift:11 | push from Home overview | OLD | B | List only | List left + poll right |
| Poll details and results | PollDetailView | Homes/Polls/PollDetailView.swift:151 | push from Polls | OLD | B | Result bars stretch the column; 400 pt loading | Results chart beside voters/notes |
| Start a poll | StartPollFormView | Homes/Polls/StartPollFormView.swift:15 | push from Polls, Home overview + | OLD | B | One-column FormShell | Options editor left + live preview right |
| Access codes | AccessCodesView | Homes/AccessCodes/AccessCodesView.swift:14 | push from Home overview | OLD | B | List only | Code cards grid / list + detail |
| Search access codes | AccessCodesSearchView | Homes/AccessCodes/Search/AccessCodesSearchView.swift:14 | push from Access codes | OLD | B | SearchListShell column | Results + detail pane |
| Add / edit an access code | EditAccessCodeFormView | Homes/AccessCodes/EditAccessCodeFormView.swift:32 | push from Access codes | OLD | B | Fixed 3-across category grid stretches; one column | 2-col form; adaptive category grid |
| Pets | PetsListView | Homes/Pets/PetsListView.swift:14 | push from Home overview | OLD | B | List only | Pet cards grid 2–3 across |
| Add / edit pet, step 1: species | AddPetWizardView.SpeciesStep | Homes/Pets/AddPetWizardView.swift:77 | sheet from Pets (add or edit) | OLD | B | Wizard in default sheet; fixed 2-across tiles; Duo full-width sheet | Page sheet; species grid 4 across |
| Add pet, step 2: basics | AddPetWizardView.BasicsStep | Homes/Pets/AddPetWizardView.swift:147 | wizard step 2 of 3 | OLD | B | Same | 2-col fields |
| Add pet, step 3: details | AddPetWizardView.DetailsStep | Homes/Pets/AddPetWizardView.swift:178 | wizard step 3 of 3 | OLD | B | Same | 2-col fields |
| Emergency info | EmergencyInfoView | Homes/Emergency/EmergencyInfoView.swift:17 | push from Home overview | OLD | B | List with red 911 bar across column | Categories as 2-col card grid, 911 bar kept |
| Share emergency summary / printable card | SystemShareSheet (×2) | Homes/Emergency/EmergencyInfoView.swift:76, :79 | sheets from Emergency info Share / Print | OLD | B | System share inside a sheet, not anchored | Popover anchored to the button on iPad |
| Add / edit an emergency item | AddEmergencyInfoFormView | Homes/Emergency/AddEmergencyInfoFormView.swift:22 | push from Emergency info; sheet (+NavigationStack) from item Edit | OLD | B | One-column FormShell; sheet copy has no readableWidth on Duo | 2-col form |
| "Verified by" member picker | MemberPickerSheet | Homes/Emergency/AddEmergencyInfoFormView.swift:378 | sheet from Add emergency item | OLD | C | Raw `[.medium,.large]` detents | Popover / fitted card |
| Emergency item details | EmergencyInfoDetailView | Homes/Emergency/EmergencyInfoDetailView.swift:18 | push from Emergency info | OLD | B | One column; 400 pt loading/error | Detail beside list |
| Documents vault | DocumentsView | Homes/Documents/DocumentsView.swift:12 | push from Home overview | OLD | B | List only | Thumbnail grid or list + preview |
| Search documents | DocumentSearchView | Homes/Documents/DocumentSearchView.swift:13 | push from Documents | OLD | B | SearchListShell column | Results + preview pane |
| Upload a document | UploadDocumentFormView | Homes/Documents/UploadDocumentFormView.swift:25 | push from Documents | OLD | B | One column (file-type tiles adaptive, good) | File preview left + fields right |
| "Link to…" picker | LinkedEntityPickerSheet | Homes/Documents/UploadDocumentFormView.swift:549 | sheet from Upload a document | OLD | B | Default sheet, full height for a short list | Fitted card / popover |
| Document details and preview | DocumentDetailView | Homes/Documents/DocumentDetailView.swift:286 | push from Documents/Search; sheet from Maintenance entry (receipt) | OLD | B | Fixed 260 pt preview above metadata; 400 pt loading | Big preview left + details right |
| Export / share a document | ShareSheet | Homes/Documents/DocumentDetailView.swift:983 | sheet from Document details | OLD | B | System share in a sheet | Popover from Share |
| Packages | PackagesListView | Homes/Packages/PackagesListView.swift:12 | push from Home overview | OLD | B | List only | List left + package right |
| Package details | PackageDetailView | Homes/Packages/PackageDetailView.swift:111 | push from Packages | OLD | B | One column | Detail pane beside list |
| Log a package | LogPackageSheetView | Homes/Packages/LogPackageSheetView.swift:86 | push from Packages, Home overview + (a page, despite the name) | OLD | B | "Log package" button spans column (~808 pt on iPad) | 2-col fields, button capped |
| Maintenance log | MaintenanceListView | Homes/Maintenance/MaintenanceListView.swift:13 | push from Home overview | OLD | B | List only | List left + entry right |
| Maintenance entry details | MaintenanceDetailView | Homes/Maintenance/MaintenanceDetailView.swift:145 | push from Maintenance | OLD | B | One column; 400 pt loading | Detail beside list; receipt inline |
| Log / edit maintenance | LogMaintenanceFormView | Homes/Maintenance/LogMaintenanceFormView.swift:20 | push from Maintenance, entry Edit | OLD | B | One-column FormShell; fixed 2-across photo grid | 2-col form + photos panel |
| Home issues | HomeIssuesListView | Homes/Issues/HomeIssuesListView.swift:17 | push from Home overview, Maintenance | OLD | B | List only | List left + issue right |
| Report an issue | ReportIssueFormView | Homes/Issues/ReportIssueFormView.swift:12 | sheet from Home issues | OLD | B | Default sheet; Duo full width | Fitted card |
| Guest passes | GuestPassesListView | Homes/Guests/GuestPassesListView.swift:13 | push from Home overview | OLD | B | List only | List left + pass right |
| Add a guest pass | AddGuestFormView | Homes/Guests/AddGuestFormView.swift:14 | push from Guest passes | OLD | B | One-column FormShell | 2-col form + pass preview |
| Custom date range | GuestDateRangeSheet | Homes/Guests/AddGuestFormView.swift:146 | sheet from Add guest pass | OLD | C | Raw `[.medium,.large]` detents; full-width "Use these dates" | Popover / fitted card |
| Share a guest pass link | SystemShareSheet | Homes/Guests/AddGuestFormView.swift:115 | sheet after a pass is created | OLD | B | System share in a sheet | Popover |
| Members (Members / Guests / Pending / Requests) | MembersListView | Homes/Members/MembersListView.swift:16 | push from Home overview, side-menu requests, invite link | OLD | B | List only; tabs filter the same list | List left + member detail right |
| Invite / resend / withdraw a member | InviteMemberWizardView | Homes/Members/InviteMemberWizardView.swift:6 | sheet from Members | OLD | B | Plain text page in default sheet; Duo full width | Fitted card |
| Share an invitation link | HomeInvitationSenderActivity | Homes/Members/InviteMemberWizardView.swift:315 | sheet from Invite a member | OLD | B | System share in a sheet | Popover |
| Residency requests (claim review in a sheet) | HomeClaimReviewView (+NavigationStack) | Homes/Members/MembersListView.swift:118 | sheet from Members | OLD | B | Whole review page in a sheet; topBarSpansWindow inert there | Push it, or page sheet |
| Owners | OwnersListView | Homes/Owners/OwnersListView.swift:13 | push from Home overview | OLD | B | "Transfer Ownership" bar spans column (~808 pt) | Owners grid + shares panel; capped button |
| Transfer ownership | TransferOwnershipView | Homes/Owners/Transfer/TransferOwnershipView.swift:20 | push from Owners | OLD | B | One-column form; sticky CTA spans column | Form left + split preview right |
| Confirm transfer with Face ID (tray) | FaceIDConfirmSheet | Homes/Owners/Transfer/Components/FaceIDConfirmSheet.swift:50 | custom bottom tray over Transfer ownership | OLD | B | Tray spans the whole column at the bottom | Centered ~480 pt card |
| Home settings | HomeSettingsView | Homes/Settings/HomeSettingsView.swift:14 | push from Home overview gear | OLD | A (iPad only) | GroupedList 5 groups → 2 cols on iPad ≥ 760 pt; Duo 1 col | Duo 2 cols; or settings list left + page right |
| Home access and security | HomeSecurityView | Homes/Settings/Security/HomeSecurityView.swift:12 | push from Home settings | OLD | B | One group, one column | Detail pane of a settings split |
| Ownership and claim security | HomeOwnershipSecurityView | Homes/Settings/OwnershipSecurity/HomeOwnershipSecurityView.swift:12 | push from Home settings, Home overview | OLD | A (iPad only) | 2 groups side by side on iPad; Duo 1 col | Duo 2 cols |
| Home notifications | HomeNotificationsView | Homes/Settings/Notifications/HomeNotificationsView.swift:11 | push from Home settings | OLD | B | One group of toggles | Settings split detail |
| Home photos (placeholder) | HomePhotosView | Homes/Settings/Photos/HomePhotosView.swift:12 | push from Home settings | OLD | B | Empty state; CTA bar spans column | Adaptive photo grid |
| Trusted people (placeholder) | TrustedNeighborsView | Homes/Settings/TrustedNeighbors/TrustedNeighborsView.swift:13 | push from Home settings | OLD | B | Empty state only | Card grid when filled |
| Leave this Home | LeaveHomeView | Homes/Settings/LeaveHome/LeaveHomeView.swift:3 | push from Home settings | OLD | B | Plain text column | Centered confirm card |
| Cancel ownership claim | CancelClaimView | Homes/Settings/CancelClaim/CancelClaimView.swift:11 | push from Home settings | OLD | B | FormShell (bottom CTA capped on iPad) | Fitted card |
| Property details | PropertyDetailsView | Homes/PropertyDetails/PropertyDetailsView.swift:22 | push from Home overview, Home settings | OLD | A (iPad only) | WideColumns 2 cols, full window on iPad; Duo 1 col; correction bar spans; 400 pt error | Duo 2 cols (PlaceColumns) |
| Edit household facts | HouseholdFactEditorSheet | Homes/PropertyDetails/HouseholdFactsViews.swift:265 | sheet from Property details | OLD | B | Default sheet; Duo full width | Fitted card; 2-col fields |
| Report a problem with a fact | HouseholdReportSheet | Homes/PropertyDetails/HouseholdFactsViews.swift:407 | sheet from Property details | OLD | B | Default sheet | Fitted card |
| Check what we found in a document | DocumentFactsSheet | Homes/PropertyDetails/HouseholdDocumentsViews.swift:89 | sheet after picking a PDF on Property details | OLD | B | Default sheet, facts only | Page sheet: PDF beside found facts |
| Request a property correction | PropertyCorrectionView | Homes/PropertyCorrection/PropertyCorrectionView.swift:11 | push from Property details | OLD | B | FormShell (adaptive grid, good) | 2-col form |
| Claim review: ownership tab | HomeClaimReviewView | Homes/ClaimReview/HomeClaimReviewView.swift:22 | push from Owners, notification link | OLD | B | Own bar spans window (good); claim cards + compare panel one column | Claims list left + compare/evidence right |
| Claim review: residency requests tab | HomeResidencyQueueView | Homes/ResidencyQueue/HomeResidencyQueueView.swift:4 | segment page of Claim review | OLD | B | List only | Queue left + review form right |
| Private claim documents | PrivateClaimEvidenceView | Homes/ClaimReview/PrivateClaimEvidenceView.swift:8 | sheet from Claim review and from Review a claim (admin) | OLD | B | Preview (minHeight 280) under the list | Page sheet: list left, big preview right |
| My claim's documents | ClaimEvidenceDestinationView | Homes/ClaimReview/ClaimEvidenceDestinationView.swift:4 | push from My claims | OLD | B | Same list in column | List + preview |
| Household response to a claim | HomeRelationshipView | Homes/ClaimReview/HomeRelationshipView.swift:3 | sheet from Claim review | OLD | B | Form sheet | Fitted card; claim beside form |
| Review a residency request | HomeResidencyReviewView | Homes/ResidencyReview/HomeResidencyReviewView.swift:3 | sheet from residency tab | OLD | B | Form sheet | Fitted card |
| Your past residency decisions | HomeResidencyHistoryView | Homes/ResidencyHistory/HomeResidencyHistoryView.swift:4 | sheet from Claim review | OLD | B | Plain text page in sheet | Fitted card |
| My ownership claims | MyClaimsListView | Homes/Claims/MyClaimsListView.swift:13 | push from Home overview, limited-access page | OLD | B | List only | List left + claim right |
| Claim ownership, step 1: how to verify | ClaimStartStep (in ClaimOwnershipWizardView) | Homes/ClaimOwnership/Steps/ClaimStartStep.swift:10 | push from Home overview banner, My homes, residency status | OLD | B | Wizard in column (CTA capped on iPad) | Choice cards 2 across; explainer beside |
| Claim ownership / verify residency: upload documents | ClaimUploadStep | Homes/ClaimOwnership/Steps/ClaimUploadStep.swift:163 | wizard step 2 (step 1 in residency mode) | OLD | B | Upload slots stacked | Slots grid + file preview |
| Take a photo of a bill | BillCheckStep | Homes/ClaimOwnership/Steps/BillCheckStep.swift:15 | wizard step (bill check variant) | OLD | B | One column | Example bill image beside instructions |
| Camera for the bill photo | SystemCameraPicker | Homes/ClaimOwnership/Steps/BillCheckStep.swift:54 | full-screen cover from Bill check | OLD | B | System camera; fills screen | Keep (system) |
| Claim sent | ClaimSuccessStep | Homes/ClaimOwnership/Steps/ClaimSuccessStep.swift:12 | last wizard step | OLD | B | Column | Fitted card |
| Bill verified right away | FastCheckVerifiedView (Place) | Homes/ClaimOwnership/ClaimOwnershipWizardView.swift:48 | replaces wizard after an instant bill match (file in Place) | OLD | B | In column | Fitted card |
| Renter check, step 1: start | VerifyStartStep (in VerifyLandlordWizardView) | Homes/VerifyLandlord/Steps/VerifyStartStep.swift:16 | push from Home overview banner (renter) | OLD | B | Wizard in column | Explainer beside |
| Renter check, step 2: lease and landlord details | VerifyDetailsStep | Homes/VerifyLandlord/Steps/VerifyDetailsStep.swift:20 | wizard step 2 of 3 | OLD | B | Long one-column form | Form 2 cols |
| Renter check, step 3: request sent | VerifySentStep | Homes/VerifyLandlord/Steps/VerifySentStep.swift:17 | wizard step 3 of 3 | OLD | B | Column | Fitted card |
| Postcard verification (old screen) | PostcardVerificationView | Homes/VerifyLandlord/Postcard/PostcardVerificationView.swift:21 | not reached: previews only | OLD | B | Has topBarSpansWindow; one column | n/a (likely dead) |
| Verify by mail (request postcard, enter code, one-tap) | HomePostalVerificationView | Homes/Postal/HomePostalVerificationView.swift:5 | push from residency status, Place verify, postcard link | OLD | B | One column; one-tap bottom dock spans column | Postcard/address preview beside code entry |
| Residency status | HomeResidencyProgressView | Homes/Residency/HomeResidencyProgressView.swift:3 | push from My homes | OLD | B | Plain text column | Status timeline beside actions |
| Add a home, step 1: find the address | AddressStep (in AddHomeWizardView) | Homes/AddHome/AddHomeFindStepView.swift:12 | push from My homes, Place, Find home, Verified homes nearby | OLD | B | Search + autocomplete in column | Map beside search results |
| Add a home, step 2: confirm address | AddHomeConfirmStep | Homes/AddHome/AddHomeWizardView.swift:377 | wizard step 2 (full add) | OLD | B | Drawn map strip + fields stacked | Real map beside fields |
| Add a home (short), find and confirm | AddHomeShortFindStep | Homes/AddHome/AddHomeShortSteps.swift:51 | wizard step 2 (short add) | OLD | B | Column | Map beside |
| Add a home, step 3: your role | RoleStep | Homes/AddHome/AddHomeWizardView.swift:415 | wizard step 3 (full add) | OLD | B | Role cards stacked | Role cards 2–3 across |
| Add a home (short), your role | AddHomeShortRoleStep | Homes/AddHome/AddHomeShortSteps.swift:184 | wizard step 3 (short add) | OLD | B | Column | Role cards across |
| Add a home, step 4: review (details, access setup) | ReviewStep | Homes/AddHome/AddHomeWizardView.swift:467 | wizard step 4 | OLD | B | Long one-column form | Form 2 cols |
| Home added | SuccessStep (StatusWaitingBodyView) | Homes/AddHome/AddHomeWizardView.swift:549 | wizard step 5 | OLD | B | Column | Fitted card |
| Address already claimed / confirm this address | AddressClaimedModal | Homes/AddHome/AddHomeWizardView.swift:258 | custom modal overlay in Add a home | OLD | B | Card fills the column (~800 pt on iPad) | Centered ~440 pt card |
| Unfinished Home request | AddHomeCreationRecoveryView | Homes/AddHome/AddHomeCreationRecoveryView.swift:3 | replaces the wizard step while a create is pending | OLD | B | Column | Fitted card |
| Scan a Wi-Fi QR code | WifiQRScannerSheet | Homes/AddHome/WifiQRScannerSheet.swift:20 | full-screen cover from Add a home access setup | CHANGED | C | Camera preview never rotated: sideways in iPad landscape; hint strip edge to edge | Rotate preview (RotationCoordinator); centered viewfinder; capped hint |
| Find or add a home | FindHomeView | Homes/FindHome/FindHomeView.swift:14 | push from My homes, Hub | OLD | B | Search list in column (own bar spans window, good) | Results beside a map |
| Choose a file or photo (system pickers) | fileImporter / photosPicker | Homes/Tasks/HomeTaskMediaView.swift:41 (+ 8 more: ClaimUpload, BillCheck, VerifyLandlord, PropertyDetails, PrivateClaimEvidence, LogMaintenance, UploadDocument, DocumentDetail) | system sheets from those screens | OLD | B | System UI, adapts | Keep |

#### Hub (6 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Today briefing (morning brief) | TodayDetailView | Hub/Today/TodayDetailView.swift:17 | push from briefing push/notification (Hub); Today tab root while a briefing is open | CHANGED | B | Hero, sun, signals, briefs stacked in column (own bar spans window, good) | 2 cols like PlaceColumns: hero + sun left, signals/briefs right |
| Story source page (in-app browser) | PostSourceBrowser | Shared/Media/PostSourceLink.swift:61 | sheet from a source link in Today's "Your day" brief (presented by NEW Hub/Today/TodayDayBrief.swift:213) | OLD | B | Safari in a default sheet | Page sheet on iPad |

#### Status (12 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Waiting for approval (claim in review) | WaitingRoomView (loadedFrame) | Status/WaitingRoom/WaitingRoomView.swift:113 | push from My homes, Add a home, Place, notifications (Hub/You stacks) | OLD | B | Halo + cards in column (own bar spans window, good) | Timeline left + approvals/next steps right |
| Verification Center | HomeVerificationFrame | Status/WaitingRoom/HomeVerificationFrame.swift:16 | phase of Waiting room (no claim, not verified) | OLD | B | Text capped 320 pt; method rows stacked | Method cards 2 across |
| You're the owner (approved) | StatusWaitingView (in WaitingRoomView) | Status/WaitingRoom/WaitingRoomView.swift:64 | phase of Waiting room | OLD | B | Sticky dock spans column | Fitted card, capped CTA |
| Waiting room notice / retry | WaitingRoomNoticeFrame | Status/WaitingRoom/WaitingRoomComponents.swift:79 | phase of Waiting room | OLD | B | Column | Fitted card |
| Status page template (Check your email, Reset link sent, Claim submitted) | StatusWaitingView | Status/StatusWaitingView.swift:19 | embedded by Auth Verify email and Forgot password, Waiting room, Add a home success | OLD | B | Sticky dock CTA spans column (no padBottomActionWidth); text capped 300 pt | Centered card; CTA capped 560 |
| Email link result (verifying, verified, expired, unavailable) | VerifyEmailLandingView | Status/VerifyEmailLandingView.swift:25 | push in the sign-in stack from an email link | OLD | B | Column, keeps beside the fold (good) | Illustration beside text |

#### ReviewClaims (9 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Claims to review (admin queue) | ReviewClaimsView | ReviewClaims/ReviewClaimsView.swift:14 | push from Settings / side menu "Review claims" (admin) | OLD | B | List only | Queue left + claim right |
| Review a claim | ReviewClaimDetailView | ReviewClaims/ReviewClaimDetailView.swift:5 | push from the queue | OLD | B | One column; verdict bar spans column; 96×128 evidence thumbs | Claimant + evidence left, approval/verdict panel right |
| Reject a claim (note) | ReviewClaimNoteCaptureSheet | ReviewClaims/ReviewClaimDetailSheetComponents.swift:320 | sheet from Review a claim | OLD | C | Raw `[.medium,.large]` detents | Fitted card |
| Challenge a claim | ChallengeComposerSheet | ReviewClaims/ReviewClaimDetailSheetComponents.swift:12 | sheet from Review a claim | OLD | C | Raw `[.fraction(0.78),.large]` detents | Fitted / page sheet |

(Private claim documents from Review a claim is listed under Homes.)

#### TokenAccept (8 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Invitation (accept or decline) | TokenAcceptView (offerBody) | TokenAccept/TokenAcceptView.swift:113 | full-screen cover from an invite link (RootTabView) and from Find home | OLD | B | In readableColumn, bar spans window (good); cards stacked | Invite card beside Home/role details |
| Invitation results (loading, accepted, declined, wrong account, expired, error) | TokenAcceptView frames | TokenAccept/TokenAcceptView.swift:314–385 | states of the Invitation cover | OLD | B | Column | Fitted card |
| Home invitation decision | HomeInvitationDecisionView | TokenAccept/HomeInvitationDecisionView.swift:4 | replaces the Invitation body for a Home invite | OLD | B | Plain text page | Summary card + decision side by side |

#### SavedPlaces (8 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Saved places | SavedPlacesView | SavedPlaces/SavedPlacesView.swift:16 | push from Explore, Place (Hub/You stacks) | OLD | B | List + chips in column (own bar spans window, good) | Map beside list |
| Saved place actions | SavedPlacesActionSheet | SavedPlaces/SavedPlacesActionSheet.swift:10 | sheet from a row's menu | OLD | C | Raw `.height(320)` detent | Popover from the row's menu |
| Save a place | SavePlaceSheet | SavedPlaces/SavePlaceSheet.swift:88 | sheet from Explore map and Business profile bookmark | OLD | C | Raw `[.height(420),.large]` detents | Fitted card / popover from bookmark |

#### IdentityCenter (7 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Profiles and privacy (identity center) | IdentityCenterView | IdentityCenter/IdentityCenterView.swift:15 | sheet from side menu; push from Settings and You | OLD | B | Cards in one column; sheet copy has no readable column (Duo) | Identity cards grid 2–3 across |
| Identity switcher | IdentitySwitcherSheet | Shared/Identity/IdentitySwitcherSheet.swift (presented at IdentityCenterView.swift:42) | sheet from ☰ in Profiles and privacy | OLD | C | Raw `[.medium,.large]` detents | Popover from the button |
| See your profile as others see it | ViewAsView | IdentityCenter/ViewAs/ViewAsView.swift:24 | push from Profile / Privacy (Hub/You stacks) | OLD | B | One audience at a time behind a picker | 2–3 audience previews side by side |

#### Guidance (9 files)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| First-visit guidance card | GuidanceCardView (GuidanceOverlayView) | Guidance/GuidanceCardView.swift:36 | own window over the app on first visits; replay from Tips | OLD | B | 480 pt centered card, clear of the fold (good) | Keep |
| Tip bubble pointing at a control | GuidancePointerView | Guidance/GuidancePointerView.swift:16 | own window over the app | OLD | B | 272 pt bubble, follows its control; ignores the Duo fold | Keep; avoid the fold |
| Tips for each screen | GuidanceTipsView | Guidance/GuidanceTipsView.swift:13 | replaces the Help page body (Help → Tips) | OLD | B | One column (Help itself goes 2 cols on iPad, Tips don't) | Tips in a 2-col grid |

#### Unsure

- PostcardVerificationView (Homes/VerifyLandlord/Postcard): no route builds it (only previews); `.postcardVerification` opens HomePostalVerificationView. Probably dead code.
- TodayDayBriefSection and TodayLocalBriefsCard (NEW, Hub/Today): cards drawn inside Place's Today tab, not screens. The brief's question is inline. Only their source-link browser sheet is listed.
- Screens whose files are outside these folders but are opened from them are listed with their real paths, so other areas may list them too: the + Create menu (Shared), the calendar create menu and scheduling cover (Scheduling), TimezoneSelectorSheet (Scheduling), IdentitySwitcherSheet and PostSourceBrowser (Shared), FastCheckVerifiedView (Place).
- HomeTaskGigView shows only while `LaunchFeatures.openGigs` is on.
- About 20 `.confirmationDialog`/`.alert` uses (delete home, member role actions, discard attempt, and others) are not counted. They are system action sheets and become popovers on iPad.
- Home overview "placeholder" quick actions push NotYetAvailableView (Root), which is not in these folders.

#### Shared problems

- Every list in Homes (about 20) uses ListOfRowsView: the phone list in the centered column. Homes has no list + detail layout at all.
- About 15 forms and wizards (FormShell, WizardShell) are one column. Only their bottom actions are capped on iPad (`padBottomActionWidth`).
- 8 sheets in these folders use raw detents (due date, member picker, guest date range, reject note, challenge, saved place actions, save a place, identity switcher), so they are half empty or oddly sized on iPad. The Create menu and the calendar create menu (Shared, Scheduling) do the same.
- No sheet in these folders uses `presentationDetentsFittingContentOnIPad` or `presentationSizingPageOnIPad`. About 20 sheets without detents are fine system cards on iPad but have no readableWidth for the Duo's full-width phone sheet.
- Two-column layouts are iPad-only (`WideColumns`/GroupedList: Home overview, Property details, Home settings, Ownership security). The open Duo keeps one column on every screen in these folders.
- Some bottom bars stretch across the whole column (~808 pt on iPad) because they don't use `padBottomActionWidth`: ContentDetailShell CTA bars, the StatusWaitingView dock, the Owners transfer bar, the Transfer CTA, the Log package button, the Home photos CTA and the postal one-tap dock.
- Several plain ScrollView+Text "operational" pages are bare text across the column: member removal, invite member, residency history, invitation decision, postal verification, residency status, the limited-access Home. They would suit a fitted card.
- 5 system share sheets are presented through `.sheet` instead of a popover anchored to the Share button on iPad.
- Loading and error frames use a fixed 400 pt height (Bill, Poll, Maintenance, Event, Emergency, Document, Property, Home overview).
- Info.plist allows only portrait on iPhone, so the Duo never turns sideways. iPad allows all four orientations, and the Wi-Fi QR camera preview doesn't rotate with it.

---

### Coverage: Features/Moments, Features/Feed, Features/Posts — 314 Swift files (Moments 206, Feed 85, Posts 23), all read or grepped; 82 screens listed.

Grades: A = 18 (9 on both Duo and iPad, 9 on the Duo only), B = 41, C = 23. NEW screens: A 0, B 1, C 1.

How to read the grades. The Moments screens read how the Duo is held from `MomentsDuoScreen.read`. Every iPad reports `.phone` there (no fold and no side strip), so "A (Duo)" means the Duo gets real layouts while the iPad gets the phone layout. The iPad problem is in the Problem column. For sheets, "raw detents" means plain `.presentationDetents([.medium…])`, `.height` or `.fraction`: on an iPad that is a half-empty bottom sheet. "Plain sheet" means no detents: a form sheet on an iPad, and a full-height phone sheet on the Duo.

#### Features/Posts

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Post page (a Pulse post, its reactions, replies and reply box) | PulsePostDetailView (also through PostPageDestination) | Posts/PulsePostDetailView.swift:10 | Push from the Pulse feed (right column beside the October 13 feed on ≥757 pt), Hub, You, Plans, Today, Messages, Tasks, Marketplace; sheet over the composer ("Before you ask") | CHANGED | B | Pushed: the phone column centered in 840 pt, with photos stacked above the replies. Beside the feed it gets about 375–570 pt. In the composer's sheet: its own stack, no reading column | Photos/media on the left, conversation and reply box on the right; open beside the list wherever it opens from a list |
| Post page, conversation layout (Ask, Lost & found and other conversation posts) | PulseConversationDetailContent | Posts/PulseConversationDetailContent.swift:12 | State of the post page (`.conversation`) | OLD | B | One phone column. The "new replies" pill and the reply box are drawn for the column | Post and its facts on the left, threaded replies on the right |
| Post page loading / couldn't load | LoadingLayout, ErrorLayout (private) | Posts/PulsePostDetailView.swift:688, :713 | State of the post page | CHANGED | B | Shimmer and empty state in the phone column | Skeleton shaped like the two-pane layout |
| Who can read (narrow the audience) | PulseAudiencePickerView | Posts/PulseAudiencePickerView.swift:3 | Sheet from post page options | OLD | B | Plain sheet: a short list in a tall sheet (full height on the Duo) | Fitted card sheet / popover from the menu |
| Following this conversation | PulseFollowSettingsView | Posts/PulseFollowSettingsView.swift:3 | Sheet from the Follow button on the post page | OLD | B | Plain sheet holding 2–3 toggles | Popover from Follow, or a fitted card |
| Requests for an offer | PulseOfferRequestsSheet | Posts/PulseOfferRequestsSheet.swift:3 | Sheet from the post page (owner of an offer) | OLD | B | Plain sheet with a list | Requests list on the left, the requester's profile preview on the right (page sheet) |
| Private message about a found item ("It's mine") | PulsePrivateMessageSheet (hosts ChatConversationView) | Posts/PulsePrivateMessageSheet.swift:10 | Sheet from a Lost & found post | OLD | B | A whole chat inside a sheet with its own stack, no reading column | Page sheet with the chat centered, or hand it to the Messages split |

#### Features/Feed

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Pulse feed, October 13 Pulse (List) | FeedView | Feed/FeedView.swift:49 | Tab root (Pulse tab while `pulse_reinvented` is off) | CHANGED | A (both) | Feed in a 382 pt column with the post beside it, on ≥757 pt regular width (`PulseSplitView`). Below that, one column. The right side shows only a waiting note until a post is picked | Keep. When nothing is open, use the right pane (map or the top post) |
| Pulse feed opened from the Hub stack | FeedView (`.pulseFeed` route) | Feed/FeedView.swift:49 | Push in the Hub stack | CHANGED | B | Centered phone column, no post beside it | List on the left, post on the right, as in the Pulse tab |
| Pulse feed, Map view (List \| Map switch) | FeedMapView | Feed/FeedMapView.swift:71 | Segment page of FeedView | OLD | B | In the split the map is squeezed into the 382 pt feed column while the right pane waits empty. Full width, the bottom preview card stretches | List on the left, map filling the right pane; a pin's post opens beside |
| Beacon updates (followed public profiles) | BeaconsFeedView (wraps FeedView) | Feed/Beacons/BeaconsFeedView.swift:23 | Push from Hub / You (Beacons) | OLD | B | FeedView centered in the reading column, no split | List on the left, post on the right |
| Change Pulse area (home, saved places, recent) | FeedLocationSwitcherSheet | Feed/FeedContextBar.swift:341 | Sheet from the area chip | OLD | B | Plain sheet with a short list | Popover from the area chip |
| Pulse Preferences | FeedPreferencesSheet | Feed/FeedPreferencesSheet.swift:171 | Sheet from the feed menu and the Pulse page | OLD | C | Raw `.medium/.large`: half-empty bottom sheet on iPad | Fitted card (`presentationDetentsFittingContentOnIPad`) |
| Pulse page, redesign (Nearby \| Following) | PulsePageView | Feed/Pulse/PulsePageView.swift:17 | Tab root while launch-cut `pulse_redesign` is on (off today) | OLD | B | Centered column. The redesign is left out of the side-by-side split | Feed on the left, post on the right |
| Pulse area picker (Area / Another place) | PulseAreaPickerView | Feed/Pulse/PulseAreaPickerView.swift:3 | Sheet from the Pulse page header | OLD | B | Plain sheet with a short list and search | Popover / fitted card |
| Why am I seeing this? | PulseWhySheet | Feed/Pulse/PulseWhySheet.swift:56 | Sheet from a Pulse page card and from post page options | OLD | C | Raw `.medium/.large` set inside the view: a few lines in a half-empty bottom sheet | Fitted card / popover |
| Reaction picker | PulseReactionPicker | Feed/Pulse/PulseReactionPicker.swift:14 | Popover from the reaction button | OLD | B | A real popover on iPad (fine) | Keep |
| Signal picker (five signals) | PulseSignalPicker | Feed/Pulse/PulsePostSignals.swift:240 | Popover from the signals pill | OLD | B | A real popover on iPad (fine) | Keep |
| New Pulse ("Pulse, reinvented": map with list, rail, top line) | ReinventedPulseView | Feed/Reinvented/ReinventedPulseView.swift:13 | Tab root while `pulse_reinvented` is on | CHANGED | A (both) | ≥700 pt: full-screen map, the list as a movable window, a Filters card, Moment and post windows. Under 700 pt (open Duo upright is 669 pt; narrow iPad windows) it falls back to the phone sheet | Keep. Give the open Duo upright the side window too |
| List tray over the map (peek / half / full) | ReinventedPulseSheet | Feed/Reinvented/ReinventedPulseSheet.swift:16 | Narrow layout of the new Pulse | CHANGED | B | Phone tray across the whole 669 pt open-Duo upright screen and narrow iPad windows | Side window at the left, as on wide screens |
| List window floating over the map | ReinventedPulsePanel | Feed/Reinvented/ReinventedPulsePanel.swift:39 | Wide layout (≥700 pt) of the new Pulse | CHANGED | A (both) | Fixed 380 / 340 pt window; plenty of map stays in view | Keep |
| New Pulse list page (Moment tiles and posts) | ReinventedPulseList | Feed/Reinvented/ReinventedPulseList.swift:15 | Segment page (List) | CHANGED | A (both) | On wide screens it sits in the window beside the map. Tiles stay 2 across in the 380 pt window | Keep. 3 across when the window is made wider |
| New Pulse map page | ReinventedPulseMap | Feed/Reinvented/ReinventedPulseMap.swift:361 | Segment page (Map) | CHANGED | A (both) | Map fills the screen; the rail is on the right | Keep |
| My Atlas, Moments (kept Moments by date, search, cabinet, strands) | ReinventedAtlasView | Feed/Reinvented/ReinventedAtlas.swift:101 | Segment page (Atlas) | OLD | A (both) | In the window beside the map, with kept Moments as pins. Fixed 3-column grid | Keep. More columns if the window widens |
| My Atlas, Posts (published and saved) | ReinventedAtlasPostsView | Feed/Reinvented/ReinventedAtlasPosts.swift:247 | Moments \| Posts pill inside Atlas | OLD | B | Short rows in the window; the map shows nothing for them | Post opens in a window beside the list |
| Filters (What, When, From, Posted to, State) | ReinventedPulseFiltersSheet / ReinventedPulseFiltersCard | Feed/Reinvented/ReinventedPulseFilters.swift:218; ReinventedPulseWindow.swift:259 | Sheet under 700 pt; 360 pt card at the right on wide screens | CHANGED | A (both) | Raw-detent sheet only on narrow windows | Keep |
| What Pulse shows (reach dial: Close circle, Around me, Explore) | ReinventedReachDial | Feed/Reinvented/ReinventedReachDial.swift:21 | Sheet from the scope pill | OLD | C | Raw `.medium/.large` with its own stack: half-empty bottom sheet on iPad, even beside the list window | Popover from the scope pill; circle pages in a page sheet |
| Your circles | ReinventedCirclesView | Feed/Reinvented/ReinventedCirclesView.swift:47 | Push inside the reach dial | OLD | B | Phone list inside the dial's bottom sheet | Page sheet: circles on the left, the chosen circle on the right |
| New circle (pick 2–8 people) | ReinventedNewCircleView | Feed/Reinvented/ReinventedCirclesView.swift:194 | Push inside the reach dial | OLD | B | People picker as a horizontal chip scroller | Connections list on the left, the people picked on the right |
| Circle page (members, keep choice, rename, invite, leave) | ReinventedCircleDetail | Feed/Reinvented/ReinventedCircleDetail.swift:12 | Push inside the reach dial | CHANGED | B | Phone column in the sheet | Form in 2 columns (members / settings) |
| Circle's weekly magazine | ReinventedMagazineView | Feed/Reinvented/ReinventedMagazine.swift:149 | Push inside the reach dial | CHANGED | B | Fixed 2-column grid; 170 / 220 / 320 pt tiles inside a bottom sheet | Magazine spread 3–4 across in a page sheet or full screen |
| N at this spot (co-located pins) | ReinventedSpotSheet | Feed/Reinvented/ReinventedSpotSheet.swift:100 | Sheet from a stacked pin | NEW | C | Raw `.medium/.large`: half-empty bottom sheet, even on wide screens where the list window could show the stack | Popover at the pin, or list the stack in the list window |
| A kept Moment that has ended | ReinventedKeptItem | Feed/Reinvented/ReinventedKeptItem.swift:13 | Sheet `.large` from a row or pin | CHANGED | B | Fixed 420 pt picture stacked over the details | Picture on the left, details on the right (card / window over the map) |
| My Atlas: one kept Moment (Delete for good) | ReinventedAtlasItem | Feed/Reinvented/ReinventedAtlas.swift:272 | Sheet `.large` from Atlas or its pin | OLD | B | Fixed 300 pt picture | Picture beside the details, in the window over the map |
| Moment or Post? (+ chooser, Plan, quotes, Business) | ReinventedCreateChooser | Feed/Reinvented/ReinventedCreateChooser.swift:93 | Sheet from + | NEW | B | Fitted card on iPad (good); height-fitted phone sheet on the Duo | Popover from + on wide screens |
| Moment playing in a window over the map | ReinventedPostWindowHost (+ ReinventedPostWindowColumn) | Feed/Reinvented/ReinventedPostWindow.swift:161 | From a row, pin or strip on ≥700 pt | CHANGED | A (both) | 9:16 picture with a 360 pt replies column beside it; movable; keeps clear of the fold | Keep |
| Post open in a window over the map | ReinventedPostWindowPost | Feed/Reinvented/ReinventedPostWindowPost.swift:25 | From a row or pin on ≥700 pt | CHANGED | A (both) | Media at 9:16 with today's post page beside it (360 pt) | Keep |
| Studio tools on a post's first photo (Stamp, Play, Illuminate) | ReinventedPostLayersEditor | Feed/Reinvented/ReinventedPostLayers.swift:366 | Cover from the Pulse composer's layers bar | OLD | B | Photo fitted, but the header and tools run the whole width, and the tray / Illuminate open as raw-detent bottom sheets over the photo | Photo on the left, tray as a side panel on the right |

#### Features/Moments

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Moments map (rings, strip, + and the area pill) | MomentsMapView | Moments/Map/MomentsMapView.swift:25 | Tab root (Moments tab, while `moments` is on and `pulse_reinvented` is off) | CHANGED | A (Duo) | iPad gets phone chrome: the top row and the bottom strip / cards span the window, and watching opens as a full-screen cover instead of beside the map | iPad: the open-Duo layout (358 pt top row, viewer card beside the map, spot card) |
| Crowded spot: who is here (card beside the map) | MomentsSpotCard | Moments/Map/MomentsSpotCard.swift:16 | Card on the right half when the Duo is held sideways | CHANGED | A (Duo) | Never shown on iPad | Same card beside the map on iPad |
| Guess the spot list | MomentsGuessSpotsList | Moments/Map/MomentsGuessSpots.swift:108 | Sheet from the map chip | OLD | C | Raw `.medium/.large` | Card beside the map / popover from the chip |
| Watching Moments (viewer) | MomentsViewer | Moments/Viewer/MomentsViewer.swift:25 | Cover from the Moments map / strip, the new Pulse under 700 pt, chat quotes, profile rings; card beside the map on the Duo held sideways | CHANGED | A (Duo) | iPad: the phone viewer full screen. The picture is fitted on a backdrop, but the header, bars and reply box run 1,032–1,376 pt; replies and Seen by are sheets | iPad: framed 9:16 Moment with a replies / Seen by column beside it (Duo O2 / U2, like the Pulse window) |
| Pinboard piece playing over the board | MomentsViewer (in a sheet) | Moments/Together/MomentPinboard.swift:291 | Sheet `.large` from a piece on the pinboard (over a viewer) | CHANGED | B | Viewer inside a tall bottom sheet; the Duo pose comes from the opener | Window over the board, as in the new Pulse |
| Seen by (your own Moment) | MomentsSeenBySheet | Moments/Viewer/MomentsSeenBySheet.swift:13 | Sheet from the viewer; column sheet on the closed Duo; list beside on the Duo sideways / table | CHANGED | A (Duo) | iPad: raw `.fraction(0.56)/.large` bottom sheet covering the Moment | List beside the Moment (Duo O6) |
| Public replies on a Moment | MomentRepliesSheet | Moments/Viewer/MomentRepliesSheet.swift:118 | Sheet from the replies chip in the viewer | CHANGED | C | Raw `.medium/.large`; covers the Moment | Replies column beside the Moment |
| Field guide (cards collected, saved steps) | MomentsFieldGuide | Moments/Viewer/MomentsFieldGuide.swift:13 | Sheet from a field card, a step deck, Atlas search | OLD | C | Raw `.medium/.fraction(0.92)` (`.large` from Atlas) | Page sheet with cards 2–3 across |
| Field card "Not right?" correction | MomentFieldCardView (correctionSheet) | Moments/Viewer/MomentFieldCard.swift:14 (sheet :111) | Sheet from a field card | OLD | C | Raw `.medium/.large` for a short form | Fitted card / popover at the card |
| Where is this? (guess the spot map) | MomentGuessSheet | Moments/Viewer/MomentsGuessSpot.swift:161 | Sheet `.large` from the viewer's guess pill | CHANGED | B | Map in a tall sheet that hides the Moment | Moment on the left, guess map on the right |
| Answers to a playable item (poll, question box) | MomentPlayAnswersList | Moments/Viewer/MomentPlayLayer.swift:304 | Sheet from an item's results | CHANGED | C | Raw `.medium/.large` | Results panel beside the Moment |
| Write an answer (question box, board note) | MomentPlayWriteSheet | Moments/Viewer/MomentPlayLayer.swift:440 | Sheet from a play card | CHANGED | C | Raw `.medium`: one field in a half-empty sheet | Fitted card above the keyboard / inline field |
| Person's or business's profile over a Moment | MomentsProfilePage (hosts PublicProfileView, business page, chat) | Moments/Viewer/MomentsViewer+Profile.swift:224 | Sheet `.large` from the viewer name, Seen by, sky piece, crowd, post-page business chat, local offer | CHANGED | B | Profile / chat in a tall sheet with its own stack, no reading column | Side panel beside the Moment; page sheet on iPad |
| Edit your Moment (15-minute edit) | MomentsStudioEdit | Moments/Studio/MomentsStudioEdit.swift:173 | Cover from the viewer's Moment options | CHANGED | B | No Duo or iPad layout: the picture is fitted full screen and the controls run across the top and bottom | Picture on the left, stamps / caption / audience on the right (as the Studio on the Duo) |
| Edit tray (stamps an edit may place) | MomentsStudioEditTray | Moments/Studio/MomentsStudioEdit+Parts.swift:12 | Sheet from the edit | OLD | C | Raw `.medium` over the picture | Side panel |
| Before posting: where you are + 18+ gate | MomentsComposeGate | Moments/Compose/MomentsComposer.swift:279 | First step of the composer cover | CHANGED | B | `readableWidth` card; in book posture the fold runs through it | Card beside the fold (`besideFold`) |
| Are you 18 or older? | MomentsAdultSheet | Moments/Compose/MomentsComposer.swift:219 | Sheet `.height(300)` from the composer, Studio, Your day card | CHANGED | C | `.height(300)` bottom sheet on iPad | Fitted card sheet |
| Camera (Library · Camera · Text) | MomentsCameraScreen | Moments/Compose/MomentsCameraScreen.swift:17 | Composer cover (Moments +, new Pulse +, business owner) | OLD | A (Duo) | iPad: the phone camera full screen, controls bottom center, the preview not in the Moment's 9:16 frame | iPad: Duo O7 (tall frame on the left, controls + recents on the right) |
| Library picker (album grid, Select up to 10) | MomentsLibraryScreen | Moments/Compose/MomentsLibrary.swift:112 | Composer step (Library) | OLD | C | Fixed 3-column grid gives huge thumbnails on the open Duo and iPad; only the closed Duo has a layout | Adaptive grid 5–8 across, the picked photo previewed beside it |
| Albums | MomentsAlbumsSheet | Moments/Compose/MomentsLibraryAlbums.swift:227 | Sheet `.large` from the library title | OLD | B | Plain list in a tall sheet | Popover from the title |
| Text card editor | MomentsTextCardEditor | Moments/Compose/MomentsTextCardEditor.swift:14 | Composer step (Text) | OLD | A (Duo) | iPad: the phone editor; the card colour fills the window, not its 9:16 shape | iPad: Duo O8 (card in its true shape on the left, controls on the right) |
| Text, Draw and Resize on the photo | MomentsMarksEditor | Moments/Compose/MomentsMarksEditor.swift:19 | Composer step after a shot (today's composer and the Studio) | OLD | A (Duo) | iPad: the phone frame at full width | Card centered with the tool rail beside it |
| Post screen (Post sheet over the picture) | MomentsPostStage (+ MomentsPostSheet) | Moments/Compose/MomentsPostSheet.swift:20 | Composer after a shot (today's composer; the Studio on the Duo upright / table) | CHANGED | A (Duo) | iPad: the phone stage, with the picture full screen and a custom bottom sheet the full window width | iPad: picture on the left, form on the right (Duo O9) |
| Pick the place's name | MomentsPlacePicker | Moments/Compose/MomentsPlacePicker.swift:17 | Sheet `.medium` from the place row (Post sheet, Studio drawer) | OLD | C | Raw `.medium` | Popover from the place row / fitted card |
| Full map of the pin | MomentsPostFullMap | Moments/Compose/MomentsPostFullMap.swift:16 | Cover from the small map (Post sheet, Studio drawer) | OLD | B | Map fills (fine); the place card at the bottom spans the window | Place card floating at a corner |
| Studio after a shot (canvas, tool rail, bar) | MomentsStudioStage | Moments/Studio/MomentsStudioStage.swift:21 | Composer step while `pulse_reinvented` is on | CHANGED | A (Duo) | Duo sideways only. iPad: the phone stage, with the picture filling the window, the rail at the far edge and the bar across | iPad: canvas on the left, tools / drawer on the right (as on the Duo) |
| Studio details drawer (who, where, how long) | MomentsStudioDrawer | Moments/Studio/MomentsStudioDrawer.swift:21 | Sheet from the bar's summary pill | CHANGED | C | Raw `.medium/.large` bottom sheet over the canvas | Side panel in the controls column |
| Stamps and Play tray | MomentsStudioTray | Moments/Studio/MomentsStudioTray.swift:14 | Sheet from the rail (and the post layers editor) | OLD | C | Raw `.medium/.large` | Side panel / popover from the rail |
| Illuminate (add dots: note, rating, link) | MomentsStudioIlluminate | Moments/Studio/MomentsStudioIlluminate.swift:12 | Sheet from the rail (and the post layers editor) | OLD | C | Raw `.medium/.large` | Side panel |
| Sound (Voice Spark, place sound) | MomentsStudioSoundSheet | Moments/Studio/MomentsStudioSound.swift:218 | Sheet from the rail | CHANGED | C | Raw `.medium/.large` | Side panel |
| Loop (pick span, Bounce) | MomentsStudioLoopSheet | Moments/Studio/MomentsStudioLoop.swift:106 | Sheet from the rail | OLD | C | Raw `.medium/.large`; phone-width scrubber | Wide scrubber under the canvas / side panel |
| Blur before posting | MomentsStudioBlurSheet | Moments/Studio/MomentsStudioBlurViews.swift:55 | Sheet from the "Blur before posting?" line | OLD | C | Raw `.medium/.large` hides the spots it lists | Spot list beside the picture |
| Trim video | MomentsStudioTrimSheet | Moments/Studio/MomentsStudioTrim.swift:113 | Sheet from the bar | OLD | C | Raw `.medium`; phone-width timeline | Wide timeline under or beside the canvas |
| Front and back camera together | MomentsFrontBackScreen | Moments/Studio/MomentsStudioFrontBack.swift:282 | Cover from the Studio camera | CHANGED | B | Phone layout full screen; no Duo layout | Framed 9:16 preview on the left, controls on the right |
| Sky piece (convergence: tonight's sky, sky strip) | MomentConvergenceView | Moments/Together/MomentConvergence.swift:171 | Sheet `.large` from a Pulse list row or a viewer chip | CHANGED | B | Fixed 2-column grid of 180 pt photos in a tall sheet | Page sheet, grid 3–4 across, wide sky strip |
| Crowd freeze (seen from N phones) | MomentCrowdView | Moments/Together/MomentCrowd.swift:151 | Sheet `.large` from a viewer chip or a sky piece | CHANGED | B | Fixed-height scene in the phone column | Large scene with the slider under it (cover or page sheet) |
| Retake (frames from the same spot) | MomentRetakeView | Moments/Together/MomentRetake.swift:177 | Sheet `.large` from a Pulse list row or a viewer chip | CHANGED | B | Fixed 320 pt frame, one at a time | First frame and the chosen frame side by side, with a wide scrubber |
| Pinboard (prompt and pieces) | MomentPinboardView | Moments/Together/MomentPinboard.swift:247 | Sheet `.large` from a Pulse list row or a viewer chip | CHANGED | B | Fixed 2-column grid | Grid 3–4 across in a page sheet |
| Ended pinboard piece | MomentPinboardKeptPiece | Moments/Together/MomentPinboardKeptPiece.swift:13 | Sheet `.large` from the pinboard | OLD | B | Fixed 420 pt picture | Picture beside the details |
| A relic opened ("Seal it") | MomentRelicOpened | Moments/Together/MomentSeal.swift:233 | Sheet `.large` from "Relics near you" | CHANGED | B | Fixed 420 pt picture | Picture beside the details |
| Mail it (send a Moment as a letter) | MomentMailItForm | Moments/Together/MomentMailIt.swift:125 | Sheet from the viewer's Moment options | OLD | C | Raw `.medium/.large` form | Page sheet: postcard preview beside the form |
| Pass it on | ReinventedPassOnSheet | Moments/Together/PulseTravel.swift:209 | Sheet from a Pulse card or the post window | OLD | C | Raw `.medium` | Fitted card / popover |
| Your year poster | ReinventedPosterView | Moments/Living/ReinventedCabinet.swift:238 | Sheet `.large` from the cabinet in My Atlas | OLD | B | Poster art built at 360 pt with a fixed 4-column grid, in a tall sheet | Poster centered large with Share beside it (page sheet) |
| Follow a place | ReinventedPlaceFinder | Moments/Living/ReinventedPlacesYouFollow.swift:272 | Sheet `.large` from "Places you follow" in Explore | CHANGED | B | Search list in a tall sheet | Popover / fitted card |

#### Unsure

- **System dialogs (not graded):** about 40 `.confirmationDialog` / `.alert` across the three folders. Examples: post / reply options and report reasons, Delete, Mute, Close question, Repost chooser (`PulseRepostChooser`), Moment options, Report, Block, Discard, Report an answer (`MomentPlayAnswerReport`, NEW), "Your Moment didn't post", "Location is off" (`ReinventedNearMeChip`), "Set your Home once" (`ReinventedHomePrompt`), "Post this?" (`MomentsStudioWriteAI`). On iPad, confirmation dialogs become popovers; see Shared problems.
- **Cards over a map or list, not graded as screens:** Moments map empty, location-needed, load-failed and zoom-in cards (`MomentsEmptyCard`, `MomentsLocationCard`, `MomentsLoadFailedCard`, `MomentsZoomInCard`); the new Pulse's empty actions and "without a place" row (`ReinventedEmptyActions`, `ReinventedNoPlaceRow`); the first-look note (`ReinventedFirstLookNote`); the rail's small When / Listen / My place cards; the lens field with place suggestions (`ReinventedLensField`, `ReinventedLensPlaces`).
- **Cards positioned on the viewer's photo (280 pt wide):** the dot card (`MomentDotCard`), the field card (`MomentFieldCardView`) and the pin card (`MomentPinsOverlay`).
- **Inline sections that open sheets listed above:** the Your day card (`YourDayCard`, NEW; opens Apple's photo picker, which is system UI); "Tonight in town" (`ReinventedTownFilmCard`, plays in the viewer); the Atlas sections (search, constellations, echoes, cabinet, strands); "Eyes on near you"; "Relics near you".
- **Shown from these folders but defined elsewhere** (grade them in their own areas):
  - `PulseComposeFlowView`: quote composer and sports-starter covers.
  - `PlacePickerSheet`: "Find another place".
  - `PenNameSetupView` and the pen-name card sheet.
  - `MomentBuySheet` (Orders).
  - Plan composer for "Want to come?" (Plans).
  - `MomentsAreaPicker`: a raw `.medium` sheet in Root/MomentsTabRoot.swift.
  - `SystemShareSheet`.
  - Ask Pantopus.
  - `PublicProfileView` / `ChatConversationView` inside `MomentsProfilePage`.

#### Shared problems

- The Moments big-screen layouts are Duo-only. `MomentsDuoScreen.read` returns `.phone` on every iPad, so the iPad gets the phone layouts of the map chrome, viewer, camera, text card, marks editor, Post screen and Studio stage (9 screens graded "A (Duo)"). Mapping wide iPad windows onto the open-Duo layouts would fix most of them at once.
- About 30 sheet presentations in these folders use raw detents (`.medium`, `.medium/.large`, `.height(300)`, `.fraction(0.56)`, `.fraction(0.92)`). Only `ReinventedCreateChooser` uses `presentationDetentsFittingContentOnIPad`, and none uses `presentationSizingPageOnIPad`.
- All 8 Studio tool sheets (drawer, tray, Illuminate, sound, loop, blur, trim, edit tray) rise from the bottom over the canvas, even on the Duo held sideways, where the Studio already has a right-hand controls column. They should be side panels in that column.
- About 8 viewer follow-ups are sheets that cover the Moment: replies, Seen by on iPad, field guide, play answers, write answer, guess map, profile, Mail it. The new Pulse's Moment window already has a 360 pt column beside the picture, and these could use the same pattern everywhere.
- Fixed picture heights and fixed grids in sheets:
  - Heights: 420 pt (kept item, relic, ended piece), 320 pt (retake), 300 pt (Atlas item), 170–320 pt tiles (magazine).
  - 2-column grids: convergence, pinboard, magazine.
  - 3-column grids: library, Atlas.
  - 4-column grid: poster.
- Confirmation dialogs attached to a whole screen (the October 13 feed's Post options, the post page's options and report, Pulse page menus, the viewer cover's Moment options) become iPad popovers anchored to the whole screen, not to the ⋯ button.
- Sheets with their own NavigationStack never get a reading column: `MomentsProfilePage`, `PulsePrivateMessageSheet`, `ReinventedSpotSheet`, `ReinventedReachDial` and its pages, `ReinventedPlaceFinder`, the post page over the composer. On the open Duo, where sheets stay phone sheets, they span the inner screen.
- The fold: only the Moments and Studio layouts and the new Pulse windows avoid it. Centered columns and cards (post page, composer gate, plain sheets) sit across the fold in book posture.
- The October 13 Pulse split puts its Map view inside the 382 pt feed column and leaves the right pane as an empty note until a post is opened.
- The open Duo held upright (669 pt) is under both thresholds: the new Pulse (700 pt) and the October 13 Pulse split (757 pt). Both Pulses show their phone layouts across the 669 pt screen.

---

### Coverage: Businesses, BusinessProfile, BusinessMap, BusinessReviews, Orders, Quotes, Dispatch, ServiceBooking, Paying, GiftCards, CustomerHub, Rewards, DiscoverBusinesses, ReceivedInvoices, BeaconProfile — 298 Swift files, all read or grepped; 164 screens listed.

How to read: "push" = pushed in a tab's NavigationStack, so it already gets `.readableColumn()` (840 pt column on iPad, 672 on the Duo) from HubTabRoot/YouTabRoot. ContentDetailTopBar, OwnerTopBar, EditBusinessTopBar, FloatingControls, SettingsTopBar, WizardShell and FormShell all carry `topBarSpansWindow()`. A sheet "B" means it shows as a form-sheet card on a regular-width iPad. On the open Duo it is a phone sheet; "uncapped" means nothing limits its width there (see Unsure 1). Paths are relative to `frontend/apps/ios/Pantopus/Features/`.

#### Businesses (owner side, Business Mode)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My businesses list | MyBusinessesView | Businesses/MyBusinessesView.swift:15 | push from side menu (Businesses) | OLD | B | phone stack of business cards in column; FAB at column edge | grid of business cards 2–3 across |
| My businesses empty (create / claim) | MyBusinessesEmptyView | Businesses/MyBusinessesStates.swift:14 | state of My businesses | OLD | B | centered column (keeps beside fold) | create/claim card beside the proof points |
| My businesses loading / error | MyBusinessesSkeleton, MyBusinessesErrorView | Businesses/MyBusinessesStates.swift:150, :183 | state | OLD | B | phone skeleton | skeleton matching the grid |
| Business Mode Orders tab (Orders · Bookings · Quotes · Inbox) | BusinessOrdersTabRoot + BusinessSubTabHub | Businesses/BusinessMode/BusinessTabRoots.swift:15; BusinessTabScreens.swift:89 | tab root (Business Mode) | NEW | C | own header (BusinessTabHeader :30) sits in the column without topBarSpansWindow, so ☰ floats mid-screen on iPad; sub-tab strip only as wide as the column | header across window; sub-tabs as sidebar; queue left + ticket right |
| Business Mode Catalog tab (Items · Hours & booking · Registers) | BusinessCatalogTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:71 | tab root (Business Mode) | NEW | C | same ☰ header mid-screen on iPad | sidebar of sub-tabs; items grid |
| Catalog tab · Hours & booking page | BusinessCatalogTabRoot.hours | Businesses/BusinessMode/BusinessTabRoots.swift:110 | segment page | NEW | B | booking-setup row over a list of locations | locations list left + location editor/map right |
| Catalog tab · Registers page (POS connections) | PosConnectionsPanel | Businesses/Catalog/Import/PosConnectionsPanel.swift:12 (shown at BusinessTabRoots.swift:90) | segment page; also the "Connect your POS" lane in Catalog import | NEW | B | provider cards stacked | provider cards 2–3 across |
| Business Mode Money tab (Money, or Invoices · Payments) | BusinessMoneyTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:140 | tab root (Business Mode) | NEW | C | ☰ header mid-screen on iPad | sidebar + money dashboard in columns |
| Business Mode Customers tab (Customers · Reviews · Loyalty · Insights) | BusinessCustomersTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:168 | tab root (Business Mode) | NEW | C | ☰ header mid-screen on iPad | sidebar + list/detail |
| Customers tab · Reviews page (one link row) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:241 | segment page | NEW | B | one row on an empty page | reviews list left + reply right, inline |
| Customers tab · Loyalty & Offers page (link rows) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:241 | segment page | NEW | B | 1–3 rows on an empty page | tiles with live numbers, 3 across |
| Setup hub (Public page & profile / Activity & legal) | BusinessSetupHubView | Businesses/BusinessMode/BusinessTabRoots.swift:308 | push from Business Mode side menu | NEW | B | a short list of link rows | tiles, or list left + opened screen right |
| Business home dashboard (owner view) | BusinessOwnerView / OwnerEditFrame | Businesses/OwnerDashboard/BusinessOwnerView.swift:28, :514 | push from My businesses; Business Mode Home tab root | CHANGED | B | long single column of cards; command center fixed 2-column grid; dock across column | WideColumns: command center + action queue left, page sections + reviews right |
| Owner preview of the public page | OwnerPreviewFrame | Businesses/OwnerDashboard/BusinessOwnerView.swift:1045 | frame over dashboard (Preview) | CHANGED | A (iPad only) | reuses the business page's WideColumns on iPad; Duo stays one column; PreviewBar lacks topBarSpansWindow | two columns on the Duo too |
| Owner dashboard loading / not found / error | OwnerLoadingLayout, OwnerMessageLayout | Businesses/OwnerDashboard/BusinessOwnerView.swift:1411, :1447 | state | CHANGED | B | phone layouts | match the 2-column dashboard |
| Team activity log | BusinessActivityLogView | Businesses/Activity/BusinessActivityLogView.swift:11 | push from Activity & legal hub | NEW | B | ListOfRows list in column | list + day/person filter sidebar |
| Business file (official record) | BusinessFileView | Businesses/BusinessFile/BusinessFileView.swift:16 | push from dashboard / You | NEW | B | cards stacked | official card left, line cards right |
| Fix a business-file line | BusinessFileFixSheet | Businesses/BusinessFile/BusinessFileView.swift:577 | sheet from Business file | NEW | C | raw `.presentationDetents([.medium, .large])`, so half-empty bottom sheet on iPad | fitted card sheet |
| Answer a business-file line | BusinessFileAnswerSheet | Businesses/BusinessFile/BusinessFileView.swift:649 | sheet from Business file | NEW | C | raw [.medium, .large] | fitted card sheet |
| Catalog (items & stock) | BusinessCatalogView | Businesses/Catalog/BusinessCatalogView.swift:31 | push; owner dashboard frame; Catalog tab Items page; sheet from Edit page | CHANGED | B | item cards one column; Add dock across column | item grid 2–3 across, or list left + item editor right |
| Catalog empty | BusinessCatalogView (empty) | Businesses/Catalog/BusinessCatalogView.swift:156 | state | CHANGED | B | import card over empty state | import tiles beside Add |
| New / edit catalog item | BusinessCatalogItemEditorView | Businesses/Catalog/BusinessCatalogItemEditorView.swift:23 | sheet from Catalog | CHANGED | B | FormShell form, uncapped | form 2 columns (details · price & options), or right pane of catalog |
| Manage categories | BusinessCatalogCategoriesView | Businesses/Catalog/BusinessCatalogCategoriesView.swift:18 | sheet from Catalog | OLD | B | short list in a tall sheet | fitted card sheet |
| Import catalog: choose a way | CatalogImportSheet (choosing) | Businesses/Catalog/Import/CatalogImportSheet.swift:14 | sheet from Catalog | NEW | B | capped 640; adaptive tiles | page sheet: tiles left, chosen lane right |
| Import catalog: reading | CatalogImportReading | Businesses/Catalog/Import/CatalogImportCard.swift:50 | phase of import sheet | NEW | B | centered progress | — |
| Import catalog: review and publish | CatalogImportReview | Businesses/Catalog/Import/CatalogImportReview.swift:12 | phase of import sheet | NEW | B | capped 720, one long column of lines | page sheet: sections left, line editor right |
| Import catalog: edit one line | CatalogImportLineEditor | Businesses/Catalog/Import/CatalogImportReview.swift:323 | sheet over review | NEW | B | sheet over sheet, uncapped | inline pane beside the list |
| Import catalog: you're live | CatalogImportDone | Businesses/Catalog/Import/CatalogImportReview.swift:405 | phase of import sheet | NEW | B | capped 560 | fitted card |
| Import catalog: menu camera | SystemCameraPicker | Businesses/Catalog/Import/CatalogImportSheet.swift:79 | cover from import | NEW | B | system camera | — (system) |
| Import catalog: photo / file pickers | photosPicker, fileImporter | Businesses/Catalog/Import/CatalogImportSheet.swift:67, :89 | system pickers | NEW | B | system | — (system) |
| Claim step: find your business | ClaimFindStep | Businesses/Claim/ClaimFindStep.swift:12 | wizard step 1 of 5 (BusinessClaimWizardView :12; push .createBusiness/.claimBusiness/.claimListing) | NEW | B | WizardShell column; results list | results list left + record/map preview right |
| Claim step: is this you? | ClaimIsThisYouStep | Businesses/Claim/ClaimIsThisYouStep.swift:12 | wizard step 2 | NEW | B | record card in column | record card beside the proof choices |
| Claim step: prove it (code / website) | ClaimProveStep | Businesses/Claim/ClaimProveStep.swift:14 | wizard step 3 | NEW | B | column | method list left + code entry right |
| Claim step: other ways | ClaimOtherWaysStep | Businesses/Claim/ClaimOtherWaysStep.swift:13 | wizard step 4 | NEW | B | way cards stacked | way cards 2 across |
| Claim step: confirm or fix your page | ClaimConfirmStep | Businesses/Claim/ClaimConfirmStep.swift:16 | wizard step 5 | NEW | B | very long one-column form | form 2 columns + live page preview |
| Create business step: what you do (+ search results) | PickCategoryStep, PickCategorySearchStep | Businesses/CreateBusiness/Steps/PickCategoryStep.swift:19; PickCategorySearchStep.swift:15 | wizard step 1 of 4 (CreateBusinessWizardView :18) | OLD | B | fixed 2-column tile grid (≈400 pt tiles on iPad) | tile grid 3–4 across |
| Create business step: legal info | LegalInfoStep | Businesses/CreateBusiness/Steps/LegalInfoStep.swift:11 | wizard step 2 | CHANGED | B | short form column | fitted 2-column form |
| Create business step: profile (logo, details) | ProfileStep | Businesses/CreateBusiness/Steps/ProfileStep.swift:15 | wizard step 3 | OLD | B | column | form left + page preview right |
| Create business step: confirm | ConfirmStep | Businesses/CreateBusiness/Steps/ConfirmStep.swift:11 | wizard step 4 | CHANGED | B | column | summary beside page preview |
| Create business: logo photo picker | PhotosPicker | Businesses/CreateBusiness/Steps/ProfileStep.swift:54 | system picker | OLD | B | system | — (system) |
| Business inbox: Messages | BusinessInboxView (messages) | Businesses/Inbox/BusinessInboxView.swift:17 | push; owner dashboard frame; Orders tab Inbox page | CHANGED | B | room cards in column; a room pushes the chat | rooms left + conversation right (SideBySideSplit) |
| Business inbox: Mentions | BusinessInboxView (mentions) | Businesses/Inbox/BusinessInboxView.swift:17 | segment page | CHANGED | B | mention cards in column | mentions left + post/reply right |
| Reply to a mention | BusinessInboxReplySheet | Businesses/Inbox/BusinessInboxReplySheet.swift:11 | sheet from Mentions | NEW | C | raw [.medium, .large] | fitted card, or reply in the right pane |
| Business insights | BusinessInsightsView | Businesses/Insights/BusinessInsightsView.swift:17 | owner dashboard frame; Customers tab Insights page | NEW | B | cards stacked; KPI grid fixed 2 columns | dashboard grid: KPIs 4 across, charts 2 columns |
| Insights share text | SystemShareSheet | Businesses/Insights/BusinessInsightsView.swift:88 | sheet | NEW | B | share sheet as a sheet | popover from Share |
| Invoices & pay-links | BusinessInvoicesView | Businesses/Invoices/BusinessInvoicesView.swift:19 | push; Money tab Invoices page | CHANGED | B | filter chips + list in column | list left + invoice/payment detail right |
| New invoice: named customer | CreateBusinessInvoiceSheet (.named) | Businesses/Invoices/CreateBusinessInvoiceSheet.swift:23 | sheet from Invoices, Money, Customer history, booking (BookingMoneyCard.swift:181), chat money | CHANGED | B | uncapped form | form left + invoice preview and fee quote right |
| New invoice: pay-link tab | SendPayLinkTab | Businesses/Invoices/SendPayLinkTab.swift:16 | segment of invoice sheet | NEW | B | column | form + link/QR preview side by side |
| New invoice: counter QR tab | CounterQRPanel | Businesses/Invoices/SendPayLinkTab.swift:117 | segment of invoice sheet | NEW | B | QR in column | large QR left, link actions right |
| Invoice / link share | SystemShareSheet | Businesses/Invoices/CreateBusinessInvoiceSheet.swift:86; BusinessInvoicesView.swift:86; Money/BusinessMoneyView.swift:79 | sheet | CHANGED | B | share sheet as a sheet | popover from the button |
| Legal & verification | BusinessLegalView | Businesses/Legal/BusinessLegalView.swift:21 | push from Activity & legal hub | OLD | B | column | status left + evidence list right |
| Legal: evidence file picker | fileImporter | Businesses/Legal/BusinessLegalView.swift:48 | system picker | OLD | B | system | — (system) |
| Locations & hours | BusinessLocationsView | Businesses/Locations/BusinessLocationsView.swift:11 | push; Catalog tab Hours page | CHANGED | B | ListOfRows | list + map left, location editor right |
| Location editor | BusinessLocationEditorView | Businesses/Locations/BusinessLocationEditorView.swift:13 | sheet from Locations | NEW | B | FormShell form, uncapped | address + map left, weekly hours right |
| Holiday hours | HolidayHoursSheet | Businesses/Locations/LocationHoursSections.swift:190 | sheet over location editor | NEW | C | raw [.medium, .large] | fitted card |
| Opening and closing time picker | TimeRangePickerSheet (owned by Scheduling) | presented at Businesses/Locations/LocationHoursSections.swift:57 and PageEditor/Components/HoursEditor.swift:36 | sheet from location editor / Edit page hours | NEW | C | raw `.height(500)` detent: oddly sized bottom sheet on iPad | popover from the day row / fitted card |
| Mail & Offers campaigns | MailCampaignsView | Businesses/MailOffers/MailCampaignsView.swift:13 | owner dashboard frame (and Loyalty row) | NEW | B | send card + campaign cards in column | campaigns left + campaign dashboard right |
| Campaign dashboard | MailCampaignDashboardView | Businesses/MailOffers/MailCampaignDashboardView.swift:14 | frame replacing the campaign list | NEW | B | KPI strip, funnel, budget stacked | KPIs across, funnel + budget in 2 columns |
| Mailer composer: what are you sending (step 1 of 4) | MailComposerFormatStep | Businesses/MailOffers/MailComposerOfferStep.swift:15 | sheet from campaigns (MailCampaignComposerSheet :13) | NEW | B | raw [.large] (tall bottom sheet on iPad), uncapped; own header | page sheet: steps left, live mailer preview right |
| Mailer composer: offer (step 2) | MailComposerOfferStep | Businesses/MailOffers/MailComposerOfferStep.swift:91 | wizard step 2 | NEW | B | same | form + live postcard preview |
| Mailer composer: audience (step 3) | MailComposerAudienceStep | Businesses/MailOffers/MailComposerAudienceStep.swift:14 | wizard step 3 | NEW | B | same | reach map beside the controls |
| Mailer composer: budget (step 4) | MailComposerBudgetStep | Businesses/MailOffers/MailComposerBudgetStep.swift:13 | wizard step 4 | NEW | B | same | budget beside the reach estimate |
| Mailer composer: sent / refused | MailComposerOutcomeView | Businesses/MailOffers/MailCampaignComposerSheet.swift:230 | final page of composer | NEW | B | centered | fitted card |
| Mailer photo picker | photosPicker | Businesses/MailOffers/MailComposerPhotoCard.swift:35 | system picker | NEW | B | system | — (system) |
| Scan coupon: camera and code entry | CouponScanSheet | Businesses/MailOffers/CouponScanSheet.swift:15 | sheet from owner dashboard / Loyalty | NEW | B | fixed 280 pt viewfinder; uncapped | camera left, code + subtotal right |
| Scan coupon: confirm | CouponScanConfirmView | Businesses/MailOffers/CouponScanResultViews.swift:15 | phase of scan sheet | NEW | B | column | fitted card |
| Scan coupon: redeemed / refused | CouponScanResultView | Businesses/MailOffers/CouponScanResultViews.swift:157 | phase of scan sheet | NEW | B | column | fitted card |
| Money hub | BusinessMoneyView | Businesses/Money/BusinessMoneyView.swift:17 | push; Money tab | NEW | B | overview, invoices, payments stacked | overview on top, invoices and payments in 2 columns |
| People you know (customers) | BusinessCustomersView | Businesses/Money/BusinessCustomersView.swift:15 | push; Customers tab | NEW | B | search, chips, list in column | list left + customer history right |
| Customer history | BusinessCustomerHistorySheet | Businesses/Money/BusinessCustomerHistorySheet.swift:17 | sheet from customers | NEW | C | raw [.medium, .large] | right pane of the customer list |
| Payment detail (refund) | BusinessPaymentDetailSheet | Businesses/Money/BusinessPaymentDetailSheet.swift:21 | sheet from Money, Invoices, Customer history | NEW | C | raw [.medium, .large] | right pane / fitted card |
| Monthly statement | BusinessStatementView | Businesses/Money/BusinessStatementView.swift:14 | push from Money | NEW | B | tiles and sections stacked | tiles across; sold + payouts in 2 columns |
| New customers this month | StatementNewCustomersSheet | Businesses/Money/BusinessStatementView.swift:225 | sheet from statement | NEW | C | raw [.medium, .large] | popover / fitted card |
| Statement CSV share | SystemShareSheet | Businesses/Money/BusinessStatementView.swift:60 | sheet | NEW | B | share sheet as a sheet | popover |
| Pickup orders queue | BusinessOrdersView | Businesses/Orders/BusinessOrdersView.swift:14 | push; owner dashboard frame; Orders tab Orders page | NEW | B | tab chips + tickets, capped 720 | status columns (New · Preparing · Ready) side by side |
| Decline / cancel an order | BusinessOrderDeclineSheet | Businesses/Orders/BusinessOrderSheets.swift:12 | sheet from queue | NEW | B | raw [.large]: a tall sheet for a short form | fitted card |
| Refund an order | BusinessOrderRefundSheet | Businesses/Orders/BusinessOrderSheets.swift:115 | sheet from queue | NEW | B | uncapped | fitted card |
| Storefront settings | StorefrontSettingsSheet | Businesses/Orders/StorefrontSettingsSheet.swift:13 | sheet from queue | NEW | B | system Form | page sheet, 2 columns |
| Sold out (stock) | StorefrontStockSheet | Businesses/Orders/StorefrontStockSheet.swift:92 | sheet from queue | NEW | B | list | toggle grid 2–3 across |
| Page blocks editor | BusinessPageBlocksView | Businesses/PageBlocks/BusinessPageBlocksView.swift:17 | push from Custom pages | OLD | B | block list in column; preview is a toggle | block list left + live preview right |
| Page blocks preview mode | BusinessPageBlocksPreview | Businesses/PageBlocks/BusinessPageBlockPreview.swift:15 | toggle replaces body | OLD | B | fixed 3-column gallery | always beside the editor |
| Add a block (type picker) | BusinessPageBlockTypePicker | Businesses/PageBlocks/BusinessPageBlockEditorSheet.swift:18 | sheet | OLD | B | fixed 2-column grid | fitted card, 3–4 across |
| Edit a block | BusinessPageBlockEditorSheet | Businesses/PageBlocks/BusinessPageBlockEditorSheet.swift:93 | sheet | OLD | B | uncapped form | editor + block preview side by side |
| Edit business page | EditBusinessPageView / EditBusinessPageLoadedView | Businesses/PageEditor/EditBusinessPageView.swift:25, :331 | push (.editBusinessPage) | CHANGED | B | long form; gallery fixed 3 columns; sticky save across column | form left + live page preview right |
| Close business | CloseBusinessSheet | Businesses/PageEditor/CloseBusinessSheet.swift:13 | sheet from Edit page | OLD | B | raw [.large] for a short confirm | fitted card |
| Edit page: banner / logo photo picker | photosPicker | Businesses/PageEditor/Components/BannerLogoEditor.swift:87 | system picker | OLD | B | system | — (system) |
| Custom pages | BusinessPagesView | Businesses/Pages/BusinessPagesView.swift:15 | push from Public page hub | OLD | B | list + inline add form | list left + page blocks right |
| Payouts (Stripe) | BusinessPaymentsView | Businesses/Payments/BusinessPaymentsView.swift:17 | push; Money tab; sheet from Plans host (PlanPayHereFields) | OLD | B | one payout card | status + payout history in 2 columns |
| Stripe payout setup (web) | ConnectWebPresenter (Safari view) | Businesses/Payments/BusinessPaymentsViewModel.swift:98 | system Safari view | CHANGED | B | system | — (system) |
| Punch card setup | PunchCardSetupView | Businesses/PunchCard/PunchCardSetupView.swift:12 | push; owner dashboard frame; Loyalty row | NEW | B | capped 640 | settings left + live card preview right |
| Business quotes | BusinessQuotesListView | Businesses/Quotes/BusinessQuotesListView.swift:11 | push; Orders tab Quotes page | NEW | B | ListOfRows | list left + quote/chat right |
| Team | BusinessTeamView | Businesses/Team/BusinessTeamView.swift:25 | push | CHANGED | B | member cards in column; FAB | member grid 2 across, or list + member detail |
| Team loading / error | BusinessTeamLoadingView, BusinessTeamErrorView | Businesses/Team/BusinessTeamView.swift:562, :591 | state | CHANGED | B | phone layouts | — |
| Invite teammate: role (step 1 of 3) | RoleStep | Businesses/Team/InviteTeammateWizardView.swift:66 | sheet wizard from Team (InviteTeammateWizardView :14) | OLD | B | WizardShell in a sheet, uncapped | role tiles 3 across |
| Invite teammate: who | IdentifyStep | Businesses/Team/InviteTeammateWizardView.swift:133 | wizard step 2 | OLD | B | same | fitted form |
| Invite teammate: review | ReviewStep | Businesses/Team/InviteTeammateWizardView.swift:190 | wizard step 3 | OLD | B | same | fitted card |
| Change role | ChangeRoleSheet | Businesses/Team/ChangeRoleSheet.swift:14 | sheet from Team | OLD | B | uncapped | fitted card |
| Manage permissions | ManagePermissionsSheet | Businesses/Team/ManagePermissionsSheet.swift:80 | sheet from Team | CHANGED | B | long toggle list | page sheet, toggles 2 columns |

#### BusinessProfile (public business page)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Business page | BusinessProfileView / BusinessProfileLoadedView | BusinessProfile/BusinessProfileView.swift:23, :408 | push (.businessProfile / .businessProfilePage) from search, map, Pulse, mail, links | CHANGED | A (iPad only) | iPad ≥760 pt: WideColumns (about/hours left, store/services/reviews right), dock as buttons. Duo: phone column; storefront and category rows are phone-size carousels | Duo two columns too; storefront as a grid |
| Business page loading / not found / error | LoadingLayout, NotFoundLayout, ErrorLayout | BusinessProfile/BusinessProfileView.swift:1183, :1218, :1241 | state | CHANGED | B | phone layouts in column | match the 2-column page |
| Endorse this business | EndorseSheet | BusinessProfile/Components/EndorsementViews.swift:71 | sheet from business page | NEW | C | raw [.medium, .large] | fitted card |
| Store item (choices, add to bag) | StorefrontItemSheet | BusinessProfile/Storefront/StorefrontItemSheet.swift:12 | sheet from storefront section / link | NEW | C | raw [.medium, .large] for a simple item (else [.large]) | fitted card: photo left, choices right |

#### BusinessMap

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Business map (map with results) | BusinessMapView | BusinessMap/BusinessMapView.swift:17 | push from side menu Discover businesses / Order, book & shop Map (widens the column) | NEW | A (Duo + iPad) | ≥700 pt: 380 pt list panel at left over a full map, folds away; phone: sheet over map | wider panel or 2-column list on a 13-inch iPad |
| Map results list | BusinessMapListContent | BusinessMap/BusinessMapList.swift:71 | panel (wide) / sheet (phone) page | NEW | A | fixed 380 pt panel | — |
| Business card (a pin opened) | BusinessMapBusinessCard | BusinessMap/BusinessMapBusinessCard.swift:19 | replaces the list in panel/sheet | NEW | A | in panel | — |
| Unclaimed listing card | BusinessMapListingCard | BusinessMap/BusinessMapListingCard.swift:53 | replaces the list in panel/sheet | NEW | A | in panel | — |
| Deck of cards at peek | BusinessMapDeck | BusinessMap/BusinessMapDeck.swift:13 | bottom tray over map (narrow only) | NEW | B | phone/closed Duo only | — (wide uses the panel) |
| Invite the owner (share) | SystemShareSheet | BusinessMap/BusinessMapListingCard.swift:251 | sheet from listing card | NEW | C | raw [.medium, .large] share sheet | popover from the button |
| Invite to Pantopus (share) | SystemShareSheet | BusinessMap/BusinessMapList.swift:98 | sheet from list | NEW | C | raw [.medium, .large] share sheet | popover from the button |

#### BusinessReviews

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Write a review | BusinessReviewSheet | BusinessReviews/BusinessReviewSheet.swift:12 | sheet from business page, order tracker, chat review ask, receipts | NEW | B | capped 640 | fitted card; photos in a grid |
| All reviews | BusinessReviewsSheet | BusinessReviews/BusinessReviewsSheet.swift:94 | sheet from business page | NEW | B | capped 640 list | page sheet: rating summary left, reviews right |
| Review photo picker | ReviewPhotoPicker (photosPicker) | BusinessReviews/BusinessReviewPhotos.swift:28 | system picker in review sheet | NEW | B | system | — (system) |

#### Orders (customer)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My orders | MyOrdersView | Orders/MyOrdersView.swift:88 | segment of Orders, bookings & rewards | NEW | B | capped 640 | orders left + order tracker right |
| Order tracker / pickup pass | OrderTrackerView | Orders/OrderTrackerView.swift:13 | push (.order); inside the bag sheet after placing | NEW | B | capped 640 | steps + pass left, receipt right |
| Your bag (checkout) | StorefrontCheckoutSheet | Orders/StorefrontCheckoutSheet.swift:43 | sheet from business page / storefront link | NEW | B | capped 640, one long column | page sheet: lines left, pickup and pay right |
| Your bag is empty | StorefrontCheckoutSheet (empty) | Orders/StorefrontCheckoutSheet.swift:111 | state | NEW | B | centered | — |
| Pickup time | PickupTimeSheet | Orders/PickupTimes.swift:93 | sheet over bag | NEW | B | raw [.large]; adaptive time grid capped 640 | fitted card |
| Buy from a Business Moment | MomentBuySheet | Orders/MomentBuySheet.swift:22 | sheet from Moments viewer | NEW | B | raw [.large] | fitted card |

#### Quotes (in chat)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Quote details | QuoteDetailSheet | Quotes/QuoteDetailSheet.swift:17 | sheet from a chat quote card (ChatQuoteSheets) | NEW | B | uncapped; action bar at bottom | fitted card; lines beside actions |
| Send a quote | QuoteSendSheet | Quotes/QuoteSendSheet.swift:13 | sheet from chat, Customer history, Request detail | NEW | B | capped 640 | form left + customer's view preview right |
| Bill for the job | QuoteBillSheet | Quotes/QuoteBillSheet.swift:12 | sheet from chat | NEW | B | capped 640 | form + bill preview |
| Book the visit | QuoteVisitSheet | Quotes/QuoteVisitSheet.swift:88 | sheet from chat | NEW | B | capped 640 | calendar left + times right |
| Add the job to Calendar | QuoteCalendarEditor (system event editor) | Quotes/ChatQuoteSheets.swift:241 | sheet from quote card | NEW | B | system | — (system) |

#### Dispatch ("What do you need?")

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| What do you need? (ask) | DispatchNeedSheet (asking) | Dispatch/DispatchNeedSheet.swift:14 | sheet from + menu (RootTabView), Order, book & shop, Place Today (DispatchNeedEntry) | NEW | B | uncapped | page sheet: ask left, suggestions right |
| What do you need? (pick who to ask) | DispatchNeedSheet (drafted) | Dispatch/DispatchNeedSheet.swift:14 | step 2 | NEW | B | business chips in a phone carousel | business cards 2–3 across |
| What do you need? (sent) | DispatchNeedSheet (sent) | Dispatch/DispatchNeedSheet.swift:14 | step 3 | NEW | B | column | fitted card |
| Request detail (quotes, approve, status) | DispatchDetailView | Dispatch/DispatchDetailView.swift:16 | push (.dispatchDetail); push inside the ask sheet | NEW | B | 3+ quotes in a phone carousel of 250 pt cards | quotes side by side in columns; timeline left |
| Approve a quote (terms, deposit) | DispatchApproveSheet | Dispatch/DispatchQuotes.swift:151 | sheet from request | NEW | B | uncapped | terms beside payment |
| How the business gets in | DispatchAccessSheet | Dispatch/DispatchQuotes.swift:312 | sheet from request | NEW | B | uncapped | fitted card |
| Mark it done (photos) | DispatchDoneSheet | Dispatch/DispatchPhotos.swift:141 | sheet from request | NEW | B | uncapped | photo grid + note side by side |
| Dispatch photo picker | PhotosPicker (DispatchPhotoTrayView) | Dispatch/DispatchPhotos.swift:95 | system picker | NEW | B | system | — (system) |
| Sell, lend or give away: photos | GoodsSellSheet (.photos) | Dispatch/Goods/GoodsSellSheet.swift:13 | sheet from the ask sheet | NEW | B | uncapped | photo grid + details side by side |
| Sell, lend or give away: details | GoodsSellSheet (.details) | Dispatch/Goods/GoodsSellSheet.swift:13 | step 2 | NEW | B | uncapped | form 2 columns |
| Sell, lend or give away: done | GoodsSellSheet (.done) | Dispatch/Goods/GoodsSellSheet.swift:13 | step 3 | NEW | B | column | fitted card |
| Ways I can help | WaysICanHelpView | Dispatch/Help/WaysICanHelpView.swift:13 | push from Settings | NEW | B | adaptive chips in column | skills left + pool and rates right |

#### ServiceBooking

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Book a service (pick a time → details → review → confirmed) | ServiceBookingFlow | ServiceBooking/ServiceBookingFlow.swift:99 | cover from business page Book, map card, local offer, booking links (CheckoutWindow) | NEW | C | cover has its own NavigationStack and no readableColumn; the Scheduling invitee screens run edge to edge | calendar left + times/details right, or a readable column |
| Online booking for an item | ServiceBookingSheet | ServiceBooking/ServiceBookingSheet.swift:178 | sheet from catalog item editor | NEW | B | capped 640 | page sheet, 2 columns |
| Booking chat | BookingChatScreen | ServiceBooking/BookingChat.swift:24 | cover from order tracker; push from booking detail | NEW | C | as a cover the chat runs the whole window (no column) | readable column or list + chat split |
| Add to calendar (choose a calendar) | AddToCalendarSheet via BookingCalendarSheets | ServiceBooking/BookingCalendar.swift:69 | sheet from booking confirmed / manage booking | NEW | C | raw `.fraction(0.65)` detent | fitted card / popover |
| Apple Calendar event editor | CalendarEventEditor | ServiceBooking/BookingCalendar.swift:126 | sheet | NEW | B | system | — (system) |
| Calendar file (.ics) share | ICSShareSheet | ServiceBooking/BookingCalendar.swift:83 | sheet | NEW | B | share sheet as a sheet | popover |

#### Paying (links and counter)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Pay a payment link | PayLinkCheckoutView | Paying/PayLinkCheckoutView.swift:12 | cover (CheckoutWindow, overFullScreen) from a pay link | NEW | C | `.readableColumn()` is put outside its NavigationStack (CheckoutLinks.swift:85), where it doesn't reach the page, so the page runs edge to edge | centered receipt card: lines left, tip and Pay right |
| Paid screen (show the staff) | PaidScreenView | Paying/PaidScreenView.swift:13 | final state of pay link and counter pay | NEW | C | takes its host's width: edge to edge in the link cover | green receipt as a centered card |
| PDF receipt | Quick Look | Paying/PaidScreenView.swift:64 | system viewer | NEW | B | system | — (system) |
| Counter link (finding the business) | CounterPayDoor | Paying/CheckoutLinks.swift:141 | cover from a counter link | NEW | C | same outer-column problem | centered card |
| Pay a business at the counter | CounterPaySheet | Paying/CounterPaySheet.swift:13 | sheet from business page Pay / local offer; inside the counter-link cover | NEW | C | from a link: edge to edge; as a sheet: form card, uncapped | amount left, lines and tip right; fitted card |
| Save a receipt from a link | ClaimReceiptView | Paying/ClaimReceiptView.swift:123 | cover from a receipt link | NEW | C | same outer-column problem | centered card |

#### GiftCards

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Buy a gift card | GiftCardBuySheet | GiftCards/GiftCardBuySheet.swift:23 | sheet from business page | NEW | B | capped 640; adaptive amount chips | fitted card |
| Gift card bought / canceled | GiftCardBuySheet (finished) | GiftCards/GiftCardBuySheet.swift:23 | state | NEW | B | column | fitted card |

#### CustomerHub ("Orders, bookings & rewards")

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Orders, bookings & rewards | ActivityHubView | CustomerHub/ActivityHubView.swift:71 | push from side menu (.myOrders, .rewards, old ledger rows) | NEW | B | tab strip (beside fold) + one segment in column | segments as a sidebar; list + detail |
| Active segment | CustomerHubView (active) | CustomerHub/CustomerHubView.swift:13 | segment page | NEW | B | ListOfRows | list left + opened item right |
| Active: nothing going on (welcome) | ActivityHubView.welcome | CustomerHub/ActivityHubView.swift:188 | empty state | NEW | B | capped 560 card | — |
| Receipts segment | CustomerHubView (receipts) | CustomerHub/CustomerHubView.swift:13 | segment page | NEW | B | ListOfRows | list left + receipt right |
| Receipt PDF | Quick Look | CustomerHub/CustomerHubView.swift:40 | system viewer | NEW | B | system | — (system) |

#### Rewards

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Rewards (punch cards, gift cards) | RewardsView | Rewards/RewardsView.swift:12 | segment of Orders, bookings & rewards | NEW | B | cards stacked, capped 640 | card grid 2–3 across |

#### DiscoverBusinesses

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Discover businesses (list) | DiscoverBusinessesView | DiscoverBusinesses/DiscoverBusinessesView.swift:13 | push from side menu (when the map is off) | OLD | B | ListOfRows | map beside list |
| Business filters | BusinessFilterSheet (FilterSheetShell) | DiscoverBusinesses/BusinessFilterSheet.swift:85 | sheet from Discover | OLD | C | FilterSheetShell uses raw [.medium, .large] | fitted card / filter sidebar |
| Order, book & shop | OrderBookShopView | DiscoverBusinesses/OrderBookShopView.swift:142 | push from Today/Pulse 🔍, Today's pill, side menu | NEW | B | chip and shortcut carousels; results one column | results grid 2–3 across + map beside |

#### ReceivedInvoices

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Invoices you received | ReceivedInvoicesView | ReceivedInvoices/ReceivedInvoicesView.swift:11 | push from Wallet Invoices row | OLD | B | ListOfRows | list left + invoice pay screen right |

#### BeaconProfile

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Beacon profile: Broadcasts tab | BeaconProfileView | BeaconProfile/BeaconProfileView.swift:18 | push (.beaconProfile, Hub/You) | OLD | B | ContentDetailShell column; banner + tabs | header left + broadcasts right |
| Beacon profile: About tab | BeaconAboutSection | BeaconProfile/BeaconProfileSections.swift:217 | segment page | OLD | B | column | about beside broadcasts |
| Beacon profile: Tiers tab | BeaconTiersSection | BeaconProfile/BeaconProfileSections.swift:304 | segment page | OLD | B | tiers stacked | tier cards side by side |
| My Beacon empty (create one) | BeaconProfileView.emptyOwnerLayout | BeaconProfile/BeaconProfileView.swift:242 | state | OLD | B | column | — |
| Beacon loading / error | BeaconProfileLoadingLayout, BeaconProfileErrorLayout | BeaconProfile/BeaconProfileView.swift:265, :288 | state | OLD | B | column | — |

#### Also opened from these screens, owned by other areas (not counted above)

MomentsComposer (cover from owner dashboard, BusinessOwnerView.swift:141), MediaViewerView (review photos cover, BusinessReviewPhotos.swift:139), ReportUserSheet and SavePlaceSheet (business page), PhoneVerificationSheet (bag), PrivacyHandshakeWizardView (Beacon follow), PulseComposeView (pushed in the ask sheet), BookingsInboxView (Orders tab Bookings page), MyBookingsView (hub Bookings segment), the Scheduling invitee screens inside ServiceBookingFlow, the Ask Pantopus sheet (`.askPantopus` on Request detail), Stripe PaymentSheet / Apple Pay (bag, pay link, counter, gift card, deposit), and chat conversations pushed from inbox and quotes.

#### Unsure

1. Sheets on the open Duo: the project's notes (SheetFitsContent.swift) say Duo sheets are phone sheets. Whether they span the whole ~950 pt inner screen isn't verified. If they do, every uncapped sheet above (invoice, item editor, location editor, quote details, ask sheet, goods sheet, team sheets, block editor, coupon scan, mail composer and others) stretches its fields and buttons edge to edge on the Duo, and those rows would be C there.
2. Link covers (PayLink, CounterPayDoor/CounterPaySheet, ClaimReceipt): ReadableColumn.swift says padding outside a stack "doesn't reach the screens in it", so I graded them edge to edge. A device check could show the system bar narrowed instead. Either way it's C.
3. System confirmation dialogs and alerts (about 35 in this area: archive item, void invoice, cancel order or request, remove location, report listing, decline quote and others) aren't listed. iOS draws them as popovers or alerts.
4. BusinessMapDeck (narrow-only tray) and the Business Mode Hours and Registers pages are borderline screens. I included them.

#### Shared problems

- Only 2 screen families here use the big screen: the business page (iPad only, WideColumns) and the business map (Duo + iPad, list panel). Everything else is a phone layout in the reading column.
- All 4 Business Mode sub-tab roots draw `BusinessTabHeader` without `topBarSpansWindow()`, so ☰ floats mid-screen on iPad. Business Home is fine because OwnerTopBar spans.
- 12 sheets use raw `[.medium, .large]` and end up half-empty on iPad: BusinessFile fix and answer, inbox reply, customer history, payment detail, statement new customers, holiday hours, endorse, store item, the two map share sheets, FilterSheetShell (business filters). Add TimeRangePickerSheet `.height(500)` and AddToCalendar `.fraction(0.65)`. None use `presentationDetentsFittingContentOnIPad`.
- 5 sheets use raw `[.large]`, so they are tall bottom sheets and never page sheets: decline order, close business, mail composer, pickup time, Moment buy. No sheet in the area uses `presentationSizingPageOnIPad()`, though the mail composer, catalog import and invoice sheet are long editors.
- The link checkout covers (CheckoutLinks.screen) put `.readableColumn()` outside each screen's own NavigationStack, where it has no effect. ServiceBookingFlow and BookingChatScreen covers have no column at all.
- List-then-detail screens never use SideBySideSplit: business inbox, invoices, customers, quotes, orders queue, received invoices, activity hub, My orders, custom pages, locations.
- Dashboards are cards in one column, and none use the available WideColumns: owner Home, Insights, Money, Statement, Campaign dashboard.
- Fixed small grids: category tiles 2, command center 2, KPI grid 2, block type picker 2, gallery and block preview 3. Phone-size carousels: dispatch quotes (250 pt cards), storefront and category rows, filter and intent chips.
- Share sheets open as sheets, not popovers from their button (8 places).
- Editors with an obvious live preview (Edit page, page blocks, punch card, mailer, invoice, quote) show the preview on another screen or a toggle instead of beside the form.
- Wizards (create business, claim, invite teammate) are WizardShell columns that keep beside the fold. They aren't broken but gain nothing from the space; the category grid is fixed at 2 across.

---

### Coverage: Features/Place, Features/Plans, Features/Root, Features/Navigation, Features/Nearby, Features/Neighborhood, Features/Explore, Features/DiscoverHub, App (+ the 12-20 Business Mode tab files Features/Businesses/BusinessMode/BusinessTabRoots.swift and BusinessTabScreens.swift) — 315 Swift files, all read or grepped; 153 screens listed.

Paths are relative to `frontend/apps/ios/Pantopus/Features/` (App files: `App/...` under `frontend/apps/ios/Pantopus/`). "Column" = `.readableColumn()` (840 pt on iPad, 672 pt on the Duo). "Beside mode" = the 757 pt threshold (`SideBySideColumnWidth.nearby.fitsBeside`, regular width) used by Plans, Pulse and Verified homes: iPad windows ≥ 757 pt and the Duo held sideways get two columns; iPad mini portrait (744 pt), the Duo upright (669 pt) and narrow windows stay one column. The 153 counted screens are the rows of the folder tables; the last table lists screens my folders present whose type belongs to another area (not counted, for de-duplication).

#### Root (tab bar, tab roots, splits, Business Mode)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Bottom tab bar (Today · Place · Mail · Pulse · Plans · Profile) | RootTabBar | Root/RootTabBar.swift:55 | Always on | CHANGED | C | iOS 26 glass capsule spans the whole window minus 21 pt (≈1,334 pt on a 13" iPad, ≈220 pt per tab). It becomes a side column only on the Duo strip (iOS 27.1) | Compact centered capsule (≤ ~560 pt), or an iPad sidebar/top tab bar, with a side rail in landscape |
| Business Mode tab bar (Home · Orders · Catalog · Money · Customers, violet) | RootTabBar(business:) + BusinessModeState.barTabs | Root/BusinessMode.swift:26 | Side menu Switch → a business | NEW | C | Same stretched capsule | Same; Business sidebar on iPad |
| Side menu, Personal (action rows, Active now, business chip, More, Settings & help) | NavigationDrawerView | Navigation/NavigationDrawerView.swift:16 (+Personal.swift) | ☰ on every tab root | CHANGED | B | Overlay panel capped at 400 pt over a scrim. It hides content and is never persistent | Persistent sidebar on iPad landscape and the open Duo; overlay only when narrow |
| Side menu: switcher open (Personal / Homes / Businesses) | NavigationDrawerView.switcherList | Navigation/NavigationDrawerView+Switcher.swift:17 | Tap the menu's "Switch ⌄" pill | NEW | B | Same overlay panel | Sidebar header menu or popover |
| Side menu inside a Home (Home rows, Back to Place) | NavigationDrawerView (home context) | Navigation/NavigationDrawerView.swift:292 | Pick a Home in the switcher | CHANGED | B | Same overlay | Persistent sidebar section |
| Side menu in Business Mode (← Back to Personal, setup rows) | NavigationDrawerView (business context) | Navigation/NavigationDrawerView+Personal.swift:181 | ☰ in Business Mode | NEW | B | Same overlay | Persistent business sidebar |
| Create or ask (Post, Moment, Plan, Find help, business switch) | CreateOrAskSheet | Navigation/CreateOrAskSheet.swift:30 | Sheet from + / menu "Post or ask" | NEW | C | Raw `.medium/.large` detents: an iPad form sheet with tiles on top and empty space below. Fixed 2-column grid | Fitted card sheet or popover from +; tiles 4 across |
| Place tab: "Couldn't load your place" | HubTabRoot.placeRootContent (ErrorState) | Root/HubTabRoot.swift:2019 | Place tab root when the first read fails | CHANGED | B | Centered error state | Fine as is (other Place roots are in the Place table) |
| Today tab (host of At home / Around you) | TodayTabRoot | Root/RootTabView.swift:1280 | Tab | CHANGED | A | Both: measures the room for Around you's two pages (content in the Place table) | Keep |
| Pulse tab: feed + open post | PulseTabRoot | Root/PulseTabRoot.swift:43 | Tab | CHANGED | A | Both in beside mode for the October 13 feed; the split is off while the redesign or "reinvented" is on (that list handles its own width) | Keep; give the reinvented list the same post-beside split |
| Pulse tab while the redesign is off | NeighborhoodTabRoot | Root/NeighborhoodTabRoot.swift:34 | Bar's Pulse tab | OLD | A | Both (beside mode) | Keep |
| "Pick a post" (right pane before a post opens) | PulsePostPlaceholder | Root/PulseSplitView.swift:84 | Right column of the Pulse / Around you split | OLD | A | Empty pane; fine | Could show trending posts or the map |
| Messages: list + conversation | InboxTabRoot | Root/InboxTabRoot.swift:15 | Messages button | CHANGED | A | Both (chat-list split) | Keep |
| Moments tab: map, with watching as a card beside it | MomentsTabRoot | Root/MomentsTabRoot.swift:77 | Tab (Moments on, reinvented off) | CHANGED | A | Duo only. On iPad the viewer is a full-screen cover over the map | iPad: viewer card beside the map, as on the Duo |
| Moments area picker (Near you / Your home) | MomentsAreaPicker | Root/MomentsTabRoot.swift:232 | Sheet from the map's area pill | CHANGED | C | `.medium` detent: a 2-row list in a half-empty form sheet | Fitted card or popover from the pill |
| Plans tab (map beside list) | PlansTabRoot | Root/PlansTabRoot.swift:32 | Tab | OLD | A | Both in beside mode. iPad mini portrait gets the phone map + sheet | Keep; lower the threshold so the mini (744 pt) gets columns |
| Mail tab: Mailbox + piece side by side | HubTabRoot(mode: .mailbox) | Root/HubTabRoot.swift:1082 | Tab (Mailbox on) | CHANGED | A | Both (iPad ≥ 800 pt, Duo halves) | Keep |
| Profile tab (own profile) | YouTabRoot(isTab:) | Root/YouTabRoot.swift:460 | Profile tab | CHANGED | B | PublicProfileView in the column | Profile card column + posts grid beside it |
| Own profile as a cover | YouTabRoot in fullScreenCover | Root/RootTabView.swift:526 | Cover from links (monthly receipt etc.) | CHANGED | B | Same phone column in a cover | Open the Profile tab instead |
| Business Mode · Home (owner dashboard + command center) | HubTabRoot.businessRoot → BusinessOwnerView | Root/HubTabRoot.swift:1363 | Business Mode Home tab | CHANGED | B | One column in 840 pt (OwnerHeader spans the window) | Dashboard tiles in 2–3 columns (WideColumns) |
| Business Mode · Orders (sub-tab hub) | BusinessOrdersTabRoot + BusinessSubTabHub | Businesses/BusinessMode/BusinessTabRoots.swift:15 | Orders tab | NEW | C | BusinessTabHeader (☰ + title) has no `topBarSpansWindow`, so ☰ sits mid-screen on iPad | ☰ in the corner; sub-tabs as a sidebar; list left + detail right |
| Orders · Orders | BusinessOrdersView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:22 | Sub-tab | NEW | B | Phone list in the column | Orders list left + order right |
| Orders · Bookings | BookingsInboxView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:30 | Sub-tab | NEW | B | Phone list | List + booking detail; calendar view |
| Orders · Quotes | BusinessQuotesListView | Businesses/BusinessMode/BusinessTabRoots.swift:39 | Sub-tab | NEW | B | Phone list | List + request detail |
| Orders · Inbox | BusinessInboxView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:45 | Sub-tab | NEW | B | Phone list; chats push | Chat-list split, as Messages |
| Business Mode · Catalog / Menu & Hours (hub) | BusinessCatalogTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:71 | Catalog tab | NEW | C | Same header: ☰ mid-screen on iPad | As Orders |
| Catalog · Items & stock | BusinessCatalogView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:81 | Sub-tab | NEW | B | Phone list | Item grid 3–4 across + editor beside |
| Catalog · Hours & booking | BusinessLocationsView + Booking setup row | Businesses/BusinessMode/BusinessTabRoots.swift:110 | Sub-tab | NEW | B | One column | Locations list + hours editor beside |
| Catalog · Registers | PosConnectionsPanel | Businesses/BusinessMode/BusinessTabRoots.swift:93 | Sub-tab | NEW | B | One panel in the column | Fitted; cards 2 across |
| Business Mode · Money (hub) | BusinessMoneyTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:140 | Money tab | NEW | C | Same header problem | As Orders |
| Money · Money hub | BusinessMoneyView | Businesses/BusinessMode/BusinessTabRoots.swift:147 | Sub-tab | NEW | B | One column | Figures 2 columns; chart beside the list |
| Money · Invoices | BusinessInvoicesView | Businesses/BusinessMode/BusinessTabRoots.swift:155 | Sub-tab (Money hub off) | NEW | B | Phone list | List + invoice detail |
| Money · Payments | BusinessPaymentsView | Businesses/BusinessMode/BusinessTabRoots.swift:159 | Sub-tab (Money hub off) | NEW | B | Phone list | List + payout detail |
| Business Mode · Customers (hub) | BusinessCustomersTabRoot | Businesses/BusinessMode/BusinessTabRoots.swift:168 | Customers tab | NEW | C | Same header problem | As Orders |
| Customers · Customers | BusinessCustomersView | Businesses/BusinessMode/BusinessTabRoots.swift:175 | Sub-tab | NEW | B | Phone list | List + customer detail |
| Customers · Reviews (one link row) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:180 | Sub-tab | NEW | B | One row in an 840 pt page, mostly empty | Show the reviews inline: list + reply pane |
| Customers · Loyalty & Offers (link rows) | BusinessCustomersTabRoot.links | Businesses/BusinessMode/BusinessTabRoots.swift:190 | Sub-tab | NEW | B | A few rows, mostly empty | Cards 2–3 across, or inline panels |
| Customers · Insights | BusinessInsightsView (embedded) | Businesses/BusinessMode/BusinessTabRoots.swift:193 | Sub-tab | NEW | B | One column of charts | Charts in a 2-column grid |
| Business Mode: "Nothing here for your role" / loading | BusinessSubTabHub (EmptyState, Shimmer) | Businesses/BusinessMode/BusinessTabScreens.swift:142 | State of any hub | NEW | B | Centered empty state | Fine |
| Business setup hub ("Public page & profile", "Activity & legal") | BusinessSetupHubView | Businesses/BusinessMode/BusinessTabRoots.swift:308 | Push from Business side-menu setup rows | NEW | B | A few link rows (system bar) | Sidebar section, or rows + the opened screen beside |
| Business page opened from a link | BusinessProfileDestination → BusinessProfileView | Root/HubTabRoot.swift:4886 | Push (Place / Messages / Moments stacks) | CHANGED | A | iPad only (BusinessProfileView uses WideColumns). Duo keeps one column | Two columns on the Duo sideways too |
| Tasks surface (launch cut, off) | TasksTabRoot | Root/TasksTabRoot.swift:46 | Sheet from Pulse / Verified homes when a gig link opens | OLD | B | A whole browsing tab in an iPad form sheet, with no column | Push full screen; gig grid 2–3 across + map |
| Marketplace surface (launch cut, off) | MarketplaceTabRoot | Root/MarketplaceTabRoot.swift:27 | Sheet when a listing link opens | OLD | B | Same: a grid in a form sheet | Full screen; grid 3–4 across |
| "Isn't in the app yet" placeholder | NotYetAvailableView | Root/NotYetAvailableView.swift:21 | Push for launch-cut routes (Place, Profile, Settings stacks) | OLD | B | Centered empty state | Fine |

#### App

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Launch splash (logo + spinner); also while a newcomer's tab order loads (≤ 2 s) | SplashView (RootTabsWhenOrdered) | App/PantopusApp.swift:378 | App launch | OLD | B | Centered; nothing to gain | Keep |

App notes (infrastructure, not screens): `RootView` (App/PantopusApp.swift:162) routes signed out → `PlaceLaunchHost().readableColumn()` (Place table), resumable → `ContinueAsView().readableColumn()`, signed in → `RootTabView`. `PantopusSceneDelegate` sets an iPad minimum window of 375×667 and the iPadOS 26 `.minimal` window-control style. `WindowControlsClearance` adds top room only when a tiled iPad window puts the close/minimize buttons on the app's top-left control. Orientation (`AppDelegate` → `CardTableOrientation.supported`) is `.all` on iPad but `.portrait` on any iPhone idiom (the Duo included) unless the card table is up; see Unsure.

#### Place (Your Place, Today, front door, verify, neighbor messages)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Your Place (home dashboard) | PlaceDashboardView | Place/PlaceDashboardView.swift:19 | Place tab root (a Home); push from links | OLD | A | Both (PlaceColumns: two columns from 710 pt) | Keep; 3 columns on a 13" landscape |
| Your Place: loading / no access / error | PlaceDashboardSkeleton, PlaceDeniedState | Place/PlaceDashboardView.swift:1088, :1143 | States | OLD | B | The skeleton is one column, so the page jumps to two | Skeleton in two columns (as Today's) |
| Choose a home (home switcher) | PlaceSwitcherSheet | Place/PlaceSwitcherView.swift:172 | Sheet from the Your Place header | OLD | B | Fitted card on iPad (good) | Popover from the header |
| What changed at your place | PlaceChangesSheet | Place/Components/PlaceChanges.swift:53 | Sheet from Your Place | OLD | C | Raw `.medium/.large`: half-empty form sheet | Fitted card or popover |
| Verify your address (method picker; classic and fast variants) | PlaceVerifySheet (+fastSheet) | Place/Verify/PlaceVerifyFlow.swift:102 (+PlaceVerifyFastSheet.swift:15) | Sheet from Your Place, Place pages, Mail tab | OLD | B | `.large` form sheet that draws its own grabber, which stays on the iPad card | Fitted card; benefits left, methods right |
| Verification status (pending / verified / couldn't verify) | PlaceVerifyStatusView | Place/Verify/PlaceVerifyStatusView.swift:13 | Push after picking a method | OLD | B | Phone column | Status + next steps side by side |
| Phone check | PhoneCheckView | Place/Verify/FastCheck/PhoneCheckView.swift:12 | Push from the verify sheet | OLD | B | Phone column with a bottom dock (inside the column) | Explanation left, form right |
| Location check | LocationCheckView | Place/Verify/FastCheck/LocationCheckView.swift:12 | Push from the verify sheet | OLD | B | Phone column | Picture left, steps right |
| Fast check: verified | FastCheckVerifiedView | Place/Verify/PlaceVerifyResultViews.swift:28 | State of phone/location check (also the Claim wizard) | OLD | B | Centered success | Fine |
| Phone check: no match | PhoneCheckNoMatchView | Place/Verify/PlaceVerifyResultViews.swift:132 | State | OLD | B | Phone column | Other ways listed beside |
| Place page: Today | PlaceDetailView + PlaceTodayDetailContent | Place/Detail/PlaceDetailView.swift:14; PlaceTodayDetailContent.swift:51 | Push from the Today card on Your Place | CHANGED | A | Both (PlaceColumns) | Keep |
| Place page: Your home | PlaceHomeDetailContent | Place/Detail/PlaceHomeDetailContent.swift:18 | Push from Your Place | OLD | B | One column of cards | Facts / estimate / equity in 2 columns |
| Place page: Risk & readiness | PlaceRiskDetailContent | Place/Detail/PlaceRiskDetailContent.swift:14 | Push | OLD | B | One column | Risk cards grid 2 across; checklist beside |
| Place page: Your block | PlaceBlockDetailContent | Place/Detail/PlaceBlockDetailContent.swift:16 | Push | OLD | B | One column (founders, invite form) | Ranks left, invite right |
| Place page: Money signals | PlaceMoneyDetailContent | Place/Detail/PlaceMoneyDetailContent.swift:14 | Push | OLD | B | One column | Benchmarks 2 columns |
| Place page: Civic | PlaceCivicDetailContent | Place/Detail/PlaceCivicDetailContent.swift:12 | Push | OLD | B | One column | Reps / districts / election in 2 columns |
| Place page: Identity (residency pass, letters, fridge card, mailbox check) | PlaceIdentityDetailContent | Place/Detail/PlaceIdentityDetailContent.swift:198 | Push | OLD | B | One column | Cards 2 across |
| Place page: loading / not for you / nothing for a saved address / no access | PlaceDetailSkeleton, EmptyState, PlaceDeniedState | Place/Detail/PlaceDetailView.swift:176 | States | OLD | B | Centered | Fine |
| Today's Pulse (ranked signals) | PlacePulseView | Place/Detail/PlacePulseView.swift:59 | Push from the dashboard hero | OLD | B | One column of tiers | Tiers as columns or a grid |
| Privacy mirror (your home as others see it) | PlacePrivacyMirrorView | Place/PlacePrivacyMirrorView.swift:69 | Push from Your Place | OLD | B | One column | "You see" beside "Others see" |
| Saved address (Place tab with no Home yet) | SavedPlaceRootView | Place/Launch/SavedPlaceRootView.swift:68 | Place tab root | OLD | B | One column, while Your Place has two | PlaceColumns two columns |
| Address-first front door (signed out) / first run in the Place tab / "Look up an address" | PlaceLaunchHost, PlaceLaunchView (hero) | Place/Launch/PlaceLaunchView.swift:19, :87 | Signed-out root; Place tab first run; push (savePlace) | OLD | B | Phone column; kept beside the fold | Hero art and example card beside the address form |
| Address preview (facts before saving, save wall) | PlacePreviewBody / PlacePreviewContent | Place/Launch/PlacePreviewBody.swift:17, :136 | Front door step 2 | OLD | B | One column of cards; bottom wall in the column | Cards in 2 columns; save wall as a side panel |
| "Home features are coming to your region" | PlaceComingRegionBody | Place/Launch/PlacePreviewBody.swift:419 | Front door step (out-of-region address) | OLD | B | Centered | Fine |
| Ask Pantopus reading of the address | PlaceReadingSheet | Place/Launch/PlaceReadingSheet.swift:63 | Sheet from the preview | OLD | B | `.large` form sheet | Fitted / page sheet |
| Save this address (arrival after sign-in) | PendingPlaceView | Place/Launch/PendingPlaceView.swift:4 | Push (placeArrival) in the Place / Profile stacks | OLD | B | One column | Actions left, preview right |
| Message a verified neighbor (templates) + Sent | NeighborMessageComposeView (+SentConfirmation) | Place/Messaging/NeighborMessageComposeView.swift:16 | Push from Your Place | OLD | B | One column with a bottom send bar | Templates left, delivery preview right |
| Neighbor messages inbox | NeighborMessageInboxView | Place/Messaging/NeighborMessageInboxView.swift:12 | Push from Your Place | OLD | B | Phone list | List + message side by side |
| A neighbor's message (+ reply sent) | NeighborMessageReceivedView (+ReplySent) | Place/Messaging/NeighborMessageReceivedView.swift:14 | Push from the inbox | OLD | B | One column | Shown beside the inbox |
| Today · At home (sky, hours, agenda, air; incl. skeleton) | AddressTodayTabView / AddressTodayLoaded | Place/Detail/AddressTodayTabView.swift:22, :563 | Today tab root | CHANGED | A | Both (PlaceColumns, kept off the hinge) | Keep |
| Today · no address yet (start where you are) | AddressTodayTabView (TodayAreaStartCard) | Place/Detail/AddressTodayTabView.swift:287 | Today with no place | CHANGED | B | Cards in one column | Two columns like At home |
| Today · couldn't load | AddressTodayTabView.couldNotLoad | Place/Detail/AddressTodayTabView.swift:413 | State | CHANGED | B | Card in a column | Fine |
| Today · Around you magazine (front page, topic lists) | AroundYouMagazineView | Place/Detail/Magazine/AroundYouMagazineView.swift:23 | Today's At home / Around you switch | NEW | A | Both (list 410 pt + reader beside from 720 pt; halves at the hinge) | Keep |
| Around you · post list (servers before the magazine) | TodayAroundYouPage | Place/Detail/TodayAroundYou.swift:33 | Same switch | OLD | A | Both (list + post beside) | Keep |
| Story beside the magazine + "pick a story" | StoryReaderColumn / StoryReaderPlaceholder | Place/Detail/Magazine/StoryReaderView.swift:409, :58 | Right page on wide screens | NEW | A | Both | Keep |
| Story reader (pushed) | StoryReaderScreen / StoryReaderView | Place/Detail/Magazine/StoryReaderView.swift:18, :75 | Push from a magazine card where one page fits | NEW | B | 680 pt measure, centered | Fine; on narrow iPad windows only |
| Story opened from a link (no magazine) | LinkedStoryReader | Place/Detail/Magazine/TodayStoryLinks.swift:129 | Push over Today from a link | NEW | B | Single reader page | Open in the magazine split |
| Post beside the Around you list (+ placeholder) | TodayAroundYouPostColumn | Place/Detail/TodayAroundYouColumns.swift:190 | Right page on wide screens | CHANGED | A | Both | Keep |
| Choose Around you topics | MagazineTopicsSheet | Place/Detail/Magazine/MagazineTopicsSheet.swift:14 | Sheet from the magazine | NEW | C | Raw `.medium/.large`: half-empty form sheet | Fitted card or popover from the chips |
| Story place map | StoryMapSheet | Place/Detail/Magazine/StoryHeroView.swift:397 | Sheet from a story's map hero | NEW | B | Full map squeezed into a form sheet | Page sheet or full-screen cover |
| Reader text settings (Aa) | StoryReaderAaPanel | Place/Detail/Magazine/StoryReaderSettings.swift:34 | Popover (sheet on a phone) | NEW | B | Popover on iPad (fine) | Keep |
| Story source web page | MagazineSafari | Place/Detail/Magazine/StorySourcesSection.swift:233 | Sheet from sources / links | NEW | B | Safari in a form sheet | Page sheet, or open in the reader pane |
| Around you story web page (older servers) | StoryBrowser | Place/Detail/TodayAroundYou.swift:399 | Sheet from a headline | OLD | B | Safari in a form sheet | Page sheet / reader pane |
| Add an event to Calendar (system editor) | MagazineEventEditor | Place/Detail/Magazine/MagazineCalendar.swift:134 | Sheet when calendar access is off | NEW | B | System form sheet | Keep |
| A household task opened from Today (+ editor) | TodayTaskPage | Place/Detail/AddressTodayTabView.swift:764 | Push from a Needs you row | CHANGED | B | Phone column | Task beside Today's list |
| Pickup reminder primer | PickupReminderPrimer | Place/Detail/PlaceTodayDetailContent.swift:2125 | Sheet from the pickup calendar card / reminder help | CHANGED | C | `.height(content)` detent is ignored on iPad: form sheet with empty space below | `presentationDetentsFittingContentOnIPad` card |
| Radon test question (yes / remind me) | RadonTodaySheet | Place/Detail/PlaceTodayDetailContent.swift:2710 | Sheet from the radon card | CHANGED | C | Raw `.medium/.large` | Fitted card |
| Radon lab-report camera | SystemCameraPicker in a sheet (RadonReportControl) | Place/Detail/PlaceTodayDetailContent.swift:2837 | Sheet from the radon sheet | CHANGED | C | Camera inside a form sheet on iPad | Full-screen camera, or a document picker |
| Trash-flyer camera | SystemCameraPicker (AddressCalendarCard) | Place/Detail/PlaceTodayDetailContent.swift:1962 | Full-screen cover | CHANGED | B | System camera, full screen | Keep |
| Date picker popover | PlaceDateRow | Place/Detail/PlaceTodayDetailContent.swift:2891 | Popover | CHANGED | B | 320 pt popover (fine) | Keep |
| Share today's sky (preview + ways to share) | SkySharePreview | Place/Detail/SkySharePreview.swift:80 | Sheet from Share under the sun card | OLD | B | `.large` form sheet | Preview left, buttons right |
| Share sheet for the sky video / photo | SystemShareSheet in a sheet | Place/Detail/SkySharePreview.swift:144 | Sheet | OLD | B | Activity sheet as a form sheet | Popover anchored to the button |

#### Plans

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Plans: list column beside the map | PlansListColumn + PlansMapBeside | Plans/Map/PlansListColumn.swift:16; PlansMapBeside.swift:20 | Plans tab root in beside mode | OLD | A | Both | Keep |
| Plans: map only (list swiped away) | PlansListStowedControls / PlansListEdgePull | Plans/Map/PlansListStowing.swift:176 | Swipe the column left | OLD | A | Both | Keep |
| Plans: map + 3-stop sheet (first plans / full list) | PlansMapView + PlansMapSheet + PlansListSheet | Plans/Map/PlansMapView.swift:18; PlansMapSheet.swift:215; PlansSheetContent.swift:216 | Plans tab root when narrow (phone, iPad mini portrait, narrow windows) | OLD | B | On iPad mini portrait a phone sheet spans 744 pt | Columns from ~700 pt |
| A tapped plan's pin card | PlanPinCard | Plans/Map/PlanPinCard.swift:12 | In the sheet (narrow) | OLD | B | Phone card | Opens in the column when wide (already) |
| "Nothing planned yet" | PlansEmptyCard | Plans/Map/PlansEmptyAndLocation.swift:14 | State in the sheet / column | OLD | B | One column of suggestions | Kinds as a grid |
| "See plans near you" (location ask) | PlansLocationCard | Plans/Map/PlansEmptyAndLocation.swift:210 | State in the sheet / column | OLD | B | Phone card | Fine |
| Area and time (where / when) | PlansAreaPicker | Plans/Map/PlansAreaPicker.swift:12 | Sheet from the area pill | OLD | C | Raw `.medium/.large` | Popover from the pill / fitted card |
| Your teams | PlanTeamsSheet | Plans/Teams/PlanTeamsSheet.swift:3 | Sheet from "Nothing planned yet" / the watch-party game field | OLD | B | Default form sheet | Fine; teams 2 across |
| A plan (map header, panel, sticky footer; guest or host) | PlanScreen | Plans/Plan/PlanScreen.swift:13 | Push from list / pin / links | OLD (parts CHANGED) | A | Both in beside mode (plan in the 382 pt column, its pin on the big map). One column below 757 pt | Plan panel + map side by side wherever it opens |
| Plan unavailable / couldn't load | PlanMessageScreen | Plans/Plan/PlanScreen.swift:392 | States | OLD | B | Phone page | Fine |
| "Didn't work out" (J8) | PlanNotThisTimeScreen | Plans/Plan/PlanOutcomeScreens.swift:14 | State | OLD | B | Phone page | Other plans as a grid |
| Verify your address to join (J9) | PlanVerifyScreen | Plans/Plan/PlanOutcomeScreens.swift:91 | State | OLD | B | Phone page | Fine |
| Cancel the plan | PlanCancelSheet | Plans/Plan/PlanOutcomeScreens.swift:171 | Sheet | OLD | C | `.height(content)` detent is ignored on iPad: half-empty form sheet | Fitted card |
| Ask to join | PlanAskSheet | Plans/Plan/PlanAskSheet.swift:13 | Sheet | OLD | C | Same | Fitted card |
| Change your answer | PlanAnswerSheet | Plans/Plan/PlanAnswerSheet.swift:21 | Sheet | OLD | C | Same | Fitted card |
| Pay for a spot | PlanPaySpotSheet | Plans/Plan/PlanPaySpotSheet.swift:16 | Sheet | CHANGED | C | Same | Fitted card |
| Plan photo viewer | PlanPhotoViewer | Plans/Plan/PlanPhotosCard.swift:197 | Full-screen cover from the Photos card | OLD | B | Fit to screen (fine) | Swipe between photos; filmstrip |
| Add the plan to Calendar | PlanCalendarEditor | Plans/Plan/PlanCalendarEditor.swift:14 | Sheet | OLD | B | System editor | Keep |
| Bring a friend (share) | SystemShareSheet (PlanBringFriendRow) | Plans/Plan/PlanBringFriend.swift:36 | Sheet with `.medium/.large` | OLD | B | Activity sheet as a form sheet | Popover from the row |
| Plan chat | PlanChatScreen | Plans/PlansDestination.swift:134 | Push from the plan's Chat | OLD | B | Chat in the 382 pt list column beside the map | Plan left, chat right |
| Invite people (+ open link card) | PlanInviteSheet | Plans/Host/PlanInviteSheet.swift:14 | Sheet from the plan / Who's coming / Posted | OLD (parts CHANGED) | B | `.large` form sheet | Page sheet: contacts left, link right |
| Text / email invite and open-link share | SystemShareSheet | Plans/Host/PlanInviteSheet.swift:75; PlanOpenLink.swift:206 | Sheet with `.medium/.large` | OLD / CHANGED | B | Activity sheet as a form sheet | Popover from the button |
| Invite from past plans | PlanPastPeopleScreen | Plans/Host/PlanPastPeople.swift:184 | Sheet (`.large`) | OLD | B | One list | Past plans left, names right |
| Host's requests | PlanRequestsScreen | Plans/Host/PlanRequestsScreen.swift:112 | Push | OLD | B | Phone page in the list column | List + requester profile |
| Who's coming (host) | PlanWhosComingScreen | Plans/Host/PlanWhosComing.swift:14 | Push | OLD | B | Phone page | Guests in a grid / table |
| Bring list (host, posted plan; also a composer step) | PlanBringListRoute / PlanBringListScreen | Plans/Host/PlanBringListScreen.swift:243, :14 | Push; composer step | OLD | C | In the composer cover Back is mid-screen (PlanNavBar) | Back in the corner; list + item editor beside |
| Bring item editor | PlanBringItemEditor | Plans/Host/PlanBringListScreen.swift:170 | Sheet | OLD | C | Raw `.medium/.large` | Fitted card |
| Change the time or place | PlanChangeScreen | Plans/Host/PlanChangeScreen.swift:14 | Push | OLD | B | Phone page | Form 2 columns |
| Change the deal | PlanChangeDealSheet | Plans/Host/PlanChangeDeal.swift:112 | Sheet | OLD | B | Default form sheet | Fine |
| Price a spot | PlanChangePriceRow.sheet | Plans/Host/PlanChangePrice.swift:57 | Sheet | OLD | C | Raw `.medium/.large` | Fitted card |
| Pick a date (host) | PlanPickDateScreen | Plans/Host/PlanPickDateScreen.swift:93 | Push | OLD | B | Phone page | Dates as a calendar grid |
| How it repeats | PlanRepeatsScreen | Plans/Host/PlanRepeatsScreen.swift:14 | Push from the Change screen; composer step | OLD | C | In the composer Back is mid-screen | Calendar beside the rules |
| Add a day (repeats) | PlanRepeatAddDaySheet | Plans/Host/PlanRepeatsParts.swift:181 | Sheet (`.large`) | OLD | B | Form sheet | Fitted card |
| Guest's check + paid | PlanCheckScreen / PlanCheckPaidView | Plans/Checks/PlanCheckScreen.swift:16; PlanCheckPaidView.swift:14 | Push | OLD | B | Phone page | Lines left, pay right |
| Guest list with money | PlanChecksScreen | Plans/Checks/PlanChecksScreen.swift:15 | Push | OLD | B | Phone rows | Table with columns |
| Send a check | PlanSendCheckSheet | Plans/Checks/PlanCheckSheets.swift:14 | Sheet | OLD | C | Raw `.medium/.large` | Fitted card |
| Refund | PlanRefundCheckSheet | Plans/Checks/PlanCheckSheets.swift:85 | Sheet | OLD | C | Raw `.medium/.large` | Fitted card |
| Host a plan · pick a type (step 1) | PlanTypePicker | Plans/Host/PlanComposerRoot.swift:161 | Composer cover (Host / Create or ask) | OLD | C | Close mid-screen on iPad and the Duo (PlanNavBar has no `topBarSpansWindow`). Fixed 2-column grid | Close in the corner; kinds 3–4 across |
| Plan details form (step 2) | PlanDetailsForm | Plans/Host/PlanDetailsForm.swift:13 | Composer step | OLD (parts CHANGED) | C | Back mid-screen; one long form | Form in 2 columns; live preview beside |
| Pick a place | PlanPlacePicker | Plans/Host/PlanPlacePicker.swift:15 | Sheet from details / Change | OLD | B | 150 pt map over a list in a form sheet | Page sheet: list left, big map right |
| Pick it on the map | PlanPlaceMapPick | Plans/Host/PlanPlaceMapPick.swift:17 | Cover from the place picker | OLD | C | Header and bottom card run the full window width | Floating card beside the map |
| Add a time (find a date) | PlanAddTimeSheet | Plans/Host/PlanFindDateForm.swift:113 | Sheet from the find-a-date card | OLD | C | Raw `.medium` | Fitted card / popover |
| Business deal step (3 of 4) | PlanDealStepScreen | Plans/Host/PlanDealStep.swift:13 | Composer step | OLD (PlanDealForm CHANGED) | C | Back mid-screen | Form + deal preview beside |
| Preview before posting | PlanPreviewScreen | Plans/Host/PlanPreviewAndPosted.swift:14 | Last composer step | OLD | C | Back mid-screen | Public / accepted views side by side |
| Private plan preview | PlanPrivatePreviewScreen | Plans/Host/PlanPrivatePreview.swift:15 | Last step (invite only) | OLD | C | Back mid-screen | Same |
| Posted (pin drops, share) | PlanPostedScreen | Plans/Host/PlanPreviewAndPosted.swift:188 | Composer end | OLD | C | No column: map + bottom sheet edge to edge (1,376 pt) | Map full, floating card at the side |
| Posted as a business | PlanBusinessPostedScreen | Plans/Host/PlanBusinessComposerParts.swift:243 | Composer end (business) | OLD | C | No column: text and buttons edge to edge | Centered card / 2 columns |

#### Neighborhood

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Verified homes nearby (meter, key, invite + density map) | VerifiedHomesNearbyView | Neighborhood/VerifiedHomesNearbyView.swift:18 | Push from Place's Verified neighbors rows; /nearby links | OLD | A | Both (map beside in beside mode) | Keep |
| Verified homes nearby: one-column states (loading, error, no home yet) | NeighborhoodView | Neighborhood/NeighborhoodView.swift:18 | State | OLD | B | Column | Fine |

#### Nearby

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Old Nearby map + list (unreachable: preview only) | NearbyMapView | Nearby/NearbyMapView.swift:17 | No caller | OLD | C | Phone 3-stop sheet; fixed 240 pt cards | Delete, or rebuild as list beside map |
| Map filters (unreachable) | MapFilterSheet | Nearby/MapFilterSheet.swift:175 | Sheet from NearbyMapView only | OLD | B | Form sheet | Delete with the map |

#### Explore

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Explore map (every type; map + 3-stop sheet) | ExploreMapView | Explore/ExploreMapView.swift:20 | Push from Discover's map strip and Saved places | OLD | B | Map fills the iPad window, but the list stays a centered phone bottom sheet; fixed 240 pt carousel cards; Duo keeps the phone layout | List panel left + map right (both) |
| Explore filters | ExploreFilterSheet | Explore/ExploreFilterSheet.swift:163 | Sheet from the pill | OLD | B | Form sheet | Popover / side panel |

#### DiscoverHub

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Discover (map strip + rails: tasks, marketplace, from your block) | DiscoverHubView / DiscoverHubMagazineContentView | DiscoverHub/DiscoverHubView.swift:14, :43 | Push (side menu "Discover people", links) | OLD | B | Fixed-height map strip; horizontal rails of fixed 208–280 pt cards stay phone carousels in the column | Rails as grids 3–4 across; map beside |
| Discover: loading / empty / error | DiscoverHubLoadingBody, DiscoverHubEmptyBody, DiscoverHubErrorBody | DiscoverHub/DiscoverHubView.swift:765, :789, :862 | States | OLD | B | Column | Fine |
| Discovery filters (not presented anywhere) | DiscoveryFilterSheet | DiscoverHub/DiscoveryFilterSheet.swift:66 | Preview only | OLD | B | Form sheet | Wire up as a popover, or delete |

#### Screens my folders present whose type belongs to another area (not counted; for de-duplication)

| Screen | Type | Presented at | Owner area |
|---|---|---|---|
| Post to Pulse composer (cover, column) | PulseComposeFlowView | Root/RootTabView.swift:1082; Place/Detail/SkySharePreview.swift:50; Plans/PlansDestination.swift:69 | Compose / Pulse |
| Send in a chat (share flow cover) | ShareInChatFlow | Place/Detail/SkySharePreview.swift:57 | ShareIn |
| Find help or quotes | DispatchNeedSheet | Root/RootTabView.swift:1089 | Dispatch |
| Household invitation accept (cover, column) | TokenAcceptView | Root/RootTabView.swift:545 | TokenAccept |
| Morning briefing (Today tab variant) + notification settings | TodayDetailView, NotificationSettingsView | Root/RootTabView.swift:1315, :1337 | Hub / Settings |
| Identity center | IdentityCenterView | Root/HubTabRoot.swift:1028 | IdentityCenter |
| Ballot governments | BallotGovernmentsView | Place/PlaceDashboardView.swift:236; Launch/PlacePreviewBody.swift:175; Detail/PlaceTodayDetailContent.swift:136; Detail/PlaceCivicDetailContent.swift:70 | Ballot |
| Home record cover | homeRecordCover → HomeRecordView | Place/Launch/PlaceLaunchView.swift:146 | Homes |
| Sign in / Create account (cover) | LoginView | Place/Launch/PlaceLaunchView.swift:38; App/PantopusApp.swift:184 | Auth |
| Continue as (resumable session) | ContinueAsView | App/PantopusApp.swift:192 | Auth |
| Post page pushed from Around you (narrow) | PostPageDestination | Place/Detail/TodayAroundYou.swift:103 | Posts |
| Household task + editor | HouseholdTaskDetailView, AddHouseholdTaskFormView | Place/Detail/AddressTodayTabView.swift:769 | Homes |
| Moments viewer (cover) and composer (cover) | MomentsViewer, MomentsComposerChoice | Root/MomentsTabRoot.swift:110, :120 | Moments |
| Save a place | SavePlaceSheet | Explore/ExploreMapView.swift:96 | SavedPlaces |
| Business payouts (sheet in the Plans composer) | BusinessPaymentsView | Plans/Host/PlanPayHereFields.swift:72; PlanBusinessMoneyFields.swift:87 | Businesses |
| Edit profile | EditProfileView | Root/YouTabRoot.swift:551 | Profile |
| Profile / post / chat in the Plans stack | PublicProfileView, PulsePostDetailView, ChatConversationView | Plans/PlansDestination.swift:44–110 | Profile / Pulse / Chat |
| Every pushed destination of the Place, Mail and Business stacks (HubRoute), Pulse (PulseRoute), Messages (InboxRoute), Profile (YouRoute, ~160 cases), Tasks and Marketplace stacks; each gets `.readableColumn()` + OwnHeaderBar from these roots | many | Root/HubTabRoot.swift:1066, PulseTabRoot.swift:175, InboxTabRoot.swift:48, YouTabRoot.swift:531, TasksTabRoot.swift:94, MarketplaceTabRoot.swift:64 | Their areas |
| Over-the-tabs modals hosted by RootTabView / RootView: app-lock seal, name prompt, briefing notice, waiting card landing, "Set your Home once", Moment "Mail it", share-in landing, Ask Pantopus, find people, system share sheets, Reinvented Studio cover, Mail guard, card-table cover slot | various | Root/RootTabView.swift:401–560; App/PantopusApp.swift:200–230; Root/HubTabRoot.swift:948 | Security / Profile / Mailbox / Feed / Chat |

#### Unsure

- Unreachable: `NearbyMapView` and `MapFilterSheet` (only previews call them), `DiscoveryFilterSheet` (the view model mentions a sheet, but no view presents it), and HubTabRoot's `fullScreenCover(item: $modalRoute)` (Root/HubTabRoot.swift:1000; `modalRoute` is never set). They are listed or graded but may be dead code.
- Orientation: `AppDelegate` → `CardTableOrientation.supported` returns `.portrait` on every iPhone idiom, the iPhone Duo included, unless the card table is up. Many layouts are written for "the Duo open, held sideways". Someone should confirm on a Duo build that sideways (and book posture) actually reaches those layouts.
- System dialogs not listed as rows. iPadOS draws them as popovers or alerts on its own. Plans: PlanScreen report and confirm; PlanChecksScreen "Send a check to"; "Where?" in PlanChangeScreen and PlanBusinessComposerParts; photo remove; draw names again; group-pay give back; share-address / turn-link-off / remove alerts. Place: "Read a flyer" and "Read a lab report" dialogs; revoke pass / letter / card alerts; StoryTalkSection dialogs; the calendar-access alert. YouTabRoot: sign-out and developer tools. Also the system PhotosPicker on Today.
- DEBUG only: HubTabRoot `debugSheet`; YouTabRoot debug alerts and sheets (InviteOwnerFormView, DisambiguateMailFormView); the token, icon and component galleries.
- The Profile tab and Profile cover are graded B from this side (column only). PublicProfileView itself belongs to the Profile area and may add its own wide layout.
- The Business Mode sub-tab pages are other areas' screens embedded under the NEW hub. I graded them by their bodies (B); the ☰-mid-screen problem is on each hub row.

#### Shared problems

- **Plans' top bar is never window-wide.** PlanNavBar (used by 22 Plans files) lacks `topBarSpansWindow()`. Inside the composer cover (840 pt column) Close and Back sit mid-screen on iPad and the Duo: 7 composer screens are C for this alone. Pushed Plans pages escape it only because beside mode puts them in the 382 pt list column.
- **Plans sheets use raw detents (10 sheets, none fitted).** Four content-height sheets: Ask, Answer, Pay spot, Cancel. Six `.medium` / `.medium+.large` sheets: Area, Bring item, Price a spot, Send check, Refund, Add a time. None use `presentationDetentsFittingContentOnIPad`.
- **More raw-detent sheets elsewhere in my area:** Create or ask, Moments area picker, What changed, Topics, Radon, Pickup primer (6). Only PlaceSwitcherSheet uses the fitted API.
- **Bottom tab bar** (Personal and Business Mode): the iOS 26 floating capsule spans the whole iPad window. Only the Duo's system side strip gets a column.
- **Business Mode hubs:** BusinessTabHeader (☰ + title + business name) lacks `topBarSpansWindow()`, so ☰ sits mid-screen on iPad on Orders, Catalog, Money and Customers. Every sub-tab page is a phone list in the column, with no list + detail.
- **Covers with no column:** PlanPostedScreen, PlanBusinessPostedScreen and PlanPlaceMapPick run their chrome and buttons edge to edge.
- **Thresholds:** no screen in my folders uses `WideColumns`. PlaceColumns covers Place and Today on both devices; Moments is Duo-only. Plans, Pulse and Verified homes switch at 757 pt, so iPad mini portrait (744 pt) and the Duo upright (669 pt) stay on phone layouts.
- **Phone columns:** 6 of 7 Place section pages, the saved-address root, the front door and every Plans guest or host page are one phone column, centered in 840 pt.
- **System sheets:** the system share sheet appears as a `.sheet` (4 places, 2 with `.medium/.large`) instead of a popover anchored to its button. Safari pages (2) and the story map sit in form sheets.
- **Small fixed sizes:** Create or ask, the plan type picker and PlaceHomeCard use fixed 2-column `GridItem(.flexible)` grids. Explore, Discover and the old Nearby map use fixed 208–280 pt carousel cards.
- **Side menu:** an overlay drawer (max 400 pt) on every size, with no persistent sidebar on iPad or the open Duo.
- **Sheet that draws its own grabber:** PlaceVerifySheet draws its own drag handle, which stays visible on the iPad card.

---

### Coverage: Profile, Chat, Settings, Auth, AudienceProfile, Wallet, PhoneVerification, PersonaDm, PenName, PrivacyHandshake, Connections, Following, Me, CreatorAudience, CreatorInbox, Membership, Assistant — 275 Swift files, all read or grepped; 137 screens listed.

Paths are relative to `frontend/apps/ios/Pantopus/Features/`. Age: NEW = the screen's file was added since 11-29; CHANGED = the screen's file (or its own view-model/parts file) was touched; OLD = neither. System alerts and confirmation dialogs are not listed. Screens that belong to other areas but open from these folders are listed at the end, not counted.

#### Profile (51)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Your own profile (sky header, tabs) | ProfileSourcesPage via sourcesPage | Profile/PublicProfileView+Sources.swift:33, Profile/Sources/ProfileSourcesPage.swift:18 | tab root (Profile tab); cover from side-menu name | CHANGED | B | Pinned to 672 pt `profileColumn()` (narrower than the 840 pt iPad column); wide empty sides; Duo book posture: fold runs through the column | Header across the top, then two columns (first-name tab blocks left, Work/Record right) |
| Someone else's profile (sky header, tabs) | ProfileSourcesPage via sourcesPage | Profile/PublicProfileView+Sources.swift:33 | push from Pulse, Plans, Messages, Marketplace, Moments viewer, Place stack | CHANGED | B | Same 672 pt column | Same two columns; actions (Message, Connect, Shake hands) in a side rail |
| Profile tab: first name (Says, Known for, You and, doors, your tips) | ProfileSourcesPage.tabContent | Profile/Sources/ProfileSourcesPage.swift:210 | segment page | CHANGED | B | One column of cards | Cards in a 2-column masonry |
| Profile tab: Work (can do, pieces, rings) | ProfileSourcesPage.tabContent | Profile/Sources/ProfileSourcesPage.swift:210 | segment page | CHANGED | B | Pieces list + horizontal work-rings strip stay phone-sized | Pieces grid 3–4 across; rings fan beside |
| Profile tab: Record (chart, months) | ProfileSourcesPage.tabContent | Profile/Sources/ProfileSourcesPage.swift:210 | segment page | CHANGED | B | Chart only as wide as the column | Wide chart with the picked month's lines beside it |
| Your own profile (older layout, server without sources) | ownerLayout | Profile/PublicProfileView+Owner.swift:18 | Profile tab when sources unavailable | CHANGED | B | Phone layout in column; pinned-posts carousel phone-sized | Header as left rail, tab content right |
| Someone's profile (older layout) | localLayout | Profile/PublicProfileView.swift:538 | push (as above) | CHANGED | B | Same | Same |
| Profile Posts tab | localTabContent(.posts) | Profile/PublicProfileView.swift:609 | segment page | CHANGED | B | One column of post cards | 2-column feed |
| Profile About tab | localTabContent(.about) | Profile/PublicProfileView.swift:626 | segment page | CHANGED | B | Rows run the column width | About + verification ledger side by side |
| Profile Work tab (portfolio, gigs, reviews) | localTabContent(.work) | Profile/PublicProfileView.swift:630 | segment page | CHANGED | B | Portfolio is a phone-sized horizontal carousel | Portfolio grid 3–4 across, reviews beside |
| Creator (Beacon) profile | personaLayout | Profile/PublicProfileView.swift:756 | push | CHANGED | B | ContentDetailShell column | Banner full width, broadcasts in 2 columns |
| Profile loading / couldn't load / not available | LoadingLayout, ErrorLayout, RefusedLayout | Profile/PublicProfileView.swift:940, :980, :1003 | states of the profile | CHANGED | B | Centred phone column (fine) | Keep centred |
| See your profile as someone else (preview) | previewCover / previewLayout | Profile/PublicProfileView+Owner.swift:326, :335 | cover from Preview as / Share | CHANGED | B | `.readableColumn()` phone layout | Profile wide layout with an audience switcher sidebar |
| Preview-as chooser | ProfilePreviewMenu | Profile/ProfilePreviewViews.swift:145 | sheet from own profile | CHANGED | B | Fitted card on iPad; fraction detent on Duo | Popover from the button on iPad |
| Your month (receipt) | monthSheet (MonthlyReceiptCard) | Profile/PublicProfileView+Owner.swift:250 | sheet from own profile / monthly push | CHANGED | B | `[.large]` full-height sheet holding one card | Fitted card |
| "Name's posts" list | sourcesPostsSheet | Profile/PublicProfileView+Sources.swift:412 | sheet from "Posts in Pulse" row | CHANGED | B | Form sheet, one column | Page sheet with 2-column feed |
| Your pieces (portfolio manager) | ownerPieces | Profile/PublicProfileView+SourcesSheets.swift:103 | sheet from owner Work | CHANGED | B | Horizontal carousel in a form sheet | Page sheet, grid 3–4 across |
| Add portfolio item | AddPortfolioItemSheet | Profile/Tabs/ProfileTabsSections.swift:261 | sheet from portfolio | OLD | B | FormShell in form sheet | Fitted card, photo preview beside fields |
| Portfolio / review photo viewer | ProfileMediaViewer | Profile/Tabs/ProfileTabsSections.swift:810 | sheet from portfolio card / review photo | OLD | B | Meant as full screen but is a form sheet on iPad: photo small, no zoom or swipe | Full-screen zoomable viewer (shared MediaViewerView) |
| Edit profile | EditProfileView | Profile/EditProfileView.swift:22 | sheet from profile + Privacy (page-sized); push from Place stack; sheet from You stack | OLD | A (iPad only) | Two columns only on a wide iPad page sheet/push; You-stack sheet (Root/YouTabRoot.swift:551) lacks `presentationSizingPageOnIPad` so stays one column; Duo one column | Two columns on Duo too; preview beside fields everywhere |
| Pick a prompt | ProfilePromptPicker | Profile/ProfilePrompts.swift:144 | sheet from Edit profile | OLD | B | Form-sheet list | Fitted card / popover |
| Answer a prompt | ProfilePromptAnswerView | Profile/ProfilePrompts.swift:236 | push in picker; sheet from Edit profile | OLD | B | Form sheet | Fitted card |
| Professional profile editor | ProfessionalProfileView | Profile/Professional/ProfessionalProfileView.swift:22 | push from You/Place stack | OLD | B | FormShell column | Form in 2 columns (details / certs + links) |
| Turn on professional profile (first run) | ProfessionalEnableFormView | Profile/Professional/ProfessionalEnableFormView.swift:20 | state of the editor | OLD | B | FormShell column | 2-column form with explainer beside |
| Report a person | ReportUserSheet | Profile/ReportUserSheet.swift:200 | sheet from profile ⋯ (also business profile, mail, card table, reviews) | CHANGED | B | Form sheet (fine) | Fitted card |
| Connect with name | ConnectSheet | Profile/ConnectSheet.swift:16 | sheet from Connect | OLD | C | Raw `.fraction(0.78)`: tall half-empty bottom sheet on iPad | Fitted card |
| Pick a username before sharing | UsernameShareSheet | Profile/UsernameShareSheet.swift:78 | sheet from Share profile | OLD | C | `[.large]` full-height sheet for a one-field form | Fitted card |
| "What should we call you?" | NamePromptSheet | Profile/NamePrompt.swift:153 | sheet over the app after sign-in | OLD | C | `[.large]` for two fields | Fitted card |
| Repost with your words (composer) | ProfilePostQuoteComposer → PulseComposeFlowView | Profile/ProfilePostCardSurfaces.swift:30 | cover from a post card ↻ (profile, Around you) | OLD | B | Composer in readable column | Quoted post beside editor (view from Compose area) |
| A month of the record | ProfileMonthSheet | Profile/Sources/ProfileRecordBlocks.swift:183 | sheet from Record chart | OLD | C | Raw `[.medium, .large]`: half-empty bottom sheet on iPad | Fitted card or popover over the chart |
| A piece of work | ProfilePieceSheet | Profile/Sources/ProfilePieceSheet.swift:15 | sheet from Work / circle / links | OLD | B | Form sheet; gallery fixed 290 pt tall | Page sheet: gallery left, words + how-we-know right |
| New / change a piece | ProfilePieceEditor | Profile/Sources/ProfilePieceEditor.swift:15 | push from own profile; push in piece sheet | CHANGED | B | 672 pt column; 4 fixed attach tiles; "How it will show" below the form | Form left, live "how it will show" right |
| Prove a link | ProfileLinkProofView | Profile/Sources/ProfileLinkProofView.swift:12 | push in piece editor | NEW | B | Column | Fitted |
| Who was on it? (add a credit) | ProfileCreditAdder | Profile/Sources/ProfileCreditAdder.swift:113 | push in piece editor | OLD | B | List in column | People list + chosen role side by side |
| Work circle | ProfileCircleScreen | Profile/Sources/ProfileCircle.swift:57 | sheet from Work | CHANGED | B | Diagram drawn at a fixed width and only scaled down: small on iPad; list under it | Big diagram left, people list right (page sheet) |
| Known for (all lines) | ProfileKnownForScreen | Profile/Sources/ProfileKnownFor.swift:159 | sheet from Known-for block | NEW | B | Form sheet + 672 column | Page sheet, lines in 2 columns |
| Write a line about name | ProfileWriteLineView | Profile/Sources/ProfileKnownForWrite.swift:181 | push in Known for | NEW | B | Column | Fitted card |
| Leave your card | ProfileLeaveCardSheet | Profile/Sources/ProfileCards.swift:79 | sheet from profile action | NEW | C | Raw `[.medium, .large]`: half-empty on iPad | Fitted card |
| Shake hands: show code / hold phones together | ProfileHandshakeSheet.showing | Profile/Sources/ProfileHandshakeSheet.swift:113 | sheet from top-bar Shake hands (step 1) | NEW | B | `[.large]` bottom sheet; code ≤280 pt | Fitted card; code beside instructions |
| Shake hands: confirm / waiting for them | ProfileHandshakeSheet.confirm / waiting | Profile/Sources/ProfileHandshakeSheet.swift:186, :198 | step 2 | NEW | B | Same | Fitted card |
| Shake hands: you met name | ProfileMetView | Profile/Sources/ProfileHandshakeSheet.swift:289 | step 3 | NEW | B | Same | Fitted card |
| Scan their code (camera) | ProfileHandshakeScanner | Profile/Sources/ProfileHandshakeScanner.swift:14 | push in handshake sheet | NEW | B | Camera inside a form sheet; landscape preview unverified | Full-window camera with centred guide |
| Met in person (your handshakes) | ProfileHandshakesList | Profile/Sources/ProfileHandshakesList.swift:51 | sheet from Met in person | NEW | B | List in form sheet | Page sheet, 2-column list |
| Ask the record | ProfileAskRecordScreen | Profile/Sources/ProfileAskRecord.swift:168 | sheet from Ask button | NEW | B | `[.large]` bottom sheet, chat in readable width | Page sheet: answers left, record lines right |
| Share your profile | ProfileShareSheet | Profile/Sources/ProfileShareSheet.swift:212 | sheet from own top-bar Share | CHANGED | B | Long scroll in a form sheet | Page sheet: link + code left, parts and links right |
| Who sees what | ProfileWhoSeesWhat | Profile/Sources/ProfileWhoSeesWhat.swift:87 | push in share sheet | NEW | B | Tracks in readable width | Wider tracks with a preview-as pane beside |
| New / manage a share link | ProfileShareLinkEditor | Profile/Sources/ProfileShareLinks.swift:169 | sheet from share sheet | CHANGED | B | Form in form sheet | Fitted card |
| Link as a code (full screen) | ProfileLinkCode | Profile/Sources/ProfileShareTies.swift:178 | cover from share sheet / link editor | CHANGED | B | Code ≤280 pt centred (fine) | Larger code on iPad |
| Your shelf editor | ProfileShelfEditor | Profile/Sources/ProfileShelfEditor.swift:194 | push from own profile | NEW | B | Column; picture grid phone-sized | Shelf grid 4–6 across |
| Your doors editor | ProfileDoorsEditor | Profile/Sources/ProfileDoors.swift:289 | push from own profile | NEW | B | Column | Form in 2 columns |
| Role editor (work / learning entry) | ProfileRoleEditor | Profile/Sources/ProfileRoleEditor.swift:151 | push from own profile | OLD | B | Column | Form in 2 columns |

#### Chat (17)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Messages (chat list) | ChatListView | Chat/ChatListView.swift:15 | tab root (Messages) | OLD | A (Duo + iPad) | List on the left in InboxSplitView at regular width; phone list when compact | Keep |
| Pick a conversation (empty right column) | ChatConversationPlaceholder | Chat/ChatSideBySide.swift:43 | split detail before a chat is picked | OLD | A (Duo + iPad) | Centred clear of the fold | Keep |
| Search chats | ChatSearchView | Chat/Search/ChatSearchView.swift:15 | takes the list column in split; push when compact | OLD | A (Duo + iPad) | Results beside the open chat | Keep |
| Conversation (in Messages) | ChatConversationView | Chat/Conversation/ChatConversationView.swift:519 | split detail / push in Messages | CHANGED | A (Duo + iPad) | Right column; bubbles 78% of column | Keep; details as an inspector panel |
| Conversation opened outside Messages | ChatConversationView | Chat/Conversation/ChatConversationView.swift:519 | push from Plans, Moments viewer, booking, Pulse private message | CHANGED | B | Centred column, no list | Show the plan/booking context beside the chat |
| First message intro (empty chat) | personEmptyFrame | Chat/Conversation/ChatConversationView.swift:1409 | empty state | CHANGED | B | Centred card (fine) | Keep |
| Pantopus AI chat (welcome + prompt chips) | aiWelcomeFrame / aiWelcomeCard | Chat/Conversation/ChatConversationView.swift:1541 | AI thread in Messages | CHANGED | A (Duo + iPad) | In split; prompt chips fixed 2 columns | Adaptive chip grid |
| Fan thread empty / quota gate | fanEmptyFrame | Chat/Conversation/ChatConversationView.swift:1449 | empty state of a fan thread | CHANGED | B | Column (fine) | Keep |
| Emoji tray | ChatEmojiPickerSheet | Chat/Conversation/ChatEmojiPickerSheet.swift:13 | bottom tray under the composer | OLD | C | 8 fixed flexible columns stretch across the column (~100 pt per emoji), fixed 260 pt tray | Adaptive grid, or a popover from the emoji button on iPad |
| Upgrade your membership | FanTierUpgradePromptSheet | Chat/Conversation/ChatConversationView.swift:2738 | sheet from locked composer | CHANGED | C | Raw `[.medium]`: half-empty on iPad | Fitted card |
| Chat details (person, mute, block, report, card) | ChatConversationDetailsSheet | Chat/Conversation/ChatConversationDetailsSheet.swift:16 | sheet from chat header | OLD | B | Fitted card on iPad | Inspector beside the conversation |
| Report this person (from chat) | ChatReportUserSheet | Chat/Conversation/ChatConversationDetailsSheet.swift:245 | sheet from details | OLD | C | Raw `[.medium, .large]` | Fitted card |
| Share a gig | ChatShareGigPickerSheet | Chat/Conversation/ChatSharePickers.swift:10 | sheet from attach menu | OLD | B | Form-sheet list | Popover from attach button |
| Share a listing | ChatShareListingPickerSheet | Chat/Conversation/ChatSharePickers.swift:74 | sheet from attach menu | OLD | B | Form-sheet list | Popover from attach button |
| Ask Pantopus (AI thread over a screen) | AskPantopusThread | Chat/Conversation/AI/AskPantopus.swift:179 | sheet from ✦ Ask buttons across the app | OLD | B | Whole chat in a ~580 pt form sheet covering the screen it is about | Inspector / side panel beside that screen |
| Request or pay money (a person) | PersonMoneySheet | Chat/Conversation/PersonMoneySheet.swift:16 | sheet from chat money card / + and from Wallet | NEW | B | Fitted card on iPad (fine) | Keep |
| New message (pick a person) | NewMessageView | Chat/NewMessage/NewMessageView.swift:15 | push in Messages (detail column in split); from support-train manage, Share-in | CHANGED | B | Contact list in column | Contacts in 2 columns / grid |

#### Settings (25)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Settings (home) | SettingsView (indexView, GroupedListView) | Settings/SettingsView.swift:50 | push from profile "Your account" / side menu | CHANGED | A (iPad only) | Groups in 2 columns on iPad; Duo one column | 2 columns on Duo too, or settings list left + sub-screen right |
| Notifications | NotificationSettingsView | Settings/Notifications/NotificationSettingsView.swift:15 | Settings sub-screen | CHANGED | A (iPad only) | Duo one column | Same |
| Profiles & privacy | PrivacyView | Settings/Privacy/PrivacyView.swift:14 | Settings sub-screen / push | CHANGED | A (iPad only) | Header cards above columns; Duo one column | Same |
| Delete account | AccountDeleteSheet | Settings/Privacy/AccountDeleteSheet.swift:20 | sheet from Privacy | OLD | B | `[.large]` full-height sheet | Fitted card |
| Businesses that know me | KnownBusinessesView | Settings/Privacy/KnownBusinesses/KnownBusinessesView.swift:13 | Privacy sub-screen | NEW | B | List in column | Business cards 2–3 across |
| Hide from this business | HideFromBusinessSheet | Settings/Privacy/KnownBusinesses/KnownBusinessesView.swift:219 | sheet from a business | NEW | C | Raw `[.medium, .large]` | Fitted card |
| Blocked users | BlockedUsersView | Settings/Blocks/BlockedUsersView.swift:14 | Settings sub-screen | OLD | B | ListOfRows column | 2-column list |
| Change password | PasswordChangeView | Settings/Password/PasswordChangeView.swift:17 | Settings sub-screen | OLD | B | Form column straddles the Duo fold | Column beside the fold |
| Security & devices | DevicesView | Settings/Security/DevicesView.swift:23 | Settings sub-screen | OLD | B | List in column | Devices left, sessions + events right |
| Verification center | VerificationCenterView | Settings/Verification/VerificationCenterView.swift:11 | Settings sub-screen | CHANGED | A (iPad only) | Duo one column | Same |
| Help center | HelpCenterView | Settings/Help/HelpCenterView.swift:13 | Settings sub-screen / push | OLD | A (iPad only) | WideColumns iPad; Duo one column | 2 columns on Duo |
| About | AboutView | Settings/About/AboutView.swift:12 | Settings sub-screen | OLD | B | Column (fine) | Keep |
| Payments | PaymentsView | Settings/Payments/PaymentsView.swift:20 | Settings sub-screen (or opened on it) | OLD | B | Cards in column | Methods left, payout routing right |
| Data export | DataExportView | Settings/DataExport/DataExportView.swift:11 | Settings / Privacy sub-screen | OLD | B | Column (fine) | Keep |
| Storage & data | StorageDataView | Settings/StorageData/StorageDataView.swift:11 | Settings sub-screen | OLD | B | Column (fine) | Keep |
| What Pantopus remembers | AssistantMemoryView | Settings/AssistantMemory/AssistantMemoryView.swift:15 | Settings sub-screen | OLD | B | List in column | List left, editor right |
| Edit a memory | AssistantMemoryEditor | Settings/AssistantMemory/AssistantMemoryView.swift:265 | sheet from a memory | OLD | C | Raw `[.medium, .large]` | Fitted card / detail pane |
| What Pantopus does for you | AssistantRulesView | Settings/AssistantRules/AssistantRulesView.swift:15 | Settings sub-screen | OLD | B | List in column | Rules as 2-column cards |
| Legal (index) | LegalIndexView | Settings/Legal/LegalIndexView.swift:106 | Settings / push | OLD | A (iPad only) | Two short groups side by side | Document list left, document right |
| Legal document (terms, privacy, with contents) | LegalLongFormView | Settings/Legal/LegalContentView.swift:52 | push from Legal, sign-in/sign-up links, Privacy | OLD | B | Contents card above long text | Contents sidebar left, text right |
| Legal document (older format) | LegacyLegalContentView | Settings/Legal/LegalContentView.swift:332 | push (older documents) | OLD | B | Column (fine) | Keep |
| "Coming soon" placeholder | SettingsView `.placeholder` | Settings/SettingsView.swift:150 | Settings route | CHANGED | B | Column (fine) | Keep |
| Your daily briefings notice | BriefingNoticeView | Settings/Notifications/BriefingNoticeView.swift:60 | sheet over the app, once | OLD | B | Fitted card on iPad (fine) | Keep |
| Suggestions notice | BriefingNoticeView.suggestionsNotice | Settings/Notifications/BriefingNoticeView.swift:101 | sheet over the app, once | OLD | B | Fitted card (fine) | Keep |
| Manage notifications (inside the notice) | NotificationSettingsView in sheet | Settings/Notifications/BriefingNoticeView.swift:57 | inside the briefing notice sheet | OLD | B | Long list inside a fitted card; never splits | Page sheet |

#### Auth (9)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Sign in | LoginView | Auth/LoginView.swift:28 | signed-out root | OLD | B | Column beside the fold; nothing gained | Brand panel left + form right |
| Create account | SignUpView | Auth/Screens/SignUpView.swift:12 | push from Sign in / join link | OLD | B | FormShell column | Brand panel + form |
| Forgot password | ForgotPasswordView | Auth/Screens/ForgotPasswordView.swift:15 | push | OLD | B | Column | Brand panel + form |
| Set a new password | SetNewPasswordView | Auth/Screens/SetNewPasswordView.swift:19 | push from reset link | OLD | B | Column | Brand panel + form |
| Check your email | VerifyEmailView | Auth/Screens/VerifyEmailView.swift:24 | push after sign-up / link | OLD | B | Column | Brand panel + steps |
| Change email | ChangeEmailSheet | Auth/Screens/VerifyEmailView.swift:250 | sheet | OLD | C | Raw `[.medium]` | Fitted card |
| Sign-in problem | AuthErrorView | Auth/Screens/AuthErrorView.swift:17 | push | OLD | B | Column | Keep |
| Continue as name | ContinueAsView | Auth/ContinueAsView.swift:21 | signed-out root when tokens survive | OLD | B | Column beside fold | Brand panel + card |
| Confirm your password (step-up) | StepUpPasswordSheet | Auth/StepUpPasswordPrompt.swift:78 | own overlay window over any screen (delete account, etc.) | OLD | C | Card has only 20 pt side padding and no max width: ~1,330 pt wide on a 13-inch iPad, ~910 pt on the Duo, across the hinge | Card ≤420 pt, centred clear of the fold |

#### AudienceProfile (10)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Beacon audience profile | AudienceProfileView | AudienceProfile/AudienceProfileView.swift:16 | push from You/Place stack | OLD | B | Column | Header + tabs left, content right |
| Audience: Updates tab | updatesTab | AudienceProfile/AudienceProfileView.swift:470 | segment page | OLD | B | One column of cards | 2-column cards |
| Audience: Followers tab | followersTab | AudienceProfile/AudienceProfileView.swift:856 | segment page | OLD | B | List + tier bar; chip carousel | Tier chart beside list |
| Audience: Threads tab | threadsTab | AudienceProfile/AudienceProfileView.swift:1195 | segment page | OLD | B | List | List + open thread side by side |
| Broadcast detail | BroadcastDetailView | AudienceProfile/BroadcastDetail/BroadcastDetailView.swift:19 | push | OLD | B | Column, 2-column stat grids | Broadcast left, stats right |
| Compose broadcast | ComposeBroadcastView | AudienceProfile/ComposeBroadcast/ComposeBroadcastView.swift:18 | push | OLD | B | Editor column; media grid fixed 3 columns | Editor left, live preview right |
| Choose audience | audienceSheet | AudienceProfile/ComposeBroadcast/ComposeBroadcastView.swift:634 | sheet | OLD | C | Raw `[.medium]` | Fitted card / popover |
| Schedule broadcast | scheduleSheet | AudienceProfile/ComposeBroadcast/ComposeBroadcastView.swift:698 | sheet | OLD | B | `[.large]` bottom sheet with calendar | Fitted card / popover |
| Tag a place | PlacePickerSheet (presented here) | AudienceProfile/ComposeBroadcast/ComposeBroadcastView.swift:58 | sheet | OLD | C | Raw `[.medium, .large]` set here (view from another area) | Fitted card / map page sheet |
| Create or edit your Beacon | EditPersonaView | AudienceProfile/EditPersona/EditPersonaView.swift:25 | push from You/Place stack | OLD | B | FormShell column | 2-column form + share-card preview beside |

#### Wallet (6)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Wallet | WalletView | Wallet/WalletView.swift:25 | push from Place stack / side menu / Mail earn | CHANGED | A (iPad only) | WideColumns on iPad; Duo one column | 2 columns on Duo too |
| Withdraw | withdrawSheet | Wallet/WalletView.swift:561 | sheet | CHANGED | C | Raw `.height(400)` | Fitted card |
| Pay or request: choose a person | PayWalletPersonPicker | Wallet/PayWalletActions.swift:168 | sheet from Wallet Pay / Request | NEW | B | List in form sheet | Popover / fitted card |
| Scan a pay code | PayQRScannerSheet | Wallet/PayWalletActions.swift:329 | cover from person picker | NEW | B | Full-screen camera (fine); landscape unverified | Keep |
| Wallet activity (all) | WalletActivityListView | Wallet/WalletActivityListView.swift:10 | push from Wallet | OLD | B | List in column | List + activity detail side by side |
| Payouts & earnings | PayoutsEarningsView | Wallet/Scheduling/PayoutsEarningsView.swift:17 | push from scheduling payments | CHANGED | B | Column; chip carousel | Earnings list + payout card beside |

#### PhoneVerification (1)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Verify your phone | PhoneVerificationSheet | PhoneVerification/PhoneVerificationSheet.swift:12 | sheet from Verification center, storefront checkout | NEW | C | Raw `[.medium, .large]` | Fitted card |

#### PersonaDm (2)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Fan inbox | FanInboxView | PersonaDm/FanInboxView.swift:13 | push from Membership | OLD | B | List in column | Inbox left, thread right (split) |
| Beacon message thread | PersonaDmThreadView | PersonaDm/PersonaDmThreadView.swift:16 | push | OLD | B | Chat column | Split with the inbox |

#### PenName (2)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Made-up name setup | PenNameSetupView | PenName/PenNameSetupView.swift:128 | sheet from Privacy card, Pulse compose, post detail, Moments studio | OLD | B | Form sheet | Fitted card |
| Made-up name card | PenNameCardSheet | PenName/PenNameCardSheet.swift:89 | sheet from a made-up name on a Pulse card / post | OLD | C | Raw `[.medium]` | Popover from the tapped name / fitted card |

#### PrivacyHandshake (4)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Follow a Beacon: enter handle | PrivacyHandshakeWizardView.handleStepBody | PrivacyHandshake/PrivacyHandshakeWizardView.swift:106 | wizard step 1; sheet from profile Follow, push from Beacon profile / You route | OLD | B | WizardShell column / form sheet | Fitted card |
| Follow a Beacon: choose a tier | tierStepBody | PrivacyHandshake/PrivacyHandshakeWizardView.swift:222 | wizard step 2 | OLD | B | Tiers stacked | Tier cards side by side |
| Follow a Beacon: opening checkout | opensCheckoutBody | PrivacyHandshake/PrivacyHandshakeWizardView.swift:303 | wizard step 3 | OLD | B | Column | Keep |
| Follow a Beacon: done / already a member | completedFreeBody / alreadyMemberBody | PrivacyHandshake/PrivacyHandshakeWizardView.swift:319, :339 | wizard result | OLD | B | Column | Keep |

#### Connections (1)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Connections (tabs All, Near you, Pending, Sent, Blocked) | ConnectionsView | Connections/ConnectionsView.swift:12 | push from You/Place stack (side menu) | OLD | B | ListOfRows column | Grid of people 2–3 across, or list + profile preview |

#### Following (2)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Following (Beacons you follow) | FollowingView | Following/FollowingView.swift:16 | push from You/Place stack | OLD | B | List in column | List + Beacon preview side by side |
| Following: actions for a Beacon | FollowingActionSheet | Following/FollowingActionSheet.swift:13 | sheet from row ⋯ | OLD | C | Raw `[.medium, .large]` | Popover from ⋯ |

#### Me (0)

No screens of its own: `MonthlyReceiptCard` (Me/ProfileInsightCards.swift:18) is drawn inside Profile's "Your month" sheet (listed under Profile).

#### CreatorAudience (2)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Your audience (members) | YourAudienceView | CreatorAudience/YourAudienceView.swift:17 | push from You stack | OLD | C | Custom top bar (line 74) has no `topBarSpansWindow()`: Back floats mid-screen on iPad | Bar across the window; members grid / list + member detail |
| Member actions | YourAudienceOverflowSheet | CreatorAudience/YourAudienceOverflowSheet.swift:18 | sheet from member ⋯ | OLD | C | Raw `.height(360)` | Popover from ⋯ |

#### CreatorInbox (1)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Creator inbox | CreatorInboxView | CreatorInbox/CreatorInboxView.swift:26 | push from You stack | OLD | B | List in column; chip carousel | Inbox left, thread right |

#### Membership (3)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Membership detail | MembershipDetailView | Membership/MembershipDetailView.swift:19 | push from You stack | OLD | B | Column | Plan card left, billing/history right |
| Change tier | tierPickerSheet | Membership/MembershipDetailView.swift:729 | sheet | OLD | C | Raw `[.medium, .large]` | Fitted card, tiers side by side |
| Request a refund | refundSheet | Membership/MembershipDetailView.swift:660 | sheet | OLD | C | Raw `[.medium, .large]` | Fitted card |

#### Assistant (1)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Siri glance (what's on today) | AssistantGlanceSnippet | Assistant/Siri/AssistantSiriIntents.swift:131 | shown by Siri / Shortcuts | OLD | B | Drawn by Siri at its own width; nothing to adapt | Keep |

#### Screens from other areas opened from these folders (not counted)

- Full-screen media viewer (`Shared/Media/MediaViewerView`): piece gallery, chat photos.
- Moments viewer (`Moments`): a Moment quoted in a chat (Chat/Conversation/ChatMomentQuote.swift:67).
- Camera (`Core/.../SystemCameraPicker`), media picker (`Compose/PulseCompose/PulseMediaPicker`): chat attach.
- Invoice send / invoice (`CreateBusinessInvoiceSheet`, `invoiceSheet`), review asks (`BusinessReviews/ChatReviewSheets`), quotes (`Quotes/ChatQuoteSheets`): from a conversation.
- Plan teams (`Plans/Teams/PlanTeamsSheet`): from Notifications.
- Identity Center (`IdentityCenter`), Ways I can help (`Dispatch`), "Not yet available" (`Root/NotYetAvailableView`): from Settings / Membership.
- Verify-email landing (`Status`): Auth route.
- Pulse composer, Support-train wizard: pushed inside Ask Pantopus.
- System screens (share sheet, Photos picker, file importer, Quick Look, NFC tag reader for "handshake by touch"): presented as-is.

#### Unsure

- `NeighborProfileLayout` (Profile/PublicProfileNeighbor.swift:255) has no caller; looks like dead code, so not listed.
- Settings `.placeholder` route (Settings/SettingsView.swift:150): no row maps to it now; may be unreachable.
- Chat "Share a gig / listing" pickers are probably hidden while Gigs and Marketplace are launch-cut; listed anyway.
- Camera previews (handshake scanner, pay-code scanner, shared `WifiQRScannerPreview`) in iPad landscape: orientation not verifiable from code.
- The Duo is treated as an iPhone for sheets (phone detents); how a bottom sheet looks across the open ~950 pt screen was not verifiable from code.
- `AccountDeleteSheet` and the broadcast schedule sheet use `[.large]` with long content, graded B; on a 13-inch iPad they may still look half empty.
- Profile sub-screens inside the handshake/known-for/share sheets get `profileColumn()` (672 pt) but sit in ~580 pt form sheets on iPad, so the column never shows.

#### Shared problems

- 24 sheets here set raw detents; 17 of them `.medium` / `.height` / `.fraction` (all graded C), and two short forms use a bare `[.large]` (username, name prompt; also C). Only 6 presentations use `presentationDetentsFittingContentOnIPad` and 2 use `presentationSizingPageOnIPad`.
- Every centred-column screen (most B rows) has the Duo's fold running down the middle of its text and buttons in book posture. Only Auth, the FormShell / WizardShell / GroupedList / ListOfRows bottom bars, the Wallet / Help / Data-export CTAs and the chat placeholder step off the fold.
- The two-column layouts here (GroupedList, WideColumns: Settings, Wallet, Help, Edit profile) are iPad-only; on the open Duo they stay one column.
- The whole Profile family is held at 672 pt (`profileColumn()`), narrower than the 840 pt iPad column, so a 13-inch iPad is mostly empty space.
- Phone-sized horizontal carousels inside wide screens: portfolio, pinned posts, work rings, piece gallery, audience/inbox chip strips, payouts chips.
- Fixed-count grids: piece-editor attach tiles (4), emoji tray (8), broadcast media (3), AI prompt chips (2), receipt card stats (2).
- Large NavigationStack sheets (piece, circle, known for, share, handshake, Ask Pantopus, posts, your pieces) open as small form sheets on iPad, never page-sized, so they can't use the width.
- Two one-off modals skip the helpers: the step-up password overlay (no max width) and the profile photo viewer (a sheet where a full-screen viewer was meant).
- Chat details and Ask Pantopus would suit an iPad `.inspector` beside the content instead of covering it.

---

### Coverage: Features/{Shared, SupportTrains, Compose, ContentDetail, Gigs, Ballot, UniversalSearch, Notifications, Marketplace, MyBids, MyTasks, MyPosts, ShareIn, Listings, ListingOffers, Offers, TransactionReviews, ReviewSignups, _Internal} + Core + PantopusShare + PantopusWidgets — 882 Swift files (245 in the 19 feature folders, 628 in Core, 9 in the two extensions), all read or grepped; 158 screens listed.

Notes on reading the tables
- "push (Hub/You…)" = a route in a tab's NavigationStack; those get `.readableColumn()` from the tab root, so the phone layout sits in the 840 pt (iPad) / 672 pt (Duo) column. "Tasks sheet" / "Marketplace sheet" = the launch-cut Tasks and Marketplace surfaces (`TasksTabRoot`, `MarketplaceTabRoot`), opened as a plain `.sheet` from Pulse/Nearby; their routes get NO readable column.
- "A (iPad)" = two-column layout on an iPad window only; the Duo keeps the one column (B there).
- Sheet grades assume iPad behaviour (raw detents = half-empty or odd-height card); whether the open Duo shows sheets compact or as form sheets is not knowable from code (see Unsure).
- Lines are where the type (or the property/step body) is declared.

#### Shared (shells used across the app, and shared sheets)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Any list screen with tabs/chips/search (My bids, Notifications, Support Trains…) | ListOfRowsView | Shared/ListOfRows/ListOfRowsView.swift:30 | shell; pushed in a tab stack | CHANGED | B | rows one column across the column; tabs + empty state already keep clear of the Duo fold | rows as 2-col cards, or list left + opened item right |
| Settings-style grouped list | GroupedListView | Shared/GroupedList/GroupedListView.swift:17 | shell (Settings, Home settings) | OLD | A (iPad) | groups in 2 columns on iPad only; Duo one column | same 2 columns on the open Duo |
| Detail page scaffold (header, body, CTA) | ContentDetailShell | Shared/ContentDetail/ContentDetailShell.swift:34 | shell (Settings pages, Home items, profiles, post detail) | OLD | B | top bar spans window; body one phone column | header/summary left, body right |
| Form scaffold (Close/Save bar, sticky button) | FormShell | Shared/Form/FormShell.swift:36 | shell (composer, edit forms) | OLD | B | one column; bottom button capped at 560 pt on iPad, beside the Duo fold | fields in 2 columns; preview panel beside |
| Step-by-step wizard scaffold | WizardShell | Shared/Wizard/WizardShell.swift:20 | shell (gig/listing compose, start train, many others) | CHANGED | B | step in phone column; CTA capped on iPad + beside fold | step rail left, step centre, live summary right |
| Search screen scaffold (recent, typing, results) | SearchListShell | Shared/SearchList/SearchListShell.swift:31 | shell (Gig search, Train search, Chat/Mail search) | OLD | B | results one column | results left + preview of the selected result right |
| Map with draggable bottom list | MapListHybridShell | Shared/MapListHybrid/MapListHybridShell.swift:43 | shell (Tasks map) | OLD | B | iPad: map fills window, list sheet stays a bottom card in the column; Duo: map stops at the 672 pt column (side bands) | list panel left + map right, full window |
| Mail piece detail scaffold | MailItemDetailShell | Shared/MailItemDetail/MailItemDetailShell.swift:78 | shell (all Mailbox detail variants) | OLD | A (iPad) | iPad: piece + 340–380 pt side panel; Duo one column | same panel on the open Duo |
| Filter sheet (chips, sliders, Apply) | FilterSheetShell | Shared/FilterSheet/FilterSheetShell.swift:26 | sheet (Gigs, Businesses, Map, Explore, Discovery filters) | OLD | C | applies raw `[.medium, .large]` detents: half-empty sheet on iPad | fitted card (`presentationDetentsFittingContentOnIPad`) or popover from the filter button |
| Activity filter (status, sort, dates) | ActivityFilterSheet | Shared/ActivityFilterSheet/ActivityFilterSheet.swift:177 | sheet from My bids, My tasks, My posts, Offers | OLD | C | via FilterSheetShell: half-empty `.medium` sheet | popover from the filter button; or inspector beside the list |
| Switch identity (personal/business) | IdentitySwitcherSheet | Shared/Identity/IdentitySwitcherSheet.swift:44 | sheet from Identity center, `[.medium, .large]` | OLD | C | half-empty sheet on iPad | fitted card / popover |
| Home "+" create menu | FABSheet | Shared/ContentDetail/CTAs.swift:58 | sheet from Home dashboard FAB, `[.fraction(0.35), .medium]` | OLD | C | odd-height sheet on iPad | popover menu from the + button |
| Full-screen photo/video/PDF viewer | MediaViewerView | Shared/Media/MediaViewerView.swift:16 | cover from post photo grid (PostMediaComponents.swift:595), comment photos (PostThreadComponents.swift:293), `presentsPosts` host, chat, business reviews, profile pieces | OLD | B | fills screen, photo fits; nothing extra; Duo fold runs through the photo | filmstrip of all items down the side; on the Duo one item per half |
| In-app browser for a link in a post | PostLinkBrowser | Shared/Media/PostLinkText.swift:48 | sheet from linked text in a Pulse post | CHANGED | C | SFSafariViewController in a form-sheet: web page phone-sized on iPad | full-screen cover / page-sized sheet, or open beside the feed |
| In-app browser for a story's outlet | PostSourceBrowser | Shared/Media/PostSourceLink.swift:61 | sheet via `postSourceBrowser` from post source link | OLD | C | same form-sheet browser | full-screen / beside the feed |

Parts checked (not screens): Bodies (GridTabsBody, ArticleBody, BodyReactionsBody (CHANGED), KeyValueBody, MediaBody, StatsTabsBody), CTAs (ActionRowCTA, InlineReplyCTA, StickyBottomActionStub, FABCreateCTA button), headers (Business/PostAuthor/Profile/Wallet/HomeHero), PostThreadComponents (CHANGED), PostCommentBusinessParts (NEW), Feed components, FilterSheet controls, FormFieldGroup, Wizard blocks, IdentitySwitcherPillRow, ChainOfCustodyTimeline, AIElfStripView, AttachmentsRowView, MapListHybrid dots/grabber, PostMediaGridView, RefreshNotice, Sky icons, AddressSuggestions lists, MapGlobe cover (CHANGED, a style-change fade over a map).

#### SupportTrains

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Support Trains list (My trains / Nearby tabs) | SupportTrainsView | SupportTrains/SupportTrainsView.swift:13 | push (Hub, You); Tasks sheet | OLD | B | ListOfRows one column | 2-col train cards, or list + train page right |
| Search Support Trains | SupportTrainsSearchView | SupportTrains/Search/SupportTrainsSearchView.swift:14 | push (Hub, You, Tasks sheet) | OLD | B | SearchListShell one column | results left + train preview right |
| Support Train page | SupportTrainDetailView | SupportTrains/Detail/SupportTrainDetailView.swift:18 | push (Hub, You, Tasks sheet, deep link) | OLD | A (iPad) | iPad: train pane + updates/dates, slot grid; Duo one column | same two panes on the open Duo |
| Sign up for a slot — pick the date (step 1 of 5) | ReserveSlotSheet (dateStep) | SupportTrains/Reserve/ReserveSlotSheet.swift:163 | sheet from train page (fitted card on iPad) | OLD | B | fitted card; phone-sized | calendar + chosen slot side by side in a wider card |
| Sign up — how to help (2 of 5) | ReserveSlotSheet (modeStep) | SupportTrains/Reserve/ReserveSlotSheet.swift:192 | same sheet | OLD | B | fitted card | fine as card |
| Sign up — details (3 of 5) | ReserveSlotSheet (detailsStep) | SupportTrains/Reserve/ReserveSlotSheet.swift:238 | same sheet | OLD | B | fitted card | fine as card |
| Sign up — confirm (4 of 5) | ReserveSlotSheet (confirmStep) | SupportTrains/Reserve/ReserveSlotSheet.swift:295 | same sheet | OLD | B | fitted card | fine as card |
| Sign up — "Signed up!" (5 of 5) | ReserveSlotSheet (successStep) | SupportTrains/Reserve/ReserveSlotSheet.swift:324 | same sheet | OLD | B | fitted card | fine as card |
| Manage train (organizer controls) | ManageTrainView | SupportTrains/Manage/ManageTrainView.swift:32 | push (Hub, You, Tasks sheet) | OLD | A (iPad) | iPad 2 columns (setup/update vs dates/helpers); Duo one column | same 2 columns on the open Duo |
| Add / edit a train date | SlotEditorSheet | SupportTrains/Manage/Components/SlotEditorSheet.swift:15 | sheet from Manage (fitted card on iPad) | OLD | B | fitted card | fine as card |
| Close train and thank helpers | CloseTrainSheet (closeSheetOverlay) | SupportTrains/Manage/Components/CloseTrainSheet.swift:19 (overlay ManageTrainView.swift:790) | custom overlay over Manage | OLD | B | iPad: 540 pt centred card; Duo: bottom tray across the whole open screen | centred card on the Duo too |
| Drop-off address | ManageTrainAddressSheet | SupportTrains/Manage/Components/ManageTrainSetupSection.swift:144 | sheet from Manage (Form in NavigationStack) | OLD | B | plain form sheet | fitted card |
| Invite a helper (connections picker) | NewMessageView (invitePicker) | SupportTrains/Manage/ManageTrainView.swift:204 | sheet from Manage | OLD | B | phone picker in a form sheet | fine as sheet |
| Add a co-organizer (people picker) | NewMessageView (organizerPicker) | SupportTrains/Manage/ManageTrainView.swift:184 | sheet from Manage | OLD | B | phone picker in a form sheet | fine as sheet |
| Edit my sign-up | EditSignupFormView | SupportTrains/EditSignupFormView.swift:16 | push (Hub, You, Tasks sheet) | OLD | A (iPad) | FormShell + WideColumns on iPad; Duo one column | 2 columns on the Duo too |
| Start a train — who and why (step 1 of 4) | StartSupportTrainWhoAndWhyStep | SupportTrains/StartTrain/StartSupportTrainWizardView.swift:145 | push (Hub, You, Inbox, Tasks sheet); push inside Ask Pantopus sheet (no column) | OLD | A (iPad) | iPad: form + live train preview; Duo one column | form + preview on the open Duo |
| Start a train — what and when (2 of 4) | StartSupportTrainWhatAndWhenStep | SupportTrains/StartTrain/StartSupportTrainWizardView.swift:435 | wizard step | OLD | A (iPad) | as above | as above |
| Start a train — review and launch (3 of 4) | StartSupportTrainReviewStep | SupportTrains/StartTrain/StartSupportTrainWizardView.swift:616 | wizard step | OLD | A (iPad) | as above | as above |
| Start a train — launched (4 of 4) | StartSupportTrainSuccessStep | SupportTrains/StartTrain/StartSupportTrainWizardView.swift:868 | wizard step | OLD | B | centred 560 pt, no preview | train card preview beside the share actions |
| Train alerts (leave slot, mark delivered early, list nearby, errors) | `.alert` | SupportTrains/Detail/SupportTrainDetailView.swift:113; Manage/ManageTrainView.swift:135 | system alerts | OLD | B | system alert, adapts | — |

Parts checked: HelperDetailsCard, RecipientCard, SlotRow, TypeDatesCard, OrganizeSection/WindDownSection, OrganizerControlsSections, SendUpdateForm (inline section), StatCellRow, TrainContextStrip, StartTrain components (preview panel, recipient cards, step rail, chips, StartTrainWideStep), SupportTrainWhereSection, ClosingPreview (preview).

#### Compose

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Post a task — describe it (Magic) (step 1 of 4) | MagicDescribeStep | Compose/GigCompose/GigComposeMagic.swift:269 | push (Hub, You, Inbox, Tasks sheet) in WizardShell | OLD | B | phone column | description left, detected category + prompts right |
| Post a task — pick a category by hand (step 1 alt) | ManualPickerStep | Compose/GigCompose/GigComposeMagic.swift:772 | wizard step | OLD | B | fixed 2-col tiles, big tiles in the column | adaptive grid 3–4 across |
| Post a task — fill the gaps (when, where, details) (2 of 4) | FillGapsStep | Compose/GigCompose/GigComposeWizardView.swift:150 | wizard step | OLD | B | long single column of fields | form in 2 columns |
| Post a task — budget (3 of 4) | BudgetStep | Compose/GigCompose/GigComposeWizardView.swift:1313 | wizard step | OLD | B | phone column | price fields + benchmark side by side |
| Post a task — review (4 of 4) | ReviewStep | Compose/GigCompose/GigComposeWizardView.swift:1501 | wizard step | OLD | B | phone column | summary left, task card preview right |
| Task posted | SuccessStep | Compose/GigCompose/GigComposeWizardView.swift:1682 | wizard step | OLD | B | phone column | fine centred |
| Pick a category (sheet) | GigCategorySheet | Compose/GigCompose/GigComposePickerSheets.swift:805 | sheet `[.medium, .large]` | OLD | C | half-empty sheet; fixed 2-col tiles | fitted card / popover, grid 3–4 across |
| Pick a deadline (calendar) | GigDeadlineSheet | Compose/GigCompose/GigComposePickerSheets.swift:204 | sheet `[.large]` | OLD | B | tall form sheet; fixed 7-col calendar (fine) | popover calendar from the field |
| Cancellation policy | GigPolicySheet | Compose/GigCompose/GigComposePickerSheets.swift:476 | sheet `[.medium, .large]` | OLD | C | half-empty sheet | fitted card |
| Urgency | GigUrgencySheet | Compose/GigCompose/GigComposePickerSheets.swift:557 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card / popover |
| Tags | GigTagsSheet | Compose/GigCompose/GigComposePickerSheets.swift:653 | sheet `[.medium, .large]` | OLD | C | half-empty sheet | fitted card |
| When | GigWhenSheet | Compose/GigCompose/GigComposePickerSheets.swift:944 | sheet `[.medium, .large]` | OLD | C | half-empty sheet | fitted card / popover |
| Where | GigWhereSheet | Compose/GigCompose/GigComposePickerSheets.swift:1027 | sheet `[.medium, .large]` | OLD | C | half-empty sheet | fitted card with map beside list |
| Effort | GigEffortSheet | Compose/GigCompose/GigComposePickerSheets.swift:1131 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card / popover |
| Add task photos (system Photos picker) | `.photosPicker` | Compose/GigCompose/GigComposeWizardView.swift:182; GigComposeMagic.swift:283 | system picker | OLD | B | system, adapts | — |
| Sell an item — take photos (camera step) | ListingComposeCameraStep | Compose/ListingCompose/ListingComposePhotoStep.swift:25 | push (Hub, You, Marketplace sheet, Tasks sheet) in WizardShell | OLD | B | phone column | capture tray + angle checklist side by side |
| Sell — arrange photos | ListingComposePhotoGridEditor | Compose/ListingCompose/ListingComposePhotoStep.swift:189 | wizard step | OLD | B | phone column | larger adaptive photo grid |
| Camera (system, listing photos) | SystemCameraPicker | Compose/ListingCompose/ListingComposePhotoStep.swift:72 | cover | OLD | B | system camera, full screen | — |
| Add listing photos (system Photos picker) | `.photosPicker` | Compose/ListingCompose/ListingComposePhotoStep.swift:101, :226; SuggestionsBanner.swift:38 | system picker | OLD | B | system, adapts | — |
| Analyzing your photos… | ListingComposeAnalyzingBlock | Compose/ListingCompose/ListingComposeWizardView.swift:168 | wizard state | OLD | B | centred block | fine |
| Snap review — AI suggestions (title, price, condition, pickup) | ListingComposeSnapReviewStep | Compose/ListingCompose/SuggestionsBanner.swift:15 | wizard step | OLD | B | photos strip over long column | photos left, suggested fields right |
| Title and category | ListingComposeTitleCategoryStep | Compose/ListingCompose/ListingComposeFormSteps.swift:10 | wizard step | OLD | B | phone column | categories as grid |
| Condition and description | ListingComposeConditionDescriptionStep | Compose/ListingCompose/ListingComposeFormSteps.swift:120 | wizard step | OLD | B | phone column | condition + description side by side |
| Price and delivery | ListingComposePriceStep | Compose/ListingCompose/ListingComposeFormSteps.swift:246 | wizard step | OLD | B | phone column | 2 columns |
| Location | ListingComposeLocationStep | Compose/ListingCompose/ListingComposeFormSteps.swift:404 | wizard step | OLD | B | phone column | options beside a map |
| Review listing | ListingComposeReviewStep | Compose/ListingCompose/ListingComposeReviewStep.swift:10 | wizard step | OLD | B | phone column | summary beside listing card preview |
| Listed! | ListingComposeSuccessStep | Compose/ListingCompose/ListingComposeReviewStep.swift:71 | wizard step | OLD | B | phone column | fine centred |
| Edit listing — loading | ListingComposeLoadingBlock | Compose/ListingCompose/ListingComposeWizardView.swift:196 | wizard state (edit mode) | OLD | B | centred | fine |
| New post — composer flow (container, Moment/Post bar on top) | PulseComposeFlowView | Compose/PulseCompose/PulseComposeFlowView.swift:127 | push (Pulse, Hub, You, Inbox); covers with column from Root "+", Feed, Repost, Profile, Gig share, ShareIn, Sky share; push in Ask Pantopus sheet (no column) | CHANGED | B | phone column | see steps below |
| New post — where to post (audience) | PulsePostTargetPickerView | Compose/PulseCompose/PulsePostTargetPickerView.swift:15 | composer step 1 (FormShell) | OLD | B | phone column | targets as cards 2-across |
| New post — what kind of post | PulsePostPurposePickerView | Compose/PulseCompose/PulsePostPurposePickerView.swift:12 | composer step 2 (FormShell) | OLD | B | fixed 2-col tiles | grid 3–4 across |
| New post — write it | PulseComposeView (+PulseComposeContent) | Compose/PulseCompose/PulseComposeView.swift:18 (PulseComposeContent.swift:276) | composer step 3 (FormShell) | OLD | B | editor in phone column | editor left + live post preview right |
| Edit post — loading / couldn't load | PulseComposePrefillSkeleton / PulseComposePrefillError | Compose/PulseCompose/PulseComposeView.swift:453, :474 | composer state | OLD | B | centred | fine |
| Add a location to the post | PlacePickerSheet | Compose/PlacePicker/PlacePickerSheet.swift:22 | sheet `[.medium, .large]` from composer; also Moments post, Beacon broadcast | OLD | C | half-empty sheet on iPad | fitted card or popover; nearby list beside a map |
| Camera (system, post photos) | SystemCameraPicker | Compose/PulseCompose/PulseComposeView.swift:137 | cover | OLD | B | system | — |
| Photo / PDF pickers (system) | PulseSystemPickers (PHPicker, UIDocumentPicker); PulseMediaPicker | Compose/PulseCompose/PulseMediaPicker.swift:8, :161 | UIKit present from composer; PulseMediaPicker from chat | OLD | B | system | — |
| Earlier post opened over the composer ("Before you ask") | PulsePostDetailView in NavigationStack | Compose/PulseCompose/PulseComposeView.swift:130 | plain sheet | OLD | B | form sheet on iPad; no readable column where the sheet fills (Duo) | fitted page sheet with column, or side panel beside the draft |
| Made-up name setup over the composer | PenNameSetupView (owned elsewhere) | Compose/PulseCompose/PulseComposeViewModel+PenName.swift:141 | plain sheet | OLD | B | phone form in a sheet | fitted card |
| Composer alerts ("Before you post", discard, remove photo) | `.alert` / `.confirmationDialog` | PulseComposeView.swift:113, :286; PulseComposeFlowView.swift:234; ListingComposeWizardView.swift:77 | system | CHANGED | B | system | — |

Parts checked: ComposeIdentityChip, Magic cards/rows/banners, module field groups, photo slots, GigDraftQueue, ListingPhotoThumbnail, SuggestionsBanner fields, PulseComposeAssistCard, PulseSkyPlaceLine, PickerSheetScaffold.

#### ContentDetail

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Task (gig) page | GigDetailView on TransactionalDetailShell | ContentDetail/GigDetailView.swift:19 (shell TransactionalDetailShell.swift:45) | push (Hub, You, Tasks sheet) | OLD | B | 280 pt cover photo across the column; Bid/Pay dock capped on iPad but crosses the Duo fold | photos + summary left, bids/questions/actions right |
| Listing page | ListingDetailView | ContentDetail/ListingDetailView.swift:12 | push (Hub, You, Marketplace sheet, Tasks sheet) | OLD | B | same shell: banner photo, one column | photo gallery left, price/seller/actions right |
| Invoice / payment request page | InvoiceDetailView | ContentDetail/InvoiceDetailView.swift:17 | push (Hub, Inbox) | CHANGED | B | one column | line items left, pay/summary right |
| Invoice opened as a sheet | `invoiceSheet` → InvoiceDetailView | ContentDetail/InvoiceSheet.swift:16 | sheet from chat money cards, invitee booking, My bookings | NEW | B | form sheet on iPad; no column where the sheet fills (Duo) | page-sized sheet with the column, or side panel |
| Add a tip before paying (invoice) | InvoiceTipSheet | ContentDetail/InvoiceTipSheet.swift:14 | sheet `[.large]` from invoice | NEW | B | tall sheet for 4 buttons; fixed 2-col grid (fine) | fitted card |
| Delivery proof — photos and note | DeliveryProofSheetView | ContentDetail/DeliveryProofSheet.swift:65 | sheet `[.large]` from task page | OLD | B | fixed 3-col photo grid in tall sheet | fitted card; adaptive photo grid |
| Delivery proof — sent | DeliveryProofSheetView (submittedState) | ContentDetail/DeliveryProofSheet.swift:357 | same sheet, `[.medium]` | OLD | C | half-empty sheet | fitted card |
| Tip the helper (task) | GigDetailView.tipSheet | ContentDetail/GigDetailView.swift:610 | sheet `.height(410)` | OLD | C | fixed-height sheet | fitted card |
| Refunds and hold releases | GigRefundView | ContentDetail/GigRefundView.swift:3 | plain sheet (Form) from task page | OLD | B | system form sheet | fine |
| Payment authorization | GigAssignedAuthorizationView | ContentDetail/GigAssignedAuthorizationView.swift:3 | plain sheet (Form) | OLD | B | system form sheet | fitted card |
| Task action status (stop/recovery) | GigStopView | ContentDetail/GigStopView.swift:3 | plain sheet (Form) | OLD | B | system form sheet | fitted card |
| Share task to the feed | PulseComposeFlowView | ContentDetail/GigDetailView.swift:236 | cover with readable column | OLD | B | composer in column | editor + preview |
| Counter-offer a bid | GigCounterSheet | ContentDetail/GigLifecycleSections.swift:701 | sheet `.height(380)` | OLD | C | fixed-height sheet | fitted card / popover |
| Report the task | GigReportSheet | ContentDetail/GigLifecycleSections.swift:805 | sheet `[.medium, .large]` | OLD | C | half-empty sheet | fitted card |
| Report a no-show | GigNoShowSheet | ContentDetail/GigLifecycleSections.swift:1070 | sheet `.height(320)` | OLD | C | fixed-height sheet | fitted card |
| Reschedule | GigRescheduleSheet | ContentDetail/GigLifecycleSections.swift:982 | sheet `.height(360)` | OLD | C | fixed-height sheet | fitted card |
| Running late | GigRunningLateSheet | ContentDetail/GigLifecycleSections.swift:1722 | sheet `.height(340)` | OLD | C | fixed-height sheet | fitted card |
| Request a change order | GigChangeOrderSheet | ContentDetail/GigLifecycleSections.swift:1501 | sheet `[.medium, .large]` | OLD | C | half-empty sheet; fixed 2-col type grid | fitted card; form 2 columns |
| Full-screen location map | ContentDetailLocationMapView.expandedMap | ContentDetail/ContentDetailLocationMapView.swift:77 | cover from the map card | OLD | B | full-screen map, Close top-left; nothing else | map + place/route panel |
| Make an offer (listing) | MakeOfferSheet | ContentDetail/ListingDetailView.swift:319 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card |
| Your offer (withdraw / accept counter) | ListingDetailView.myOfferSheet | ContentDetail/ListingDetailView.swift:211 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card |
| Share listing / share paid invoice | SystemShareSheet in `.sheet` | ContentDetail/ListingDetailView.swift:82; InvoiceDetailView.swift:66 | plain sheet | CHANGED | C | share list in a big form sheet on iPad | `ShareLink` / popover from the Share button (as the task page's live-status share does, GigDetailView.swift:501) |
| Task/invoice dialogs (reject bid, withdraw counter, mark complete, decline request, refund, questions, bid) | `.confirmationDialog` | GigDetailView.swift:189–217; InvoiceDetailView.swift:68; GigRefundView.swift:32; GigStopView.swift:30; GigQuestionsSection.swift:34; GigViewerBidPanel.swift:36, :54 | system | OLD | B | system, adapts | — |

Parts checked: GigOwnerBidsPanel, GigActiveTaskPanel, GigViewerBidPanel, GigFulfillmentPanel, GigQuestionsSection, GigReviewSection, GigPaymentCard, GigChangesCard, InvoiceAdultAskCard, inline location map card, sample data. GigCancelSheet (GigLifecycleSections.swift:873) is presented nowhere (see Unsure).

#### Gigs

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Tasks feed (list) | GigsFeedView | Gigs/GigsFeedView.swift:17 | push (Hub, You); root of Tasks sheet (launch cut) | OLD | B | one column of task rows under 6 chip rows; in the Tasks sheet: whole section in an iPad form sheet | list left + task page right; or 2-col cards |
| Tasks feed — browse rails | GigsBrowseSectionsView | Gigs/GigsBrowseSections.swift:14 | segment page of feed | OLD | B | phone-sized 240 pt horizontal rails | rails become grids 3–4 across |
| Tasks feed — nothing nearby / couldn't load | GigsFeedView emptyFrame / errorFrame | Gigs/GigsFeedView.swift:513, :664 | feed state | OLD | B | centred button sits on the half-folded Duo's crease | `centeredClearOfFold` |
| Tasks map | TasksMapView | Gigs/TasksMap/TasksMapView.swift:22 | push from feed's map switch (Hub, You, Tasks sheet) | OLD | B | MapListHybridShell: rail of 240 pt cards in a bottom card | task list panel left + map right |
| Filter tasks | GigFilterSheet | Gigs/GigFilterSheet.swift:644 | sheet from feed and map | OLD | C | FilterSheetShell raw detents | popover / inspector beside the feed |
| Saved searches | GigSavedSearchesSheet | Gigs/GigSavedSearchesSheet.swift:14 | sheet over the filter sheet `[.medium, .large]` | OLD | C | half-empty sheet stacked on a sheet | section inside the filter popover |
| Search tasks | GigSearchView | Gigs/Search/GigSearchView.swift:14 | push (Hub, You, Tasks sheet) | OLD | B | SearchListShell one column | results left + task preview right |
| Quick post a task (V1 form) | PostGigV1View | Gigs/QuickPost/PostGigV1View.swift:16 | push (Hub, You, Tasks sheet) | OLD | B | FormShell; fixed 4-col photo grid | form 2 columns |
| Quick post — loading / start from empty / couldn't load | PostGigV1LoadingView / PostGigV1EmptyView / PostGigV1FatalErrorView | Gigs/QuickPost/PostGigV1SupportViews.swift:516, :539, :574 | form states | OLD | B | centred states | fine |
| Add photos (system Photos picker) | `.photosPicker` | Gigs/QuickPost/PostGigV1View.swift:138 | system | OLD | B | system | — |

Parts checked: GigRow, SupportTrainFeedRow, filter/view-mode buttons, chips, GigRailCard, GigClusterChip, GigsBrowseSkeleton, GigsCategoryChipRow, TaskRailCard, PaginationDots, PostGigV1 field views.

#### Ballot

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Your governments (animated stack of who governs your address) | BallotGovernmentsView | Ballot/BallotGovernmentsView.swift:21 | sheet `[.large]` from Place dashboard, Place preview, Civic detail, Today detail | OLD | B | tall form sheet, phone stack | governments as a grid of cards 2–3 across |

Parts checked: BallotCardView (CHANGED; card inside Place), BallotSeasonBlock, BallotLiveCountView, BallotTimelineView, BallotStackView, BallotTodayCard, BallotGlyph/BallotTile, BallotStory.

#### UniversalSearch

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Search everything — All tab (with Items nearby strip) | UniversalSearchView | UniversalSearch/UniversalSearchView.swift:19 | push (Hub, You) | CHANGED | B | header spans window; results one column | result groups in 2 columns, or list + preview |
| Search — Tasks / People / Beacons / Businesses / Homes tab pages | UniversalSearchView (tabStrip) | UniversalSearch/UniversalSearchView.swift:19 | segment pages | CHANGED | B | one column | grid of result cards |
| Search — Items tab page | UniversalSearchItemList | UniversalSearch/UniversalSearchItemViews.swift:169 | segment page | NEW | B | single-column list of items | adaptive grid of item cards 3–4 across |

Parts checked: UniversalSearchItemStrip (NEW), section header, results card, row, notice, browse-nearby card.

#### Notifications

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Notifications (All / Unread / Read, zone strip) | NotificationsView | Notifications/NotificationsView.swift:13 | push (Hub, personal and business variants) | CHANGED | B | ListOfRows one column | list left + the opened item right |
| Cancel job? / delete notification | `.alert` / `.confirmationDialog` | Notifications/NoticeActions.swift:196; NotificationsView.swift:42 | system | NEW | B | system | — |

Parts checked: NotificationsZoneStrip, NoticeActionsChrome toast.

#### Marketplace

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Marketplace (listings grid) | MarketplaceView | Marketplace/MarketplaceView.swift:12 | push (Hub, You); root of Marketplace sheet (launch cut) | OLD | B | fixed 2-col grid, 104 pt photos stretched to ~400 pt wide | adaptive grid 3–5 across; map beside |

Parts checked: chrome skeleton, radius hint, ListingCard, ListingImage, skeleton card.

#### MyBids

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My bids (Active / Accepted / Rejected / Done) | MyBidsView | MyBids/MyBidsView.swift:16 | push (Hub, You) | OLD | B | ListOfRows one column | list left + task page right |
| Withdraw bid (pick a reason) | WithdrawBidSheet | MyBids/MyBidsView.swift:94 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card |
| Place / update a bid | EditBidSheetView | MyBids/EditBidSheetView.swift:100 | sheet `[.large]` from My bids and the task page | OLD | B | tall form sheet | fitted card |
| Leave a review (task) | LeaveReviewSheetView | MyBids/LeaveReviewSheetView.swift:50 | sheet `[.medium, .large]` from My bids and the task page | OLD | C | half-empty sheet | fitted card |

#### MyTasks

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My tasks (Open / Active / Done / Closed, Rebook rail on top) | MyTasksView | MyTasks/MyTasksView.swift:15 | push (Hub, You, Tasks sheet) | OLD | B | ListOfRows one column; Rebook rail phone-sized | list left + task page right; rail as grid |

Parts checked: RebookRailView.

#### MyPosts

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My posts (Active / Archived / Saved / Reposts / Made-up name) | MyPostsView | MyPosts/MyPostsView.swift:20 | push (Hub, You, Pulse) | OLD | B | Pulse cards one column | 2-col card grid |
| Post actions / delete post | `.confirmationDialog` / `.alert` | MyPosts/MyPostsView.swift:70, :129 | system | OLD | B | system | — |

#### ShareIn

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Opening what you shared… / couldn't open | ShareInCover.reading | ShareIn/ShareInCoordinator.swift:290 | cover over the tabs (readable column) | CHANGED | B | centred Cancel sits on the half-folded Duo's crease | `centeredClearOfFold` |
| Shared photos into a new post | ShareInCover → PulseComposeFlowView | ShareIn/ShareInCoordinator.swift:259 | same cover | CHANGED | B | composer in column | editor + preview |
| Send in a chat (pick a chat, then the chat) | ShareInChatFlow | ShareIn/ShareInChatFlow.swift:15 | same cover; also from Sky share preview | OLD | B | NewMessageView then ChatConversationView in the column | picker left + chat right |
| Share with a plan (plan picker) | ShareInPlanFlow.picker | ShareIn/ShareInPlanFlow.swift:39 | same cover | OLD | C | own Cancel bar without `topBarSpansWindow`: Cancel floats mid-screen on iPad | bar across the window; plans as cards |
| Invite someone (share sheet from the chat picker) | SystemSheetRequest .share | ShareIn/ShareInChatFlow.swift:51 | plain sheet | OLD | C | share list in a big form sheet | popover from the invite button |

Parts checked: ShareInCardPhotoNote, ShareInLanding (modifier).

#### Listings

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My listings (Active / Sold / Drafts) | MyListingsView | Listings/MyListingsView.swift:13 | push (Hub, You) | OLD | B | ListOfRows one column | listing cards grid; or list + listing right |

#### ListingOffers

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Offers on my listing | ListingOffersView | ListingOffers/ListingOffersView.swift:15 | push (Hub, You, Marketplace sheet, Tasks sheet) | OLD | B | ListOfRows one column | listing summary left, offers right |
| Counter-offer | CounterOfferSheet | ListingOffers/ListingOffersView.swift:86 | sheet `[.medium]` | OLD | C | half-empty sheet | fitted card |
| Decline offer | `.confirmationDialog` | ListingOffers/ListingOffersView.swift:46 | system | OLD | B | system | — |

#### Offers

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| My offers (Received / Sent) | OffersView | Offers/OffersView.swift:18 | push (Hub, You) | OLD | B | ListOfRows one column | list left + listing right |
| Accept / decline / withdraw offer | `.confirmationDialog` | Offers/OffersView.swift:39, :53, :67 | system | OLD | B | system | — |

#### TransactionReviews

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Review the buyer / seller | TransactionReviewSheetView | TransactionReviews/TransactionReviewSheetView.swift:89 | sheet `[.medium, .large]` from Offers on my listing | OLD | C | half-empty sheet | fitted card |
| Review sent | TxnReviewSubmittedView | TransactionReviews/TransactionReviewSheetView.swift:385 | same sheet | OLD | C | half-empty sheet | fitted card |

Parts checked: ReceivedReviewsSection (a section inside the public profile), CriterionRow, row views.

#### ReviewSignups

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Review sign-ups | ReviewSignupsView | ReviewSignups/ReviewSignupsView.swift:13 | push (Hub, You) | OLD | B | ListOfRows one column | list left + sign-up detail right |

#### _Internal (debug builds only)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Design tokens gallery | TokenGalleryView | _Internal/TokenGalleryView.swift:35 | DEBUG sheet from Hub (5 taps top-left) | OLD | B | system List in a sheet | fine (debug) |
| Icon gallery | IconGalleryView | _Internal/IconGalleryView.swift:14 | push from tokens gallery | OLD | C | fixed 4-col grid stretches | adaptive grid |
| Component gallery | ComponentGalleryView | _Internal/ComponentGalleryView.swift:14 | push from tokens gallery | OLD | B | phone column | fine (debug) |
| Map + list shell preview | MapListHybridPreviewHost | Shared/MapListHybrid/MapListHybridPreview.swift:21 | push from tokens gallery | OLD | B | phone map + sheet | fine (debug) |

#### Core (screens and sheets presented from Core)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Pantopus is locked (Face ID, Retry, Sign out) | AppLockOverlay | Core/Security/AppSecurity.swift:601 | own UIWindow above everything | CHANGED | C | centred column; Retry/Sign out sit on the half-folded Duo's crease | `centeredClearOfFold` / keep to one page |
| App-switcher privacy cover | AppSwitcherPrivacyOverlay / PrivacyCover | Core/Security/AppSecurity.swift:566, :579 | own UIWindow | CHANGED | B | centred text only | fine |
| Screen-recording privacy cover | SecurityPrivacyOverlay | Core/Security/AppSecurity.swift:550 | overlay | CHANGED | B | centred text only | fine |
| "Confirm it's you" gate on sensitive screens (Payments, Devices, Access codes…) | SensitiveScreenGuard | Core/Security/SensitiveScreenGuard.swift:26 | cover over the screen's content | CHANGED | C | centred Try again on the Duo crease | `centeredClearOfFold` |
| Share sheet (system activity view) | SystemShareSheet | Core/Design/Components/SystemSheets.swift:95 | plain `.sheet` from ~27 features | CHANGED | C | share list in a big form sheet on iPad, not anchored | `ShareLink` / popover from the Share button |
| Find people (contacts, then invite share) | FindPeopleSheetModifier | Core/Design/Components/SystemSheets.swift:331 | two chained sheets from Hub/You | CHANGED | C | contact picker sheet, then the unanchored share sheet | contacts picker, then popover share |
| Contacts picker (system) | ContactPickerSheet | Core/Design/Components/SystemSheets.swift:252 | sheet (Holiday cards, Find people) | CHANGED | B | system | — |
| Mail composer (system) | MailComposeSheet | Core/Design/Components/SystemSheets.swift:192 | sheet via SystemSheetRequest.mail (Hub, You, card table) | CHANGED | B | system | — |
| No email app found (copy address) | EmailFallbackAlert | Core/Design/Components/SystemSheets.swift:120 | alert (Data export, Help) | CHANGED | B | system | — |
| Camera (system) | SystemCameraPicker | Core/Design/Components/SystemCameraPicker.swift:13 | cover from composer, listing, chat, unboxing, catalog import, bill check | OLD | B | system camera | — |
| Card payment (Stripe PaymentSheet) | PaymentSheetPresenter / CheckoutCoordinator | Core/Payments/PaymentSheetPresenter.swift:113; CheckoutCoordinator.swift:119 | UIKit present (Stripe SDK) | CHANGED | B | Stripe's own sheet | — |
| Stripe payouts onboarding / dashboard | ConnectWebPresenter | Core/Payments/ConnectWebPresenter.swift:26 | SFSafariViewController present | CHANGED | B | system browser | — |

Core parts the brief named (checked; not screens, not counted):
- ToastView (Core/Design/Components/Toast.swift:58): bottom overlay inside each screen; no max width, so a long message can run the whole column/window. Better: cap ~480 pt, keep clear of the Duo fold.
- KeyFactsPanel (KeyFactsPanel.swift:30): key/value card in Mailbox item detail; one column of rows. Fine; 2 columns on wide.
- PaperStack (PaperStack.swift:20): tilted paper hero in Records mail detail; scales with width, fine.
- OcrFactsList (OcrFactsList.swift:90): facts card in Unboxing; fine.
- CameraScanner (CameraScanner.swift:32): viewfinder drawn inside Unboxing and the Wi-Fi QR scanner sheet; fixed 208 pt tall and stretched full width (letterbox on iPad); AVCaptureVideoPreviewLayer has no rotation handling, so the preview is sideways on an iPad held landscape. Better: rotation coordinator; taller viewfinder beside the filmstrip on wide screens.
- Also checked: EnvelopeOcrBox, OfflineBanner, ItemZoomTransition (open-from-card transition), ViewerPicker (+Harness preview), SlotCalendar, BizBannerHeader, EmergencyCardPDF (PDF render), MapPreview, GalleryStrip, ReadableColumn/WideLayout/SheetFitsContent/CenteredClearOfFold (adaptation layer).

#### PantopusShare and PantopusWidgets (extensions)

| Screen (what the user sees, plain words) | Type name | File:line | How reached | Age | Grade | Problem on Duo/iPad | Better big-screen design |
|---|---|---|---|---|---|---|---|
| Share to Pantopus picker ("Sharing as …", a card per destination) | SharePicker | PantopusShare/SharePicker.swift:23 | system share sheet extension (ShareViewController.swift:29) | OLD | B | cards capped at 96 pt in one centred row | bigger preview cards / 2 rows in the iPad's form sheet |
| Share extension — not signed in ("Open Pantopus") | SharePicker.message | PantopusShare/SharePicker.swift:38 | extension state | OLD | B | centred message | fine |
| Share extension — "Open Pantopus to finish" | SharePicker.message | PantopusShare/SharePicker.swift:43 | extension state | OLD | B | centred message | fine |
| Today at your address widget (small, medium, Lock Screen rect/inline) | TodayWidget | PantopusWidgets/TodayWidget.swift:18 | Home/Lock Screen | OLD | B | no `.systemLarge`/`.systemExtraLarge`: iPad (and the open Duo's home screen) sizes not offered | add large (hourly + headlines) and extra-large |
| Postcards widget (small, medium; only while on) | PostcardWidget | PantopusWidgets/PostcardWidget.swift:56 | Home Screen | CHANGED | B | no large/extra-large | add large (2–4 postcards) |
| Tasks near me widget (small, medium; only while open gigs on) | TasksNearMeWidget | PantopusWidgets/TasksNearMeWidget.swift:17 | Home Screen | OLD | B | no large/extra-large | add large (6 rows) / extra-large with map |
| Task Live Activity (Lock Screen + Dynamic Island) | GigActivityWidget | PantopusWidgets/GigActivityWidget.swift:16 | ActivityKit | OLD | B | no iPad-specific layout | — |
| Posting Live Activity (upload progress) | PostingActivityWidget | PantopusWidgets/PostingActivityWidget.swift:19 | ActivityKit | OLD | B | no iPad-specific layout | — |

#### Unsure
- GigCancelSheet (ContentDetail/GigLifecycleSections.swift:873) is never presented (dead code?); not counted.
- Tab pages of list screens (My bids, My tasks, My posts, Offers, My listings, Notifications, Support Trains) are the same ListOfRows body with different rows; folded into one row each. Universal search tab pages are listed.
- Sheets on the open Duo: if the open inner screen is regular width, plain sheets become form sheets as on iPad; if compact, they fill the screen with no readable column (InvoiceSheet, earlier-post sheet, Tasks/Marketplace sheets, Ask Pantopus pushes). Can't tell from code.
- Views owned by other areas that appear inside my flows (NewMessageView, ChatConversationView, PenNameSetupView, PulsePostDetailView, ReinventedPostLayersSurfaces) are graded only as presented here.
- System alerts/confirmation dialogs are listed as one row per screen group (system adapts them).
- MapGlobeCover (Shared/Map/MapGlobe.swift:117) is a fade drawn over a map while its style changes, not a screen; not counted.
- Live Activities on iPad depend on OS availability; no iPad layout either way.

#### Shared problems
- 26 distinct sheets in this area use raw detents (`.medium`, `.height(320–410)`, `.fraction(0.35)`, `[.medium, .large]`): 7 gig-compose pickers, 6 gig lifecycle sheets + tip + delivery-sent, both listing offer sheets, withdraw/review/counter/transaction-review sheets, place picker, saved searches, identity switcher, Home "+" menu, and FilterSheetShell (every filter sheet app-wide). Only Support Trains uses `presentationDetentsFittingContentOnIPad`.
- Only Support Trains (detail, manage, edit sign-up, start wizard) and the two shells GroupedListView/MailItemDetailShell use the big screen; everything else is the phone layout in the column.
- All two-column layouts here are iPad-only (`WideLayout.isPad`); the open Duo gets one column everywhere in this area.
- Tasks and Marketplace (launch cuts) open as a plain `.sheet` from Pulse/Nearby: whole sections squeezed into an iPad form sheet, and their routes (TasksTabRoot, MarketplaceTabRoot) add no readable column.
- Ask Pantopus pushes the composer and the Start-a-train wizard without `.readableColumn()`.
- SystemShareSheet is always shown in a plain `.sheet` (~27 features): a big unanchored form sheet on iPad; GigDetailView's `ShareLink` is the right pattern.
- Links in posts open SFSafariViewController in a form sheet (PostLinkBrowser, PostSourceBrowser): phone-sized web pages on iPad.
- Custom centred states don't use `centeredClearOfFold`: App lock, Sensitive-screen gate, ShareIn reading state, Gigs feed empty/error: buttons sit on the half-folded Duo's crease.
- TransactionalDetailShell's Bid/Pay/Message dock (Task, Listing, Invoice pages) is capped on iPad but has no `besideFold()`, so it spans the Duo's hinge; the 280 pt cover photo is a wide banner crop in the column.
- Fixed-count grids: Marketplace 2, Icon gallery 4, quick-post photos 4, delivery proof 3, change order 2, post purpose 2, manual category 2, category sheet 2, invoice tip 2.
- Composers and forms (post, task, listing, quick post) never show a live preview beside the editor on wide screens.
- Widgets offer only small/medium (+ Lock Screen accessory for Today): no `.systemLarge` or `.systemExtraLarge`, so iPad widget sizes are not handled.
- CameraScanner preview has no rotation handling (sideways in iPad landscape) and a fixed 208 pt viewfinder.
