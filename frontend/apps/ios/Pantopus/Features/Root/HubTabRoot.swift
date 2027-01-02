//
//  HubTabRoot.swift
//  Pantopus
//
//  Navigation stack for the Hub tab.
//
// swiftlint:disable cyclomatic_complexity function_body_length type_body_length file_length enum_case_associated_values_count

import SwiftUI
import UIKit

/// Typed routes within the Hub tab's NavigationStack.
public enum HubRoute: Hashable {
    case myHomes
    case myClaims
    case claimStatus(claimId: String)
    case mailItemDetail(mailId: String)
    /// T6.5e (P19.5) Mailbox Vault — saved mail list. Personal pillar.
    case mailboxVault
    case addHome
    /// Add Home with its address search started from a saved address
    /// ("Set up a Home" after saving a place privately).
    case addHomeAt(address: String)
    case joinHome(homeId: String)
    /// A12.1 — "Find or Add Home" discovery. Search public-preview
    /// homes, start a claim on one, add a missing address, or paste an
    /// invite code. Mirrors RN `src/app/homes/find.tsx`.
    case findHome
    case claimOwnership(homeId: String)
    /// Residency-verification variant of the evidence flow. Sends
    /// `claim_type: 'resident'` and offers the lease / utility-bill /
    /// tax-bill document set (RN
    /// `homes/[id]/claim-owner/evidence.tsx?verificationType=residency`).
    case verifyResidency(homeId: String)
    case residencyStatus(homeId: String)
    /// A12.5 / A12.6 — Verify landlord wizard. Pushed when the
    /// dashboard's ownership claim resolves to the "verify via
    /// landlord" branch (rental detected, owner-claim path not
    /// applicable) or from a `pantopus://homes/:id/verify-landlord`
    /// deep link.
    case verifyLandlord(homeId: String)
    /// A12.7 — Sibling postcard verification status screen. Pushed
    /// when the verify-landlord wizard's submit succeeds, or directly
    /// from `pantopus://homes/:id/verify-postcard` for users who want
    /// to track their postcard later.
    case postcardVerification(homeId: String)
    case homeDashboard(homeId: String)
    /// The Home's record page ("Your home's record"), from the Home profile or
    /// the `/homes/:id/record` link.
    case homeRecord(homeId: String)
    /// "Tax appeal" for a Home of theirs; their default one without an id.
    case taxAppeal(homeId: String?)
    /// Pets sub-screen for a specific home (T5.2.1).
    case homePets(homeId: String)
    /// Emergency info sub-screen for a specific home (T6.4b / P17).
    case homeEmergency(homeId: String)
    /// Add Emergency Info form (P2.8) — single-page editor backed by
    /// `AddEmergencyInfoFormView`.
    case addEmergencyInfo(homeId: String)
    /// Emergency item detail (P2.8) — read-only summary backed by
    /// `EmergencyInfoDetailView`.
    case emergencyItem(homeId: String, emergencyId: String)
    /// Documents sub-screen for a specific home (T6.4b / P17).
    case homeDocs(homeId: String)
    /// P2.10 — Upload document form for a home.
    case uploadDocument(homeId: String)
    /// P2.10 — Document detail (preview + metadata + footer actions).
    case documentDetail(homeId: String, documentId: String)
    /// P4.5 — Document Search surface (search across title / tags /
    /// category) for a home's vault.
    case documentSearch(homeId: String)
    /// Packages list for a home (T6.3d / P14).
    case homePackages(homeId: String)
    /// Package detail (read-mostly summary with mark-picked-up).
    case packageDetail(homeId: String, packageId: String)
    /// Log-a-package sheet target.
    case logPackage(homeId: String)
    /// Household tasks (per-home chore list) for a specific home
    /// (T6.3c / P11). Distinct from `.myBids` / `.myTasks` (the gig
    /// surfaces in the You tab).
    case homeTasks(homeId: String)
    case householdTaskDetail(homeId: String, taskId: String)
    /// P2.4 — Add a new household task. Reached from the household
    /// tasks list FAB.
    case addHouseholdTask(homeId: String)
    /// P2.4 — Edit an existing household task. Reached from the
    /// "Edit recurring" overflow action on a Recurring row.
    case editHouseholdTask(homeId: String, taskId: String, focusDueDate: Bool = false)
    /// Maintenance sub-screen for a specific home (T6.3b / P10).
    case homeMaintenance(homeId: String)
    /// Per-home **issue tracker** (`HomeIssue`). A different backend
    /// collection from `.homeMaintenance` (maintenance tasks) — this is
    /// the surface RN calls "Maintenance" (`homes/[id]/maintenance.tsx`).
    case homeIssues(homeId: String)
    /// P2.9 — Log a maintenance entry. Pushed from the Maintenance list
    /// FAB; on success the host pops back and refreshes the list.
    case logMaintenance(homeId: String)
    /// P2.9 — Maintenance detail for a specific task. Pushed from a
    /// per-row tap on the Maintenance list.
    case maintenanceDetail(homeId: String, taskId: String)
    /// P2.9 — Edit an existing maintenance entry. Re-uses the
    /// `LogMaintenanceFormView` shell in edit mode.
    case editMaintenance(homeId: String, taskId: String)
    /// Members sub-screen for a specific home (T6.3a / P9).
    case homeMembers(homeId: String)
    /// The Members sub-screen opened on its Requests tab (access requests).
    case homeMemberRequests(homeId: String)
    /// The Members sub-screen with its invite open (the guidance reminder "Invite your household").
    case homeMembersInvite(homeId: String)
    /// The Owners list, and the owner's claim review (the lists the You
    /// stack already hosts), for Home notification links.
    case homeOwners(homeId: String)
    case homeClaimReview(homeId: String, initialTab: HomeClaimReviewTab)
    /// A14.1 (P5.1) — Per-home Settings index. Reached from the home
    /// dashboard's top-bar settings affordance.
    case homeSettings(homeId: String)
    /// A14.2 (P5.1) — Per-home Security toggles. Reached from the
    /// per-home Settings `Privacy` row.
    case homeSecurity(homeId: String)
    /// A14.2 (policy variant) — per-home ownership security policy
    /// (`GET/PATCH /api/homes/:id/security`). Reached from the per-home
    /// Settings `Ownership & Security` row.
    case homeOwnershipSecurity(homeId: String)
    /// Review and recover a protected original self-removal.
    case leaveHome(homeId: String)
    /// Cancel ownership claim (`DELETE …/ownership-claims/:claimId`).
    case cancelClaim(homeId: String)
    /// A14.1 — Home photos empty state → documents vault.
    case homePhotos(homeId: String)
    /// A14.1 — Trusted neighbors list.
    case trustedNeighbors(homeId: String)
    /// A14.1 — Per-home notification toggles.
    case homeNotifications(homeId: String)
    /// A13 — Request property correction form.
    case propertyCorrection(homeId: String)
    case publicProfile(userId: String)
    /// P1.6 — Typed Business Profile screen. Pushed from DiscoverHub
    /// business cards, DiscoverBusinesses row taps, and any other
    /// surface that previously routed to a `Business: <name>`
    /// placeholder.
    case businessProfile(businessId: String)
    /// P4.2 — A13.10 Edit Business Page (owner-only). Pushed from
    /// `BusinessProfileView`'s overflow when the viewer owns the business
    /// and from the `pantopus://businesses/:id/page-editor` deep link.
    case editBusinessPage(businessId: String)
    /// C4 — the custom Pages CMS index (create / delete a page, revision
    /// history, restore). Distinct from `editBusinessPage`, which edits
    /// business *profile* fields.
    case businessPages(businessId: String)
    /// C4 — the block builder for one custom page.
    case businessPageBlocks(businessId: String, pageId: String, pageTitle: String)
    /// C4 — the public profile opened on a named custom page, reached from
    /// `pantopus://b/:username/:slug`.
    case businessProfilePage(businessId: String, pageSlug: String)
    /// A12.10 — Create Business wizard. Reached from the My Businesses
    /// FAB / empty-state CTA and from the `pantopus://businesses/new`
    /// deep link.
    case createBusiness
    /// A08 — My businesses index. Reached from the Hub nav-drawer's
    /// "My Businesses" row (previously fell back to the NotYetAvailable
    /// placeholder).
    case myBusinesses
    /// The viewer's own listings (Active / Sold / Drafts). Reached from the
    /// Hub nav-drawer's "My Listings" row.
    case myListings
    /// Everything they sell, public or private, with its offers (`deal_private`).
    case selling
    case pulsePost(postId: String)
    /// Bills list for a home (T5.2.2 / P13).
    case homeBills(homeId: String)
    /// Home calendar list (T6.4c / P18).
    case homeCalendar(homeId: String)
    /// Add / edit calendar event form (P2.7). `eventId` non-nil = edit;
    /// `prefilledCategory` seeds the chip selector when arriving from
    /// the empty-state quick-start tiles.
    case addCalendarEvent(homeId: String, eventId: String?, prefilledCategory: String?)
    /// Read-only event detail (P2.7). Edit + Delete actions live here.
    case calendarEventDetail(homeId: String, eventId: String)
    /// Bill detail (read-mostly summary with mark-paid / remove).
    case billDetail(homeId: String, billId: String)
    /// Add / Edit Bill wizard. When `billId` is non-nil the wizard
    /// loads the existing bill, seeds every step, and PUTs on submit.
    case addBill(homeId: String, billId: String? = nil)
    /// Polls list for a home (T6.3e / P13).
    case homePolls(homeId: String)
    /// Poll detail — read + cast vote (T6.3e / P13).
    case pollDetail(homeId: String, pollId: String)
    /// Start-a-poll composer (P2.5). Pushed from the Polls list FAB +
    /// empty-state CTA.
    case startPoll(homeId: String)
    /// T6.4a — Access codes. Per-home roster of Wi-Fi / Alarm / Gate /
    /// Lockbox / Garage / Smart lock codes.
    case accessCodes(homeId: String, homeName: String?)
    /// P3.1 — Add (no secretId) / Edit (with secretId) access code.
    case editAccessCode(homeId: String, secretId: String?, categoryRaw: String?)
    /// P4.6 — Access codes search scoped to one home.
    case searchAccessCodes(homeId: String)
    /// Pulse tab (T1.2). Reached from Hub → pillar(.pulse).
    case pulseFeed
    /// T5.3.3 — Author's own posts (My Pulse in the drawer), on one of its
    /// tabs (`MyPostsTab`; nil: Active). "View" on a "Saved." toast opens
    /// Saved (PULSEREPOST contract §5).
    case myPosts(initialTab: String?)
    /// A03.2 — Beacon Updates feed (`surface=personas`). Reached from the
    /// AudienceProfile entry and the `pantopus://beacons` deep link.
    case beaconsFeed
    case following
    case beaconSearch
    /// A21.1 — "My Beacon": the signed-in user's own public Beacon profile
    /// (owner role). Reached from the navigation drawer.
    case myBeacon
    /// A21.1 — another user's public Beacon profile by handle (visitor
    /// role). Reached from the Following list + beacon deep links.
    case beaconProfile(handle: String)
    /// A13.12 — create / edit the persona behind a Beacon.
    case editPersona(personaId: String)
    /// A7 — broadcast composer for a persona's primary channel.
    case composeBroadcast(personaId: String)
    /// T3.3 — owner audience dashboard (insights / followers / DM threads).
    case beaconInsights
    /// Compose post target — placeholder until the compose flow ships.
    case composePost(intent: String)
    /// P3.5 — Edit an existing Pulse post. Re-uses the compose flow in
    /// edit mode (prefill + PATCH submit + locked intent picker).
    case editPost(postId: String)
    /// Gigs feed (T2.3). Reached from Hub → pillar(.gigs).
    case gigsFeed
    /// Gig Search (P4.4). Pushed from the Gigs feed search bar.
    case gigSearch
    /// S2 — Universal search (All / Tasks / People / Beacons /
    /// Businesses / Homes). Pushed from the navigation drawer's
    /// "Search" row; gig-only search stays reachable from its Tasks tab
    /// and from the Gigs feed search bar.
    case universalSearch
    /// The same on the words typed in "Order, book & shop".
    case universalSearchFor(words: String)
    /// Gig detail target — placeholder until the Transactional Detail (T2.6) ships.
    case gigDetail(gigId: String)
    /// Map+List Hybrid opened from the Gigs feed map-toggle. Carries the
    /// active category so the map renders the same filtered window.
    case nearbyMapForGigs(categoryKey: String)
    /// Compose gig target — placeholder until the compose flow ships.
    /// A seasonal-checklist "Hire" also carries its checklist item.
    case composeGig(category: String, checklist: GigChecklistLink? = nil)
    /// Quick-post V1 single-screen gig form. Reached from the Hub action chip;
    /// the Gigs feed FAB keeps the V2 wizard for power users.
    case quickPostGig(category: String)
    /// Marketplace tab (T2.5). Reached from Hub → pillar(.marketplace).
    case marketplace
    /// Listing detail (T2.6 TransactionalDetailShell · listing variant).
    case listingDetail(listingId: String)
    /// Snap & sell — placeholder until the marketplace compose flow ships.
    case composeListing
    /// P3.3 — Edit an existing listing. Reached from the listing-detail
    /// overflow ("Edit listing") for the owner, or from the listing-
    /// offers panel's "Edit price" affordance (which seeds
    /// `jumpToStep == .price`).
    case editListing(listingId: String, jumpToStep: ListingComposeStep?)
    /// Invoice detail (T2.6 TransactionalDetailShell · invoice variant).
    /// Reached from invoice notification links (`DeepLinkRouter.invoiceDetail`).
    case invoiceDetail(invoiceId: String)
    /// Bell icon target. Replaced by the real notifications screen in T4.1.
    case notifications
    /// S5 — Notifications scoped to one identity-firewall zone. Pushed by
    /// the Hub megaphone with `context: "audience"` so the Beacon stream
    /// opens directly (RN `?context=audience`,
    /// `pantopus/frontend/apps/mobile/src/app/(tabs)/index.tsx:534`).
    /// Values must be a `NotificationsZone` raw value.
    case notificationsZone(context: String)
    /// Connections center (T5.2.3). Reached from the You / Me action grid
    /// or via the `pantopus://connections` deep link, whose `tab` query
    /// picks the opening tab.
    case connections(initialTab: String?)
    /// Support Trains list (T6.6c / P26.5) — mutual-aid rotations.
    /// Personal pillar. Reached from the You tab action grid or via
    /// the `pantopus://support-trains` deep link.
    case supportTrains
    /// P2.6 — Start-a-Support-Train wizard (organizer compose flow).
    /// Pushed when the Support Trains FAB / empty-state CTA fires.
    case startSupportTrain
    /// A10.9 (P3.1) — Participant-facing Support Train detail screen.
    /// Pushed from a Support Trains row tap and from the
    /// `pantopus://support-trains/:id` deep link. The organizer-only
    /// review queue lives behind the dock overflow on this screen
    /// (`reviewSignups`) for callers who own the train.
    case supportTrainDetail(supportTrainId: String)
    /// Review-signups (T6.6c / P26.5) — organizer-only review queue
    /// for one Support Train. Reached from the participant detail
    /// screen's dock-overflow `Manage signups` for organizers, or
    /// from the `pantopus://support-trains/:id/manage` deep link.
    case reviewSignups(supportTrainId: String)
    /// P4.6 — Support Trains search. Pushed from the Support Trains list
    /// top-bar search action; reuses the shared `SearchListShell`.
    case searchSupportTrains
    /// P3.7 — Edit Signup form (organizer-side mutation of a helper
    /// reservation). Pushed from the Review-signups per-row Edit
    /// action with the seed DTO baked into the route so the form can
    /// prefill without a re-fetch.
    case editSignup(supportTrainId: String, reservation: SupportTrainReservationDTO, timeZoneId: String? = nil)
    /// A13.13 / P4.3 — Manage train (organizer surface). Pushed from
    /// the A10.9 detail dock overflow when the viewer is the organizer
    /// and from the `pantopus://support-trains/:id/manage` deep link.
    case manageTrain(trainId: String)
    /// Admin home-ownership-claims review queue. Gated by
    /// `auth.user.isAdmin` and reached from the Settings menu's Admin
    /// group. Mirrors the web `/app/admin/review-claims` page.
    case reviewClaims
    /// Admin claim detail — pushed from a `reviewClaims` row tap.
    case reviewClaimDetail(claimId: String)
    /// My bids — outgoing bids on neighbour gigs (T5.3.1). Reached from
    /// the You / Me action grid or from Hub's marketplace pillar shelf.
    case myBids
    /// T5.2.4 — cross-listing Offers (incoming + outgoing).
    case offers
    /// My tasks — the poster's side of the gigs marketplace (T5.3.2 /
    /// V2 canonical). Reached from the navigation drawer's "My Tasks"
    /// item. Inverse of `.myBids`.
    case myTasks
    /// Edit an existing posted gig — flips the QuickPost composer into
    /// edit mode (`GET /api/gigs/:id` prefill → `PATCH`). Pushed from a
    /// My tasks row's "Edit" footer action.
    case editGig(gigId: String)
    /// T5.3.4 — per-listing offers panel reached from a listing detail
    /// "View offers" affordance (only the listing's owner sees it).
    case listingOffers(listingId: String, title: String?)
    /// Discover hub — typed-section discovery list (T5.4.1 / P11).
    /// Reached from the Hub Discovery rail's "See all" CTA or via the
    /// `pantopus://discover-hub` deep link.
    case discoverHub
    /// Discover businesses — full business search list (T5.4.2 / P12).
    /// Reached from the Hub Discovery rail's "See all Businesses" CTA,
    /// from the Marketplace tab, or via the Discover hub Businesses
    /// section's "See all" target.
    case discoverBusinesses
    /// The business map (founder, 2026-12-09): every business in the catalog and on Pantopus on one map, opened from
    /// the side menu's "Discover businesses" while the server switch `business_map` is on (`BusinessMapView`).
    case businessMap
    /// The business map on what was asked for: one place's card (found by a search, or by a link to it), or what was
    /// typed in "Order, book & shop".
    case businessMapAt(BusinessMapOpening)
    /// Create business at "Is this you?" with a listing of the business map already chosen (`cat:<pantopus_id>`).
    case claimListing(candidateId: String)
    /// Push the chat conversation for a given counterparty. Used by the
    /// Connections row's message-CTA — payload mirrors the Inbox tab's
    /// `InboxConversationDestination` so the same `ChatConversationView`
    /// can host the thread inside the Hub stack.
    case chatConversation(InboxConversationDestination)
    /// Hub top-bar menu icon target. Replaced by Settings in T3.1.
    case menu
    /// Drawer Help & Support → existing Help center (parity with You tab /
    /// Settings → Help).
    case helpCenter
    /// "Tips for each screen", as Help opens it.
    case guidanceTips
    /// Earn → "Offer a service" opens the existing professional profile
    /// (the You stack's `.professionalProfile`).
    case professionalProfile
    /// A14.6 — Settings → Payments deep-link target.
    case paymentsSettings
    /// Settings → Devices & sessions deep-link target (security notices).
    case securityDevices
    /// A14.7 — Privacy preferences. Pushed from the A18.5 "View as"
    /// preview's "Manage privacy" link when it lands in the Hub stack
    /// (via the `pantopus://identity/preview` deep link).
    case privacySettings
    /// Privacy → "Businesses that know me" (board U1).
    case knownBusinesses
    /// A14.5 — Notification & briefing preferences. Pushed from the Today
    /// detail's "Manage" (Android opens the same settings screen).
    case notificationSettings
    /// Settings → What Pantopus remembers (`pantopus://settings/memory`).
    case assistantMemory
    /// What may be learned from, or one remembered preference, from their links.
    case memoryPage(MemoryPage)
    /// Settings → What Pantopus does for you (`pantopus://settings/rules`).
    case assistantRules
    /// Privacy → "Download your data": the existing Data export screen.
    case dataExport
    /// Settings → Blocked users, opened from the Connections Blocked tab.
    case blockedUsers
    /// Privacy → "What we collect": a Legal document (the privacy policy).
    case legalContent(LegalDocument)
    /// Edit profile form — pushed by Settings → "Edit profile". P1.4.
    case editProfile
    /// Mailbox search target (P4.2). Client-side filter over the user's
    /// mailbox — sender / subject / body / category.
    case mailboxSearch
    /// Generic placeholder for any intent whose destination hasn't been
    /// built yet. The label is shown by `NotYetAvailableView`.
    case placeholder(label: String)
    /// A10.3 — Full "Today" briefing (weather, air, daylight, signals).
    /// Pushed when the Hub's Today card is tapped.
    ///
    /// `briefingDeliveryId` / `briefingKind` are non-nil only when the screen
    /// was opened from a Morning/Evening Briefing push, whose metadata carries
    /// `briefing_delivery_id` + `briefing_kind`. With an id the screen resolves
    /// that stored delivery (`GET /api/hub/briefings/:id`) instead of showing
    /// only the live `/api/hub/today` snapshot.
    case todayDetail(briefingDeliveryId: String?, briefingKind: String?)
    /// A.4 — Property details for a home.
    case propertyDetails(homeId: String)
    /// A.3 — Add a guest to a home.
    case addGuest(homeId: String)
    /// A13.6 — Guest-pass management for a home (Active / Past passes,
    /// revoke). Pushed from Home settings → "Invite link".
    case guestPasses(homeId: String)
    /// A13.4 — Transfer ownership form. Pushed from the Owners list
    /// "Transfer" action and from `pantopus://homes/:id/owners/transfer`
    /// deep links. The form owns its own Face ID bottom-sheet confirm so
    /// no extra modal is wired here.
    case transferOwnership(homeId: String)
    /// A11.1 — Tasks map. Gigs-only mode of the MapListHybrid archetype,
    /// opened from the Gigs feed's list/map toggle. Carries the active
    /// category so the map renders the same filtered window.
    case tasksMap(categoryKey: String)
    /// A.x — Explore (neighbourhood discovery surface).
    case explore
    /// BLOCK 2E — "Saved places". Reached from the Explore map header's
    /// "Saved" affordance.
    case savedPlaces
    /// Signed-in "Save a place": the address lookup and preview, whose
    /// Continue hands the address to `placeArrival` for the private save.
    case savePlace
    case placeArrival
    /// W3 — the Place Intelligence dashboard (address-led home
    /// intelligence). The Home tab auto-lands here when the user has a
    /// primary home; the switcher re-pushes it for another home.
    case placeDashboard(homeId: String)
    /// W4 — a Place group-detail page (Today / Your home / Risk / Block /
    /// Money / Civic / Identity), tapped through from a dashboard card.
    case placeDetail(homeId: String, group: PlaceDetailGroup)
    case savedPlaceDetail(savedPlaceId: String, group: PlaceDetailGroup)
    /// W4 — the full Today's Pulse signal stream (from the dashboard hero).
    case placePulse(homeId: String)
    /// Wedge v2 §2 — the privacy mirror: this home as a neighbor sees it.
    case privacyMirror(homeId: String)
    /// FASTVERIFY — "Phone check": the texted code and the phone records' answer for this Home.
    case phoneCheck(homeId: String)
    /// FASTVERIFY — "Location check": one reading at home, with the device proof.
    case locationCheck(homeId: String)
    /// VERIFY2 — "ID check": Stripe's page, then the name and address compared with the account and this Home.
    case idCheck(homeId: String)
    /// VERIFY2 — a lease or bill only a person reads, from "Keeping your address private".
    case residencyForPerson(homeId: String)
    /// VERIFY2 — someone confirmed they own this Home: for the other people there.
    case ownerNotice(homeId: String, claimId: String)
    /// W7 D1 — compose a template-only heads-up to a verified neighbor on
    /// your block. `recipient` is nil when opened without a chosen home
    /// (the "choose a neighbor" empty state).
    case neighborCompose(homeId: String, address: String, recipient: ComposeRecipient?)
    /// W7 — the verified-neighbor inbox list (received heads-ups).
    case neighborInbox
    /// W7 D2 — a single received verified-neighbor message.
    case neighborMessage(messageId: String)
    /// "Verified homes nearby" (founder decision 2026-11-07): the density
    /// window, the meter and the invite, from Place's Verified neighbors rows
    /// and `/nearby` links.
    case verifiedHomesNearby
    /// B.1 — unified Mailbox root (drawer chips × tabs). Entry point for
    /// all mailbox navigation; supersedes `.mailboxDrawers` and `.mailbox`.
    case mailboxRoot
    /// A.x — Mailbox map.
    case mailboxMap
    /// A14.8 — Vacation hold (scheduling + active variants). Reached
    /// from the Mailbox root top-bar settings menu.
    case vacationHold
    /// Four-moment Ceremonial Mail compose wizard — Mailbox root FAB. `draft`: a letter the assistant wrote, filled in.
    case ceremonialMail(draft: AILetterDraft? = nil)
    /// Ceremonial open experience for stationery-carrying letters.
    /// Reached by redirect from the generic mail detail.
    case ceremonialMailOpen(mailId: String)
    /// The first day: Pantopus's sealed welcome letter on the porch, opened
    /// with the ceremonial open (a Mailbox screen, not a Mail extra). It
    /// carries the letter as the Mailbox listed it: fetching the letter
    /// would mark it opened before its seal breaks.
    case mailWelcome(DrawerItemsResponse.DrawerMail)
    /// Disambiguation queue behind the Mailbox root's
    /// "N items need routing" banner.
    case mailRoutingQueue
    /// Send a Christmas card, or today's card once it's sent (`holiday_cards`):
    /// the row at the top of Me in the Mailbox, or a public card page's link
    /// with that picture chosen.
    /// The send flow; `design` chosen (from a public card page), or a person chosen (`toUserId`, from a card's table).
    /// `samePicture`: "Send this card to someone else" (experience plan Part 6), Who it's for goes on to Write on the back.
    /// `draft`: a card the assistant put together, opened on Look it over.
    case christmasCards(
        design: String? = nil,
        toUserId: String? = nil,
        toName: String? = nil,
        samePicture: Bool = false,
        draft: AIChristmasCardDraft? = nil
    )
    /// "Send a card": every occasion on one sheet, with a box that finds one.
    case cardSheet
    /// A card's own page on the website, inside the app: every card but Christmas is made there.
    case cardPage(CardPage)
    /// A card in Sent (`mailbox`): what they got, its trail, and Take it back.
    case mailSentCard(id: String)
    /// Family Mail Party — household co-opening (discover / join / start /
    /// react / hand off). Reached from the Mailbox root overflow menu.
    case mailParty
    /// A13.16 — My Mail Day editor (mid-afternoon triage + empty hero).
    /// Pushed from the Mailbox root header CTA + the
    /// `pantopus://mailbox/mailday` deep link.
    case mailDay(variant: MailDayVariant)
    /// A10.10 — Wallet (earnings-side surface). Reached from the
    /// Settings → "Payments & payouts" row and the
    /// `pantopus://wallet` deep link.
    case wallet
    /// Pay & Wallet with one of its three buttons pressed, asked for by a search ("pay someone").
    case walletAt(PayWalletAsk)
    /// One of Settings' own pages, asked for by a search ("change my password"): its Back is the search.
    case settingsAt(SettingsStackRoute)
    /// WS5.1 — full transaction history (`GET /api/wallet/transactions`).
    case walletActivityList
    /// "View insights", and "Your money" from the wallet's summary (`opensInsights`).
    case insights(InsightsPath)
    /// Invoices businesses sent you (`GET /api/businesses/invoices/received`), from the Wallet's Invoices row.
    case receivedInvoices
    /// "Orders & receipts": what the person booked, bought, was quoted and paid with businesses. Since 2026-12-20 it
    /// opens "Orders, bookings & rewards" on its Receipts segment, on the "All" filter it started on.
    case customerHub
    /// "Orders, bookings & rewards" (spec 2.4), on a segment; nil: Active, or Orders when only past orders are there.
    case activityHub(segment: ActivityHubSegment?)
    /// "Order, book & shop" (spec 2.1b): search, the business map, intents, the person's shortcuts, and what matches.
    case orderBookShop
    /// Business Mode's "Public page & profile" and "Activity & legal" setup rows (R7): their screens in one list.
    case businessSetupHub(businessId: String, kind: BusinessSetupKind)

    // MARK: - B1.6 batch-2 routing seam

    /// A17.11 — Stamps / postage wallet. `pantopus://mailbox/stamps`.
    case stamps
    /// A17.12 — Mail-derived task detail. `pantopus://mailbox/tasks/:id`.
    case mailTask(taskId: String)
    /// A17.12 (list) — every mail-linked task. When `mailId` is non-nil the
    /// screen opens in its create frame for that mail.
    case mailTaskList(mailId: String?, mailSubject: String?, mailSender: String?)
    /// A17.13 — Auto-translated mail view. `pantopus://mailbox/translation?id=`.
    case mailTranslation(mailId: String)
    /// A17.14 — Scan-first capture (unboxing) flow. `pantopus://mailbox/unboxing`.
    case unboxing(mailId: String?)
    /// A17.8 → "Ask a Neighbor" — package-help gig created from a mailbox
    /// package. `pantopus://mailbox/gig?id=&mode=pre|post`.
    case packageGig(mailId: String, isPreDelivery: Bool)
    /// A17.4 — Community mail feed (neighborhood / civic). Reached from
    /// the Mailbox root overflow menu.
    case communityMail
    /// Home Records — the linked-asset hub. Reached from the Mailbox
    /// root overflow menu.
    case homeRecords
    /// A10.11 — Earn dashboard (Wallet sibling). `pantopus://mailbox/earn`.
    case earn
    /// A10.7 — Business owner view. `pantopus://businesses/:id`.
    case businessOwner(businessId: String)
    /// The owner view, opened on one of its own frames (a campaign's or a review's notice).
    case businessOwnerAt(businessId: String, opening: BusinessOwnerOpening)
    /// B2C — Business team & roles management. `pantopus://businesses/:id/team`.
    case businessTeam(businessId: String)
    /// C3 — Business Stripe Connect payouts.
    /// `pantopus://businesses/:id/payments`.
    case businessPaymentsOwner(businessId: String)
    /// C3 — Business invoicing (list / create / void).
    /// `pantopus://businesses/:id/invoices`.
    case businessInvoicesOwner(businessId: String)
    /// Wave A — the business Money hub. `pantopus://businesses/:id?tab=money`.
    case businessMoney(businessId: String)
    /// Wave A — the monthly statement (board M2).
    case businessStatement(businessId: String)
    /// Wave A — "People you know" (board M3), opened on one chip.
    case businessCustomers(businessId: String, filter: String)
    /// C3 — Business legal record + verification.
    /// `pantopus://businesses/:id/legal`.
    case businessLegal(businessId: String)
    /// Find your business and prove it's yours (K1–K6) for a page that exists: the claim banner on an
    /// unverified business's dashboard (`business_claim`).
    case claimBusiness(businessId: String)
    /// F1 — "Your business file": what the public record says, with Confirm, Fix and Hide (`business_file`).
    case businessFile(businessId: String)
    /// Locations & Hours list MVP. `pantopus://businesses/:id/locations`.
    case businessLocations(businessId: String)
    /// Who on the business's team did what.
    case businessActivity(businessId: String)
    /// Every quote the business sent, by where it stands.
    case businessQuotes(businessId: String)
    /// C2 — the catalog manager, from the side menu's Catalog row (the owner
    /// screen draws the same view in place).
    case businessCatalog(businessId: String, itemId: String? = nil)
    /// The storefront's order queue (Wave D), at one order when a notice names it. `pantopus://business/:id/orders/:id`.
    case businessOrders(businessId: String, orderId: String?)
    /// A storefront order's pass, for its buyer (Wave D). `pantopus://order/:id`.
    case order(id: String)
    /// A "What do you need?" request (Track A dispatch): the requester's, or a business's quote request or job when
    /// `businessId` is set. `pantopus://dispatch/:id`, `/app/businesses/:businessId/dispatch/:id`.
    case dispatchDetail(id: String, businessId: String?)
    /// A business's local requests: what it chose, or one of them.
    case localRequests(LocalRequestsRoute)
    /// The poster's bids side by side (`pantopus://gigs/:id/bids`), a deal's own page (`pantopus://deals/:id`) and "Find
    /// work for me".
    case compareBids(gigId: String, bidId: String?)
    case gigTalk(gigId: String, talkId: String)
    case visitRequest(id: String)
    case deal(id: String)
    case homeSearch(id: String)
    case dealRecap(DealRecapPeriod)
    case findWork
    /// "Repeat this" and "Plan my weekend", from their links.
    case dealStart(DealStart)
    /// "Find it for me", and a part of an item's page (`pantopus://listings/:id/offers`).
    case findItem(FindItemStart)
    case listingPart(id: String, part: ListingPart)
    /// A table asked for at a café (`pantopus://tables/:id`), and a café's requests, or one of them, for its team.
    case table(id: String)
    case businessTables(businessId: String, requestId: String?)
    /// Crew Day's screens: an invitation, a visit, Your Crew Days, and a crew's days (`CrewDayRoute`).
    case crewDay(CrewDayRoute)
    /// "My orders" (Wave D): "Orders, bookings & rewards" on its Orders segment since 2026-12-20.
    case myOrders
    /// "Rewards", the person's punch cards (Phase C1): "Orders, bookings & rewards" on its Rewards segment.
    case rewards
    /// A business's punch card, set up by its team (Phase C1).
    case businessPunchCard(businessId: String)
    /// The business's inbox, from the side menu's Inbox row (the owner screen
    /// draws the same view in place).
    case businessInbox(businessId: String, section: BusinessInboxSection = .messages)
    /// Business Mode's Mail & Offers, a screen of its own over Loyalty & Offers or Insights (the owner view draws the
    /// same one in place). `starts`: a new one of that kind opens over it ("coupon", "customer_note").
    case businessMailOffers(businessId: String, starts: String? = nil)
    /// A18.5 — "View as" identity preview. `pantopus://identity/preview`.
    case viewAs
    /// A18.4 — Persistent "waiting for approval" room.
    /// `pantopus://homes/:id/waiting-room`.
    case waitingRoom(homeId: String)
    /// Calendarly scheduling sub-routes (Foundation I0b).
    case scheduling(SchedulingRoute)
    #if DEBUG
    case tokenGallery
    case iconGallery
    case componentGallery
    #endif
}

/// Which surface roots a `HubTabRoot` stack (wedge Phase 1 four-tab IA).
/// `.hub` is the Place tab (its root is the person's place: see `PlaceRoot`);
/// `.mailbox` roots the same stack — same `HubRoute` destination
/// universe — at the Mailbox, powering the Mail tab without duplicating
/// the mailbox cluster's wiring.
public enum HubStackMode: Sendable, Equatable {
    case hub, mailbox
    /// A Business Mode tab (2026-12-20, spec 3.2): the same destinations, its root the tab's screen.
    case business(RootTab)
}

/// Keeps the Mail tab's Mailbox view model once it's made. Not observed: it
/// is written once, while the stack's root first draws.
@MainActor
final class MailboxRootModelBox {
    var model: MailboxRootViewModel?
}

/// NavigationStack wrapper for the Hub tab.
public struct HubTabRoot: View {
    @Environment(AuthManager.self) private var auth
    @Environment(RootTabModel.self) private var rootTabs
    @Environment(\.scenePhase) private var scenePhase
    /// Regular width (the iPhone Duo open) puts the Mail tab's Mailbox and the piece it opens side by side, where
    /// the hinge runs down the screen (`MailSideBySideLayout`).
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The stack's routes; everything here reads and changes them through `path`.
    @State private var stack = RouteStack<HubRoute>()
    /// On the copy of this root that wires a screen open beside a list (`openBeside(from:)`): where that screen stands.
    private var besidePlace: BesidePlace<HubRoute>?
    /// The screens open beside a list now.
    @State private var besidePlaces = BesidePlaces<HubRoute>()
    /// The stack as this root's screens see it: a screen open beside a list is on it, as if it were pushed.
    private var path: RouteStack<HubRoute> {
        get { stack.seen(from: besidePlace, with: besidePlaces) }
        nonmutating set { stack.take(newValue, from: besidePlace, with: besidePlaces) }
    }

    @State private var navigationReady = false
    @Binding private var addHomeRequest: UUID?
    @State private var router = DeepLinkRouter.shared
    /// What the Place tab shows at its root (hub mode). See `PlaceRoot`.
    @State private var placeRoot: PlaceRoot = .resolving
    /// The Home chosen in this session (the homes sheet, Add Home, a link).
    /// Until one is chosen the landing rule picks it.
    @State private var currentHomeId: String?
    /// A newer root read wins over an older one still in flight.
    @State private var placeRootGeneration = 0
    /// A preview kept through sign-in opens its save step once per session.
    @State private var didOfferPendingArrival = false
    /// A Home was just created or chosen that the kept list may not have yet:
    /// root reads skip the kept copy until one fresh list has come back.
    @State private var placeRootNeedsFreshList = false
    @State private var placeUnreadCount = 0
    /// P6.6 — share / mail system sheet driven by "Share listing",
    /// "Share train", and "Invite a business".
    @State private var systemSheet: SystemSheetRequest?
    /// Full-screen modal routes. A13.1 Add Guest uses this so the tab
    /// bar is not visible while the access-grant form is open.
    @State private var modalRoute: HubModalRoute?
    /// P6.6 — "Find people" → contacts picker → invite share.
    @State private var showFindPeople = false
    @State private var savedPlaceMapFocus: ExploreMapFocus?
    /// Identity Center presented when the drawer's context pill is tapped
    /// (LAUNCHER / Option A switching path).
    @State private var navDrawerIdentityCenter = false
    /// The side menu's row opened last on this stack (`openMenuRow`).
    @State private var menuRoute: HubRoute?
    /// Set when that Identity Center's Public profile card is tapped: the
    /// profile cover opens on the audience profile once the sheet is gone.
    @State private var opensAudienceProfileAfterIdentityCenter = false
    /// The Mail tab's Mailbox model, once made (`mailTabMailboxModel`).
    @State private var mailboxModelBox = MailboxRootModelBox()
    /// The mail screens' models while their routes are on the stack: a fold replaces the Mail tab's presentation,
    /// not its letters, searches and drafts.
    @State private var stackMailModels = MailScreenModels()
    /// Those, or for a Mail screen open beside a list its own, which go with it.
    private var mailScreenModels: MailScreenModels {
        besidePlace?.keeps(MailScreenModels.init) ?? stackMailModels
    }

    /// The card table its mail screens open, shown from here so the halves of side-by-side Mail can redraw under it.
    @State private var cardTableSlot = CardTableCoverSlot()
    /// The Mail tab shows two halves (the open Duo held sideways): what the Mailbox opens goes beside it.
    @State private var mailSideBySide = false
    /// The booklet beside the Mailbox laid open as two pages, the Mailbox stepping aside.
    @State private var laidOpenBookletId: String?
    /// "Verify your home" from a Home letter that waits for proof of address.
    @State private var mailVerifyHome: MailVerifyHome?
    /// Business Mode: what this tab was last asked for (a sub-tab, an order).
    @State private var businessAsked: BusinessTabRequest?
    #if DEBUG
    @State private var debugSheet: HubRoute?
    #endif

    private let onOpenProfile: @MainActor () -> Void
    /// Opens the profile cover on one of its own screens. Persona screens
    /// (the audience profile) live in that cover's stack, not in this one.
    private let onOpenProfileScreen: @MainActor (YouRoute) -> Void
    private let mode: HubStackMode
    /// Business Mode: the business this stack is for (`BusinessTabStack` starts another for another business).
    private let businessId: String?

    public init(
        mode: HubStackMode = .hub,
        businessId: String? = nil,
        onOpenProfile: @escaping @MainActor () -> Void = {},
        onOpenProfileScreen: @escaping @MainActor (YouRoute) -> Void = { _ in },
        addHomeRequest: Binding<UUID?> = .constant(nil)
    ) {
        self.mode = mode
        self.businessId = businessId
        self.onOpenProfile = onOpenProfile
        self.onOpenProfileScreen = onOpenProfileScreen
        _addHomeRequest = addHomeRequest
    }

    /// The root tab this instance serves — deep links are consumed only
    /// while that tab is selected, so the Place- and Mail-tab instances
    /// never race each other for the same pending destination.
    private var owningTab: RootTab {
        switch mode {
        case .hub: .place
        case .mailbox: .mail
        case let .business(tab): tab
        }
    }

    private var currentUserId: String {
        if case let .signedIn(user) = auth.state { return user.id }
        return ""
    }

    /// A pushed page's own Back takes that page, with what is open beside it, as the bar's Back does. The Back of a
    /// screen open beside its list closes only that screen.
    @MainActor
    private func pop() {
        if besidePlace != nil {
            if !path.isEmpty { path.removeLast() }
        } else if !stack.isEmpty {
            stack.removeLast()
        }
    }

    /// A business's mail campaigns, from its Mail & Offers row or a suggestion that starts one.
    private func businessMailOffersScreen(
        businessId: String,
        starts: String?,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        let business = rootTabs.businessMode
        let isVerified = business?.isVerified == true
        var onVerify: (@MainActor () -> Void)?
        // As on its dashboard: for someone who may edit the business while it isn't verified and the switch is on.
        if BusinessClaimFlags.shared.claim, !isVerified, business?.access?.business("profile.edit") == true {
            onVerify = { push(.claimBusiness(businessId: businessId)) }
        }
        return MailCampaignsView(
            businessId: businessId,
            starts: starts,
            businessName: business?.name ?? "",
            access: MailOffersAccess { business?.access?.business($0) == true },
            isVerified: isVerified,
            onPunchCard: { push(.businessPunchCard(businessId: businessId)) },
            onVerify: onVerify,
            onBack: pop
        )
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
    }

    /// The single-business owner view (A10.7), on its dashboard or on the frame a notice is about.
    private func businessOwnerScreen(
        businessId: String,
        opening: BusinessOwnerOpening? = nil,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void,
        home: BusinessHomeActions? = nil
    ) -> some View {
        var openBookings: (@MainActor () -> Void)?
        var openBookingSetup: (@MainActor () -> Void)?
        if LaunchFeatures.publicScheduling {
            openBookings = { push(.scheduling(.bookingsInbox(owner: .business(id: businessId)))) }
            openBookingSetup = { push(.scheduling(.hub(owner: .business(id: businessId)))) }
        }
        return BusinessOwnerView(
            businessId: businessId,
            opening: opening,
            onBack: { Task { @MainActor in pop() } },
            onEditPage: { Task { @MainActor in push(.editBusinessPage(businessId: businessId)) } },
            // Business settings are the page's profile fields, which the
            // page editor edits (web `/app/business/[id]/settings/profile`).
            onOpenSettings: { Task { @MainActor in push(.editBusinessPage(businessId: businessId)) } },
            onOpenTeam: { Task { @MainActor in push(.businessTeam(businessId: businessId)) } },
            onOpenPages: { Task { @MainActor in push(.businessPages(businessId: businessId)) } },
            onOpenPayments: { Task { @MainActor in push(.businessPaymentsOwner(businessId: businessId)) } },
            onOpenInvoices: { Task { @MainActor in push(.businessInvoicesOwner(businessId: businessId)) } },
            onOpenLegal: { Task { @MainActor in push(.businessLegal(businessId: businessId)) } },
            onOpenMoney: { Task { @MainActor in push(.businessMoney(businessId: businessId)) } },
            onOpenCustomers: { Task { @MainActor in push(.businessCustomers(businessId: businessId, filter: "all")) } },
            onOpenClaim: { Task { @MainActor in push(.claimBusiness(businessId: businessId)) } },
            onOpenFile: { Task { @MainActor in push(.businessFile(businessId: businessId)) } },
            onOpenLocations: { push(.businessLocations(businessId: businessId)) },
            onOpenBookings: openBookings,
            onOpenBookingSetup: openBookingSetup,
            onOpenChatRoom: { roomId, name, _ in
                Task { @MainActor in
                    push(.chatConversation(InboxConversationDestination(
                        mode: .room(id: roomId),
                        displayName: name,
                        initials: Self.initials(from: name),
                        identityKind: nil,
                        verified: false,
                        asBusinessUserId: businessId
                    )))
                }
            },
            onOpenPost: { postId in Task { @MainActor in push(.pulsePost(postId: postId)) } },
            home: home
        )
    }

    /// "Order, book & shop" (spec 2.1b): its rows open their screens on this stack.
    private func orderBookShop(push: @escaping @MainActor @Sendable (HubRoute) -> Void) -> some View {
        // The business map while `business_map` is on for the person.
        var openMap: (@MainActor (BusinessMapOpening?) -> Void)?
        if BusinessMapFlags.shared.isOn { openMap = { push($0.map(HubRoute.businessMapAt) ?? .businessMap) } }
        var openMarketplace: (@MainActor () -> Void)?
        if LaunchFeatures.marketplace { openMarketplace = { push(.marketplace) } }
        let actions = OrderBookShopActions(
            openBusiness: { businessId in push(HubRoute.businessProfile(businessId: businessId)) },
            openMap: openMap,
            openSearch: { words in push(words.isEmpty ? HubRoute.universalSearch : .universalSearchFor(words: words)) },
            openRewards: { push(HubRoute.rewards) },
            addHome: { push(HubRoute.addHome) },
            openMarketplace: openMarketplace,
            openCard: { kind, going in push(kind.map { HubRoute.card($0, going) } ?? .cardSheet) },
            goTo: { place in Self.open(place, tabs: rootTabs, push: push) }
        )
        return OrderBookShopView(actions: actions)
    }

    /// Withdraw + payout setup (Block 3C) are handled inside WalletView via the WalletViewModel (Stripe Connect onboarding /
    /// dashboard / withdraw); only the navigation affordances stay as callbacks.
    private func wallet(opening: PayWalletAsk? = nil, push: @escaping @MainActor @Sendable (HubRoute) -> Void) -> some View {
        WalletView(
            opening: opening,
            onBack: { pop() },
            onOpenHistory: { Task { @MainActor in push(.walletActivityList) } },
            onOpenTaxDocs: { Task { @MainActor in push(.placeholder(label: "Tax documents")) } },
            onSeeAllActivity: { Task { @MainActor in push(.walletActivityList) } },
            onOpenInvoices: { Task { @MainActor in push(.receivedInvoices) } },
            // Pay & Wallet's To pay rows: the invoice or request, to pay it.
            onOpenInvoice: { id in Task { @MainActor in push(.invoiceDetail(invoiceId: id)) } },
            // Pay → "A business": Order, book & shop.
            onOpenOrderBookShop: { Task { @MainActor in push(.orderBookShop) } },
            onOpenPaymentMethods: { Task { @MainActor in push(.paymentsSettings) } },
            onOpenReceipts: { Task { @MainActor in push(.activityHub(segment: .receipts)) } }
        )
    }

    /// Search across people, homes, tasks and more; on the words typed in "Order, book & shop" when it came from there.
    private func universalSearch(
        tab: UniversalSearchTab = .all,
        words: String = "",
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        UniversalSearchView(
            viewModel: UniversalSearchViewModel(initialTab: tab, words: words),
            onOpen: { destination in push(Self.route(forUniversalSearch: destination)) },
            onOpenCard: { kind, going in push(kind.map { .card($0, going) } ?? .cardSheet) },
            onGoTo: { place in Self.open(place, tabs: rootTabs, push: push) },
            onAsk: Self.ask,
            onBrowseNearbyBusinesses: { push(BusinessMapFlags.shared.isOn ? .businessMap : .discoverBusinesses) },
            onBack: { pop() }
        )
    }

    /// The business map, where it was left or on what a door asked for.
    private func businessMap(
        opening: BusinessMapOpening? = nil,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        BusinessMapView(
            actions: BusinessMapActions(
                openBusiness: { businessId in push(.businessProfile(businessId: businessId)) },
                openChat: { destination in push(.chatConversation(destination)) },
                claim: { candidateId in push(.claimListing(candidateId: candidateId)) }
            ),
            opening: opening
        ) { pop() }
            .readableColumnWidens(from: ReinventedPulseColumns.widensFrom)
    }

    /// A request ("What do you need?") as the person or, with `businessId`, the business sees it; the business's chat
    /// with the customer opens over it.
    private func requestPage(
        id: String,
        businessId: String?,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        var page = DispatchDetailView(dispatchId: id, businessId: businessId) { pop() }
        page.onOpenBusinessChat = { business, room in
            Task { @MainActor in await push(.chatConversation(Self.businessThread(businessId: business, roomId: room))) }
        }
        return page
    }

    /// "Orders, bookings & rewards" (spec 2.4) on `segment`: each segment's rows open their screens on this stack.
    private func activityHub(
        segment: ActivityHubSegment?,
        receiptsStart: CustomerHubFilter = .receipts,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        ActivityHubView(segment: segment, receiptsStart: receiptsStart, actions: ActivityHubActions(
            openLink: { DeepLinkRouter.shared.handle(path: $0) },
            openBooking: { push(.scheduling(.inviteeManageBooking(token: $0))) },
            openPackages: { push(.scheduling(.myPackages)) },
            openOrder: { push(.order(id: $0)) },
            openBusiness: { push(.businessProfile(businessId: $0)) },
            openScheduling: { push(.scheduling($0)) },
            // "Explore local shops & services": the same "Order, book & shop" every other door opens (the map is in it).
            explore: { push(.orderBookShop) },
            payOrRequest: { push(.wallet) },
            back: { pop() }
        ))
    }

    /// A closed business has no screens left: back to My businesses (which
    /// re-reads on `.businessClosed`), or onto it when the editor was opened another way.
    @MainActor
    private func showMyBusinesses(afterClosing businessId: String) {
        // Closed from Business Mode, which has nothing left to run: Personal again, on My businesses.
        if case .business = mode {
            rootTabs.pendingMenuAction = .open(.myBusinesses)
            rootTabs.selected = .place
            return
        }
        if path.contains(.myBusinesses) {
            while let last = path.last, last != .myBusinesses {
                path.removeLast()
            }
            return
        }
        path.removeAll { route in
            switch route {
            case let .editBusinessPage(id), let .businessOwner(id), let .businessProfile(id),
                 let .businessProfilePage(id, _), let .businessOwnerAt(id, _):
                id == businessId
            default:
                false
            }
        }
        path.append(.myBusinesses)
    }

    private func handleListingCreated(
        _ listingId: String,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) {
        Task { @MainActor in
            pop()
            push(.listingDetail(listingId: listingId))
        }
    }

    private func listingCreatedHandler(
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> @Sendable (String) -> Void {
        { listingId in
            Task { @MainActor in
                handleListingCreated(listingId, push: push)
            }
        }
    }

    private func privatePostedHandler(
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> @Sendable (String) -> Void {
        { id in
            Task { @MainActor in
                pop()
                push(.dispatchDetail(id: id, businessId: nil))
            }
        }
    }

    private func handleListingUpdated(_: String) {
        // Pop the wizard — the listing-detail (or offers) screen
        // underneath refreshes on next `.task`.
        Task { @MainActor in pop() }
    }

    @MainActor
    private func handleHomeSettingsRoute(_ route: HomeSettingsRoute, homeId: String) {
        switch route {
        case .address, .propertyDetails:
            path.append(.propertyDetails(homeId: homeId))
        case .photos:
            path.append(.homePhotos(homeId: homeId))
        case .documents:
            path.append(.homeDocs(homeId: homeId))
        case .accessCodes:
            path.append(.accessCodes(homeId: homeId, homeName: nil))
        case .trustedNeighbors:
            path.append(.trustedNeighbors(homeId: homeId))
        case .security:
            path.append(.homeSecurity(homeId: homeId))
        case .ownershipSecurity:
            path.append(.homeOwnershipSecurity(homeId: homeId))
        case .people:
            path.append(.homeMembers(homeId: homeId))
        case .invite:
            path.append(.homeMembersInvite(homeId: homeId))
        case .guestPasses:
            // A13.6 — the guest-pass manager (Active / Past + revoke).
            // The Add Guest form is reachable from its FAB.
            path.append(.guestPasses(homeId: homeId))
        case .homeNotifications:
            path.append(.homeNotifications(homeId: homeId))
        case .leaveHome:
            path.append(.leaveHome(homeId: homeId))
        case .cancelClaim:
            path.append(.cancelClaim(homeId: homeId))
        }
    }

    @MainActor
    private func handleWaitingRoomNav(_ nav: WaitingRoomNav, homeId _: String) {
        switch nav {
        case .notifications:
            path.append(.notifications)
        case let .backToHome(id):
            path.removeAll { route in
                if case .waitingRoom = route { return true }
                return false
            }
            if path.last != .homeDashboard(homeId: id) {
                path.append(.homeDashboard(homeId: id))
            }
        case let .myHomes(id):
            showMyHomes(leavingClaimOn: id)
        case let .leave(id):
            leaveRoom(withoutHome: id)
        case .viewClaim:
            path.append(.myClaims)
        case let .updateEvidence(id, _):
            path.append(.claimOwnership(homeId: id))
        case let .cancelClaim(id):
            path.append(.cancelClaim(homeId: id))
        // Verification Center action cards.
        case let .verifyPostcard(id):
            path.append(.postcardVerification(homeId: id))
        case let .uploadProof(id):
            path.append(.verifyResidency(homeId: id))
        case let .landlordVerification(id):
            path.append(.verifyLandlord(homeId: id))
        case let .residencyStatus(id):
            path.append(.residencyStatus(homeId: id))
        case let .leaveHome(id):
            path.append(.leaveHome(homeId: id))
        case .requestHelp:
            path.append(.helpCenter)
        }
    }

    /// A claim in review that gives no way into its Home yet: back to My homes,
    /// where the claim is listed, or onto it. The Home's own screens can't show
    /// it (a waiting-room link puts its dashboard underneath). While there are
    /// only claims, the Place tab's root is the claimed address (`PlaceRoot.claim`).
    @MainActor
    private func showMyHomes(leavingClaimOn homeId: String) {
        if path.contains(.myHomes) {
            while let last = path.last, last != .myHomes {
                path.removeLast()
            }
            return
        }
        path.removeAll { route in
            switch route {
            case let .waitingRoom(id), let .homeDashboard(id):
                id == homeId
            default:
                false
            }
        }
        if !path.isEmpty || mode != .hub || placeRoot != .homes {
            path.append(.myHomes)
        }
    }

    /// Back from a claim's room that gives no way into its Home: the screen it
    /// was opened from (the claimed address, My homes), past that Home's own
    /// screen a link puts underneath.
    @MainActor
    private func leaveRoom(withoutHome homeId: String) {
        path.removeAll { route in
            switch route {
            case let .waitingRoom(id), let .homeDashboard(id):
                id == homeId
            default:
                false
            }
        }
    }

    public var body: some View {
        Group {
            tabStacks
                .cardTableCoverSlot(cardTableSlot)
        }
        .onChange(of: stack.routes) { old, routes in
            if mode == .hub { rootTabs.placeStackChanged(from: old, to: routes) }
            mailScreenModels.retain(routes)
            cardTableSlot.keep { mailScreenModels.holds($0) }
            // Laid open, a booklet stays so while it's the piece open beside the Mailbox.
            if laidOpenBookletId != nil, laidOpenBookletId != path.openMailPieceId { laidOpenBookletId = nil }
            // Beside what it opened the Mailbox stays on screen: a card sent or a hold set shows on it now.
            if mode == .mailbox, mailSideBySide, HubRoute.mailboxReadsAgain(from: old, to: routes) {
                Task { await mailTabMailboxModel.load() }
            }
            rootTabs.openRoutes[owningTab] = routes
        }
        .onChange(of: router.pending(in: rootTabs.sceneID)) { _, pending in
            consumeDeepLinkIfNeeded(pending: pending)
        }
        .onChange(of: scenePhase) { _, phase in
            // Back from the background, or a system sheet (such as "Save
            // Password?") has closed: the root reads the home list again.
            if phase == .active, rootTabs.selected == owningTab { Task { await resolvePlaceRoot() } }
        }
        .onChange(of: addHomeRequest) { _, _ in
            consumeAddHomeRequestIfNeeded()
        }
        .onChange(of: stack.isEmpty, initial: true) { _, atRoot in
            if mode == .hub { rootTabs.placeAtRoot = atRoot }
            // A Business Mode tab starts at its root each time the mode does, whatever its last stack held.
            if atRoot { rootTabs.openRoutes[owningTab] = nil }
            // Back on the root (a save, a join or a removal may have changed it).
            if atRoot, navigationReady { Task { await resolvePlaceRoot() } }
        }
        .onChange(of: rootTabs.restingTab) { _, _ in
            // Cross-tab dispatch may select this tab *after* the pending
            // destination landed — re-attempt once ownership arrives, and the stack is at rest.
            consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs.sceneID))
            consumeMenuActionIfNeeded()
            consumeMailRequestIfNeeded()
            consumeBusinessRequestIfNeeded()
        }
        .onChange(of: rootTabs.businessRequest) { _, _ in consumeBusinessRequestIfNeeded() }
        .onChange(of: rootTabs.businessesKnown) { _, _ in consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs.sceneID)) }
        .task(id: rootTabs.selected) {
            // Let the NavigationStack install its initial binding before
            // pushing a cold-start destination; otherwise its empty-path
            // write can erase an already-consumed link.
            await Task.yield()
            guard !Task.isCancelled else { return }
            navigationReady = true
            consumeAddHomeRequestIfNeeded()
            consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs.sceneID))
            consumeMenuActionIfNeeded()
            consumeMailRequestIfNeeded()
            consumeBusinessRequestIfNeeded()
            if rootTabs.selected == owningTab { await resolvePlaceRoot() }
        }
        .onChange(of: rootTabs.pendingMailRequest) { _, _ in consumeMailRequestIfNeeded() }
        .fullScreenCover(item: $modalRoute) { item in
            launchScopedDestination(for: item.route) { path.append($0) }
        }
        .systemSheet($systemSheet)
        .onChange(of: mailVerifyHome == nil) { _, closed in
            if closed, mode == .hub { rootTabs.placeVerifySheetUp = false }
        }
        .sheet(item: $mailVerifyHome) { home in
            PlaceVerifySheet(
                address: home.address,
                homeId: home.homeId,
                onStart: { method in
                    mailVerifyHome = nil
                    path.append(Self.verifyRoute(method, homeId: home.homeId))
                },
                onClose: { mailVerifyHome = nil },
                onOpenDocumentStatus: {
                    mailVerifyHome = nil
                    path.append(.waitingRoom(homeId: home.homeId))
                }
            )
        }
        .findPeopleSheet(isPresented: $showFindPeople)
        // The side menu is `RootTabView`'s, over every tab: its choices
        // arrive here, where its screens live.
        .onChange(of: rootTabs.pendingMenuAction) { _, _ in consumeMenuActionIfNeeded() }
        .sheet(
            isPresented: $navDrawerIdentityCenter,
            onDismiss: { openPendingAudienceProfile() },
            content: {
                IdentityCenterView(
                    onBack: { navDrawerIdentityCenter = false },
                    onOpenIdentity: { card in openIdentityCard(card.kind) },
                    onOpenRow: { row in openFromIdentityCenter(Self.identityCenterRoute(forRow: row.id)) }
                )
                .closesOnEscape("Back") { navDrawerIdentityCenter = false }
            }
        )
    }

    /// One stack, its root this tab's surface. The Mail tab on the open Duo held sideways shows the same routes in
    /// two halves instead (`MailSideBySide`).
    @ViewBuilder
    private var tabStacks: some View {
        if mode == .mailbox {
            // Read in layout, so the first pass already picks one column or two.
            GeometryReader { proxy in
                let layout = MailSideBySideLayout(
                    proxy: proxy,
                    isRegular: horizontalSizeClass == .regular,
                    isAccessibilitySize: dynamicTypeSize.isAccessibilitySize
                )
                mailTab(layout)
                    .onChange(of: layout != nil, initial: true) { _, sideBySide in mailSideBySide = sideBySide }
            }
        } else {
            oneColumn
        }
    }

    private var oneColumn: some View {
        NavigationStack(path: navigationPathBinding) {
            stackRoot
                .readableColumn()
                .environment(\.openBeside, openBeside(from: nil))
                .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                .swipesBackFromEdge()
                .navigationDestination(for: HubRoute.self) { route in
                    launchScopedDestination(for: route) { path.append($0) }
                        .readableColumn()
                        .environment(\.openBeside, openBeside(from: route))
                        .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                        .modifier(OwnHeaderBar(drawsOwnHeader: route.isAvailableAtLaunch && Self.drawsOwnHeader(route)))
                }
            #if DEBUG
                .sheet(item: $debugSheet) { route in
                    destination(for: route) { _ in }
                }
            #endif
        }
    }

    /// The screens a list on this stack shows beside itself (`\.openBeside`): each wired as when it is pushed, on a copy
    /// of this root whose `path` has it right after its list.
    private func openBeside(from list: HubRoute?) -> OpenBeside? {
        // The Mail tab has two halves of its own where they fit, built from the stack: turned from one column to two, it
        // keeps what is on the stack and would lose what is beside a list.
        guard mode != .mailbox else { return nil }
        return OpenBeside { key in
            guard let route = key.base as? HubRoute, route.opensBesideList else { return nil }
            return AnyView(
                OpenedBesideScreen(route: route, from: list, among: besidePlaces) { place in
                    let root = wired(at: place)
                    root.launchScopedDestination(for: place.route) { root.path.append($0) }
                }
                // Its card table is its own, and closes with it (`cardTableSlot` follows the stack).
                .environment(\.cardTableCoverSlot, nil)
                .id(route)
            )
        }
    }

    private func wired(at place: BesidePlace<HubRoute>) -> Self {
        var root = self
        root.besidePlace = place
        return root
    }

    /// The Mail tab: the Mailbox and the piece it opens side by side, a booklet laid open across both halves, or
    /// one stack.
    @ViewBuilder
    private func mailTab(_ layout: MailSideBySideLayout?) -> some View {
        if let layout, !cardFlowFillsTab, laidOpenBookletId == nil || laidOpenBookletId != path.openMailPieceId {
            MailSplitView(path: $stack, layout: layout) {
                stackRoot
            } placeholder: {
                MailPiecePlaceholder(mailbox: mailTabMailboxModel)
            } destination: { route in
                launchScopedDestination(for: route) { path.append($0) }
            } onLayOpen: { id in
                laidOpenBookletId = id
            }
        } else if layout != nil {
            laidOpenBooklet
        } else {
            oneColumn
        }
    }

    /// Sending a card fills the Mail tab on an iPad (cards on big screens, founder 2026-11-29: a full-screen cover, the
    /// velvet desk across the window as on the web and the card table, not a pane beside the Mailbox): the sheet, a card's
    /// own page, and Christmas while the round's switch is on. The Mailbox steps aside until Back or Done; the open Duo
    /// keeps its halves.
    private var cardFlowFillsTab: Bool {
        guard WideLayout.isPad else { return false }
        return path.routes.contains { route in
            switch route {
            case .cardSheet, .cardPage: true
            case .christmasCards: mailTabMailboxModel.christmasCards?.improved == true
            default: false
            }
        }
    }

    /// The booklet beside the Mailbox laid open: across both halves, its spine on the hinge, as the reader lays a
    /// booklet on the open Duo. Its Back puts the Mailbox back beside it, on the same page.
    private var laidOpenBooklet: some View {
        RouteColumn(path: $stack, skipping: path.searchingMail ? 1 : 0) { first in
            if let first {
                launchScopedDestination(for: first) { path.append($0) }
                    .readableColumn()
                    .environment(\.mailPieceBack, MailPieceBack { laidOpenBookletId = nil })
            }
        } destination: { route in
            launchScopedDestination(for: route) { path.append($0) }
        }
    }

    /// A screen the Mail tab's Mailbox opens: on top of the stack, or beside the Mailbox on the open Duo (a search
    /// in its place).
    private func openFromMailbox(_ route: HubRoute) {
        if route == .mailboxSearch {
            path.openMailSearch(sideBySide: mailSideBySide)
        } else {
            // A local offer lies over this half until it is closed: what was tapped would open under it.
            if mailSideBySide { mailTabMailboxModel.closeOfferScreens() }
            path.openBesideMailbox(route, sideBySide: mailSideBySide)
        }
    }

    /// The drawer's Identity Center is a sheet: close it, then open the
    /// existing screen in this stack. Rows without a screen here do nothing.
    private func openFromIdentityCenter(_ route: HubRoute?) {
        guard let route else { return }
        navDrawerIdentityCenter = false
        path.append(route)
    }

    /// The Public profile card's audience profile is in the profile cover,
    /// which can only open after this sheet has closed.
    private func openIdentityCard(_ kind: IdentityKind) {
        guard kind == .publicProfile else {
            openFromIdentityCenter(Self.identityCenterRoute(forCard: kind))
            return
        }
        opensAudienceProfileAfterIdentityCenter = true
        navDrawerIdentityCenter = false
    }

    private func openPendingAudienceProfile() {
        guard opensAudienceProfileAfterIdentityCenter else { return }
        opensAudienceProfileAfterIdentityCenter = false
        onOpenProfileScreen(.audienceProfile)
    }

    /// Identity Center cards this stack can open: the Local profile is what
    /// Edit profile edits.
    static func identityCenterRoute(forCard kind: IdentityKind) -> HubRoute? {
        kind == .local ? .editProfile : nil
    }

    /// Identity Center rows this stack can open. A18.5 — "Privacy Preview"
    /// opens the "View as" identity preview.
    static func identityCenterRoute(forRow id: String) -> HubRoute? {
        switch id {
        case "privacyPreview": .viewAs
        case "homes": .myHomes
        case "businessProfiles": .myBusinesses
        case "dataExport": .dataExport
        default: nil
        }
    }

    /// The Mailbox root wired into this stack's route universe. Shared by
    /// the `.mailboxRoot` destination (pushed, Place tab) and the Mail
    /// tab's stack root, so the mailbox cluster is wired exactly once.
    private func makeMailboxRoot(
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        MailboxRootView(viewModel: mailScreenModels.model(for: .mailboxRoot) { makeMailboxRootModel(push: push) })
    }

    private func makeMailboxRootModel(
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> MailboxRootViewModel {
        let model = MailboxRootViewModel(
            onOpenMail: { mailId in
                Task { @MainActor in push(.mailItemDetail(mailId: mailId)) }
            },
            onOpenSearch: { push(.mailboxSearch) },
            onOpenMap: { push(.mailboxMap) },
            onOpenMailDay: { push(.mailDay(variant: .populated)) },
            onOpenEarn: { push(.earn) },
            onOpenVacationHold: { push(.vacationHold) },
            onOpenStamps: { push(.stamps) },
            onOpenUnboxing: { push(.unboxing(mailId: nil)) },
            onOpenCompose: { push(.ceremonialMail()) },
            onOpenRoutingQueue: { push(.mailRoutingQueue) },
            onOpenMailParty: { push(.mailParty) },
            onOpenCommunity: { push(.communityMail) },
            onOpenRecords: { push(.homeRecords) },
            onOpenMailTasks: {
                push(.mailTaskList(mailId: nil, mailSubject: nil, mailSender: nil))
            }
        )
        // The Counter's Pay, the closed Home drawer, and the first day's porch.
        model.onOpenInvoice = { invoiceId in push(.invoiceDetail(invoiceId: invoiceId)) }
        model.onVerifyHome = { homeId in showVerifyHome(homeId) }
        model.onOpenWelcome = { mail in push(.mailWelcome(mail)) }
        model.mayOpenWelcome = { path.last == nil || path.last == .mailboxRoot }
        model.onOpenChristmasCards = { push(.christmasCards()) }
        model.onOpenCard = { kind in push(kind.map { .card($0) } ?? .cardSheet) }
        model.onOpenSentCard = { id in push(.mailSentCard(id: id)) }
        return model
    }

    /// The screen each way to verify opens (the verify sheet's rows, a locked section's "Verify address").
    static func verifyRoute(_ method: PlaceVerifyMethod, homeId: String) -> HubRoute {
        switch method {
        case .document: .verifyResidency(homeId: homeId)
        case .mail: .postcardVerification(homeId: homeId)
        case .landlord: .verifyLandlord(homeId: homeId)
        case .phone: .phoneCheck(homeId: homeId)
        case .location: .locationCheck(homeId: homeId)
        case .id: .idCheck(homeId: homeId)
        case .owner: .claimOwnership(homeId: homeId)
        case .documentForPerson: .residencyForPerson(homeId: homeId)
        }
    }

    /// The Home's street from the kept homes list, for a fast check's words.
    static func homeStreet(_ homeId: String) -> String {
        let home = HomesStoreReads.peekMyHomes()?.value.homes.first { $0.id.caseInsensitiveCompare(homeId) == .orderedSame }
        let street = home?.home.address?.trimmingCharacters(in: .whitespaces) ?? ""
        return street.isEmpty ? "this home" : street
    }

    /// The address a check names. The newer checks (VERIFY2) say the unit too: another apartment here doesn't match.
    @MainActor
    static func checkAddress(_ homeId: String) -> String {
        guard HomeVerifyOptionsStore.shared.cached(homeId: homeId)?.isV2 == true else { return homeStreet(homeId) }
        let home = HomesStoreReads.peekMyHomes()?.value.homes.first { $0.id.caseInsensitiveCompare(homeId) == .orderedSame }
        let unit = home?.home.address2?.trimmingCharacters(in: .whitespaces) ?? ""
        return unit.isEmpty ? homeStreet(homeId) : "\(homeStreet(homeId)) \(unit)"
    }

    /// A renter here sees "What others near you pay in rent" once verified.
    static func isRenter(_ homeId: String) -> Bool {
        let home = HomesStoreReads.peekMyHomes()?.value.homes.first { $0.id.caseInsensitiveCompare(homeId) == .orderedSame }
        return home?.roleBase == "lease_resident" || home?.occupancy?.roleBase == "lease_resident"
    }

    /// A fast check passed: back to Your Place for this Home, which reads the new level. From the Mail tab its link
    /// opens it on the Place tab, the check's screen leaving the mail behind it.
    @MainActor
    private func leaveFastCheck(homeId: String) {
        guard mode != .hub else { return openPlaceRoot(homeId: homeId) }
        path.removeAll { route in
            switch route {
            case .phoneCheck, .locationCheck, .idCheck, .verifyResidency, .residencyForPerson: true
            default: false
            }
        }
        router.handle(path: "/place/\(homeId)")
    }

    /// After Add Home in two steps: Your Place for the new Home, and its verify sheet once the sheet knows its rows.
    @MainActor
    private func openPlaceToVerify(homeId: String, street: String) {
        // The first-run notices (daily briefings, Suggestions) wait from here until the sheet is closed: both
        // are waiting for Place's top screen, and the notice would take the sheet's place.
        rootTabs.placeVerifySheetUp = true
        openPlaceRoot(homeId: homeId)
        Task { @MainActor in
            await HomeVerifyOptionsStore.shared.load(homeId: homeId)
            mailVerifyHome = MailVerifyHome(homeId: homeId, address: street.isEmpty ? "Your home" : street)
        }
    }

    /// "Verify your home" from the Mail tab: the verify sheet for that Home.
    @MainActor
    private func showVerifyHome(_ homeId: String) {
        let home = MailBadgeStore.shared.homes.first { $0.homeId == homeId }
        mailVerifyHome = MailVerifyHome(
            homeId: homeId,
            address: home.flatMap { MailPieceModel.firstText($0.addressLine, $0.name) } ?? "Your home"
        )
    }

    /// The Mail tab's Mailbox model: made the first time the stack's root
    /// draws and kept, so no pass of this body builds another.
    private var mailTabMailboxModel: MailboxRootViewModel {
        if let model = mailboxModelBox.model { return model }
        let model = makeMailboxRootModel { openFromMailbox($0) }
        mailboxModelBox.model = model
        return model
    }

    /// Pushed screens that draw their own header (a Back or Close of their
    /// own). The stack's system bar is hidden on them so each shows exactly
    /// one Back. Every other route keeps the system bar, which is its only
    /// Back (lists, placeholders). The Home dashboard's header carries its
    /// Back, title and settings in one row (founder request 2026-11-07).
    static func drawsOwnHeader(_ route: HubRoute) -> Bool {
        switch route {
        case .taxAppeal,
             .homeDashboard, .homeRecord, .savePlace, .maintenanceDetail, .billDetail, .pollDetail, .calendarEventDetail, .emergencyItem,
             .documentDetail, .packageDetail, .homePhotos, .trustedNeighbors, .propertyDetails,
             .helpCenter, .guidanceTips, .publicProfile, .homeSettings, .homeSecurity, .homeOwnershipSecurity,
             .homeNotifications, .privacySettings, .knownBusinesses, .notificationSettings, .assistantMemory, .memoryPage, .assistantRules,
             .dataExport, .blockedUsers,
             .editProfile, .menu,
             .paymentsSettings, .securityDevices, .mailItemDetail,
             .gigDetail, .listingDetail, .invoiceDetail, .businessProfile, .businessProfilePage,
             .editBusinessPage, .pulseFeed, .gigsFeed, .marketplace, .beaconInsights,
             .supportTrainDetail, .manageTrain, .discoverHub, .chatConversation, .todayDetail,
             .explore, .ceremonialMailOpen, .mailWelcome, .mailboxMap, .vacationHold, .wallet, .walletAt, .settingsAt,
             .walletActivityList, .insights, .stamps, .mailTask, .mailTaskList, .mailTranslation,
             .packageGig, .earn, .businessOwner, .businessOwnerAt, .businessCatalog, .businessInbox, .businessMailOffers, .viewAs,
             .businessOrders, .order, .businessPunchCard, .dispatchDetail, .localRequests, .table, .businessTables, .crewDay,
             .compareBids, .gigTalk, .deal, .homeSearch, .dealRecap, .findWork, .dealStart, .selling, .findItem, .listingPart,
             .visitRequest, .cancelClaim, .propertyCorrection,
             .quickPostGig, .editGig, .transferOwnership, .mailRoutingQueue, .mailDay,
             .homeClaimReview, .christmasCards, .cardSheet, .cardPage, .mailSentCard, .businessMap, .businessMapAt:
            true
        // Forms and wizards with their own Close.
        case .logMaintenance, .editMaintenance, .startPoll, .editAccessCode, .addCalendarEvent,
             .addEmergencyInfo, .uploadDocument, .addHouseholdTask, .editHouseholdTask, .editPersona,
             .composeBroadcast, .composePost, .editPost, .editSignup, .addGuest, .addBill,
             .claimOwnership, .verifyResidency, .residencyForPerson, .verifyLandlord, .createBusiness, .claimBusiness, .claimListing,
             .composeGig,
             .composeListing, .editListing, .startSupportTrain, .ceremonialMail:
            true
        case let .scheduling(route):
            schedulingDrawsOwnHeader(route)
        default:
            false
        }
    }

    /// Scheduling screens that draw their own Back or Close.
    static func schedulingDrawsOwnHeader(_ route: SchedulingRoute) -> Bool {
        switch route {
        case .homeEventDetail, .homeEventEditor, .bookingLimits, .blockOffTime, .resourceEditor,
             .scheduleVisit, .messagePreview:
            true
        default:
            false
        }
    }

    /// The view rooting this instance's NavigationStack, by mode.
    @ViewBuilder
    private var stackRoot: some View {
        switch mode {
        case .hub:
            placeRootContent
                // A Home joined, added, left or verified, or an address saved,
                // on any device: the root follows.
                .refreshesOnStoreChange(affects: Self.affectsPlaceRoot) { await resolvePlaceRoot() }
            #if DEBUG
                .simultaneousGesture(debugTapGesture)
            #endif
        case .mailbox:
            // The Mail tab: same destination universe, mailbox at the root,
            // with the side menu (every tab's top screen has it).
            MailboxRootView(viewModel: mailTabMailboxModel, showsMenuButton: true)
        case let .business(tab):
            businessRoot(tab)
        }
    }

    /// A Business Mode tab's root (spec 3.2), for the business the bar acts for; a new business starts it afresh.
    @ViewBuilder
    private func businessRoot(_ tab: RootTab) -> some View {
        if let business = rootTabs.businessMode {
            let context = businessTabContext(business)
            Group {
                switch tab {
                case .businessOrders: BusinessOrdersTabRoot(context: context)
                case .businessCatalog:
                    BusinessCatalogTabRoot(context: context, title: business.sellsFood ? "Menu & Hours" : "Catalog & Services")
                case .businessMoney: BusinessMoneyTabRoot(context: context)
                case .businessCustomers: BusinessCustomersTabRoot(context: context)
                default:
                    BusinessHomeRoot(
                        businessId: business.id,
                        onOpenPayouts: { path.append(.businessPaymentsOwner(businessId: business.id)) },
                        home: { show in
                            businessOwnerScreen(
                                businessId: business.id,
                                push: { path.append($0) },
                                home: businessHomeActions(business, show: show)
                            )
                        }
                    )
                    // Business Mode itself didn't load: a worker still reaches what this phone keeps of Crew Day's work.
                    .crewDayKeptWork(of: business.id, shows: business.access == nil && business.accessFailed) {
                        path.append(.crewDay(.crewList(businessId: business.id)))
                    }
                }
            }
            .id(business.id)
        }
    }

    /// What a business tab's screens are told, and what they may ask of this stack.
    private func businessTabContext(_ business: BusinessModeState) -> BusinessTabContext {
        var context = BusinessTabContext(
            businessId: business.id,
            businessName: business.name,
            access: business.access,
            accessFailed: business.accessFailed,
            retryAccess: { [rootTabs] in rootTabs.businessAccessRetry = UUID() },
            push: { path.append($0) },
            asked: businessAsked?.businessId == business.id ? businessAsked : nil,
            shareText: business.shareText
        )
        // The page as people see it, once it is published.
        if business.isPublished == true {
            context.openPublicPage = { path.append(.businessProfile(businessId: business.id)) }
        }
        return context
    }

    /// Home's command center buttons (spec 3.2 tab 1), each where the person may: what waits and the stock open the tab
    /// that has them; a payment, an invoice and a quote open their own sheet over Home (`show`).
    private func businessHomeActions(
        _ business: BusinessModeState,
        show: @escaping @MainActor (BusinessHomeSheet) -> Void
    ) -> BusinessHomeActions {
        let access = business.access
        let tabs = rootTabs
        func open(_ sub: BusinessSubTab, waiting: Bool = false) -> (@MainActor () -> Void)? {
            guard let access, access.allows(sub) else { return nil }
            let action: @MainActor () -> Void = { tabs.openBusinessTab(sub.tab, subTab: sub, waiting: waiting) }
            return action
        }
        func sheet(_ which: BusinessHomeSheet) -> (@MainActor () -> Void)? {
            { show(which) }
        }
        // While the Money hub is off, its tab holds the invoices, with their own way to send one.
        let hubIsOn = access?.allows(.money) == true
        let bills = access?.business("finance.manage") == true
        let quotes = access?.business("quotes.manage") == true && access?.allows(.quotes) == true
        let takesPayment = hubIsOn && (bills || access?.payLinksOn == true)
        var sendInvoice: (@MainActor () -> Void)?
        if bills { sendInvoice = hubIsOn ? sheet(quotes ? .invoiceOrQuote : .invoice) : open(.invoices) }
        return BusinessHomeActions(
            openOrders: open(.orders, waiting: true),
            openBookingRequests: open(.bookings, waiting: true),
            openCrewDays: open(.crewDays),
            openQuoteRequests: open(.quotes, waiting: true),
            takePayment: takesPayment ? sheet(.takePayment) : open(.money) ?? open(.invoices),
            openInbox: open(.inbox),
            markSoldOut: open(.items),
            sendInvoice: sendInvoice,
            openQuotes: open(.quotes)
        )
    }

    /// A sub-tab or screens asked for in this Business Mode tab (a link, a side-menu row, Home's buttons).
    private func consumeBusinessRequestIfNeeded() {
        guard case let .business(tab) = mode, navigationReady, rootTabs.restingTab == tab,
              let request = rootTabs.businessRequest, request.tab == tab, request.businessId == businessId else { return }
        rootTabs.businessRequest = nil
        // A setup row names no sub-tab: the one on screen stays under it.
        if request.subTab != nil || request.orderId != nil { businessAsked = request }
        path.removeAll { _ in true }
        for route in request.routes {
            path.append(route)
        }
    }

    /// §1C-b — the side menu's choices (the navigation drawer, which
    /// `RootTabView` hosts over every tab since 2026-10-20, founder decision).
    /// The menu is the personal context; its rows push existing routes via
    /// `route(forDrawer:)` on top of this stack, "Back to Place" returns to
    /// its root, and the Switch chip opens the Identity Center.
    private func consumeMenuActionIfNeeded() {
        guard mode == .hub, navigationReady, rootTabs.restingTab == .place,
              let action = rootTabs.pendingMenuAction else { return }
        rootTabs.pendingMenuAction = nil
        switch action {
        case let .open(destination, context):
            if let route = Self.route(forDrawer: destination, context: context) {
                // A Home's or Business's overview from the switcher opens on Place's root.
                let isOverview = destination == .homeOverview || destination == .businessOverview
                if isOverview { path.removeAll { _ in true } }
                openMenuRow(route)
                menuRoute = isOverview ? nil : route
            }
        case .backToPlace:
            path.removeAll { _ in true }
        case .identityCenter:
            navDrawerIdentityCenter = LaunchFeatures.personas
        case .notifications:
            openMenuRow(.notifications)
        case let .start(route):
            openMenuRow(route)
        case let .christmasCard(toUserId, toName, draft):
            openMenuRow(.christmasCards(toUserId: toUserId, toName: toName, draft: draft))
        }
        // At once, not on the next pass: the briefings notice comes up only over Place's own page.
        if !path.routes.isEmpty { rootTabs.placeAtRoot = false }
    }

    /// A form, or a page asked for at one of its parts, opens afresh each time; any other page is the one asked for.
    private static func startsAnew(_ route: HubRoute) -> Bool {
        switch route {
        case .addHome, .createBusiness, .quickPostGig, .christmasCards, .composeGig, .composeListing, .findItem, .findWork: true
        case let .activityHub(segment): segment != nil
        default: false
        }
    }

    /// A menu row's screen, on top of this stack. The sidebar stays in view over it, so there the next row's screen takes
    /// its place (one that has opened something, or holds something unfinished, stays under), and the row of the screen
    /// on top opens nothing twice.
    private func openMenuRow(_ route: HubRoute) {
        guard rootTabs.showsSidebar else {
            if path.last == route, !Self.startsAnew(route) {
                // On top already: it doesn't open twice. Back from it goes to the tab it was asked for on.
                if rootTabs.comingPlaceReturn != nil { rootTabs.placeReturn?.depth = path.routes.count - 1 }
            } else {
                path.append(route)
            }
            return
        }
        guard stack.last != route else { return }
        guard let menuRoute, path.last == menuRoute, !rootTabs.holdsUnfinishedScreen(in: [.place]) else {
            path.append(route)
            return
        }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            path.removeLast()
            path.append(route)
        }
    }

    /// Another tab asked the Mail tab for its top (the side menu's Mailbox
    /// row, the You screen's mail tile) or a screen on it (a Place card).
    private func consumeMailRequestIfNeeded() {
        guard mode == .mailbox, navigationReady, rootTabs.restingTab == .mail,
              let request = rootTabs.pendingMailRequest else { return }
        rootTabs.pendingMailRequest = nil
        switch request {
        case .top:
            path.removeAll { _ in true }
        case let .route(route):
            openMailboxScreen(route)
        case .search:
            // As the Mailbox's own search button does: what is open (a letter, a card being written) keeps its place
            // under it, or beside it.
            if path.last != .mailboxSearch { openFromMailbox(.mailboxSearch) }
        }
    }

    /// One local offer, over the Mailbox. One that is being paid for or booked with stays. (A shop it was opened from makes way for
    /// a link, and its bag is kept: that takes a moment.)
    private func openMailOffer(_ deliveryId: String) {
        guard mode == .mailbox else {
            if path.last != .mailboxRoot { path.append(.mailboxRoot) }
            return
        }
        let mailbox = mailTabMailboxModel
        Task { @MainActor in
            for _ in 0..<12 where mailbox.openOffer != nil && mailbox.isOrderingWithOffer {
                try? await Task.sleep(for: .milliseconds(100))
            }
            guard mailbox.openOffer == nil || !mailbox.isOrderingWithOffer else { return }
            path.removeAll { _ in true }
            mailbox.openReadyOffer(deliveryId)
        }
    }

    /// A card's page, over the Mailbox showing Sent, which may not be open yet.
    private func openSentCard(_ id: String) {
        askForSent()
        openMailboxScreen(.mailSentCard(id: id))
    }

    /// The Mailbox shows Sent: the Mail tab's now, or the one about to open in this stack. That one asks as it opens; told
    /// out loud, the Mail tab's would take it.
    private func askForSent() {
        MailboxRootViewModel.pendingShowSent = MailboxAsk(sceneID: rootTabs.sceneID)
        if mode == .mailbox { NotificationCenter.default.post(name: .mailboxShowSent, object: nil) }
    }

    /// "See it in Sent", from the card flow: back to the Mailbox it was opened from, which shows Sent and the card (a list:
    /// Sent itself). Opened from the sheet, a search, Pantopus AI or a link it has no Mailbox under it, and one opens there.
    private func seeInSent(_ cardId: String?) {
        let card = LaunchFeatures.cardTable ? cardId : nil
        if let card, mode == .mailbox {
            openSentCard(card)
            return
        }
        pop()
        if mode == .mailbox ? path.isEmpty : path.last == .mailboxRoot {
            NotificationCenter.default.post(name: .mailboxOpenSent, object: cardId)
        } else if let card {
            openSentCard(card)
        } else {
            askForSent()
            if mode == .mailbox { path.removeAll { _ in true } } else { path.append(.mailboxRoot) }
        }
    }

    /// A mailbox screen opened from a link or another tab. In the Mail tab it
    /// opens over the Mailbox at the root, so Back returns there and a second
    /// Mailbox is never pushed; in the Place stack, over a pushed Mailbox.
    private func openMailboxScreen(_ route: HubRoute) {
        guard mode == .mailbox else {
            path.append(.mailboxRoot)
            path.append(route)
            return
        }
        // Beside the Mailbox a local offer lies over what a link opens.
        if mailSideBySide { mailTabMailboxModel.closeOfferScreens() }
        // Already showing it: the link lands where the person is.
        if path.last == route { return }
        path.removeAll { _ in true }
        path.append(route)
    }

    /// Maps a drawer destination onto an existing `HubRoute`. Home / Business
    /// destinations read the active id from `context` (nil without one).
    static func route(
        forDrawer destination: NavigationDrawerDestination,
        context: NavigationDrawerContext
    ) -> HubRoute? {
        var homeId = ""
        var homeName: String?
        if case let .home(id, title, _) = context {
            homeId = id
            homeName = title
        }
        var businessId = ""
        if case let .business(id, _, _) = context {
            businessId = id
        }
        switch destination {
        // Personal
        case .toPay: return .receivedInvoices
        case .ordersAndReceipts: return .customerHub
        case .myOrders: return .myOrders
        case .rewards: return .rewards
        case .myBookings: return .activityHub(segment: .bookings)
        case .scheduling: return .scheduling(.hub(owner: .personal))
        case .myHomes: return .myHomes
        case .addHome: return .addHome
        case .myBusinesses: return .myBusinesses
        case .connections: return .connections(initialTab: nil)
        case .mailbox: return .mailboxRoot
        case .profileAndPrivacy: return .privacySettings
        case .beaconUpdates: return .beaconsFeed
        case .search: return .universalSearch
        case .discoverNeighbors: return .discoverHub
        case .discoverBusinesses: return .businessMap
        case .myBeacon: return .myBeacon
        case .myListings: return .myListings
        case .myPulse: return .myPosts(initialTab: nil)
        case .supportTrains: return .supportTrains
        case .myTasks: return .myTasks
        case .myBids: return .myBids
        case .offersAndBids: return .offers
        case .postTask: return .quickPostGig(category: GigsCategory.all.rawValue)
        case .walletAndPayments: return .wallet
        case .orderBookShop: return .orderBookShop
        case .marketplace: return .marketplace
        case .openTasks: return .gigsFeed
        case .activityHub: return .activityHub(segment: nil)
        case .crewDays: return .crewDay(.mine)
        case .activeNow: return .activityHub(segment: .active)
        case .takenCareOf: return .assistantRules
        case .taxAppeal: return .taxAppeal(homeId: nil)
        case .settings: return .menu
        case .helpSupport: return .helpCenter
        // The switcher's "Add a business".
        case .createBusiness: return .createBusiness
        default:
            return homeId.isEmpty ? businessRoute(forDrawer: destination, businessId: businessId)
                : homeRoute(forDrawer: destination, homeId: homeId, homeName: homeName)
        }
    }

    /// Where a card's button on Tax appeal leads.
    static func route(forTaxAppeal place: TaxAppealDestination) -> HubRoute {
        switch place {
        case .addHome: .addHome
        case let .confirmOwner(homeId): .claimOwnership(homeId: homeId)
        case let .claimStatus(homeId): .waitingRoom(homeId: homeId)
        case let .money(homeId): .placeDetail(homeId: homeId, group: .money)
        case let .homeRecord(homeId): .homeRecord(homeId: homeId)
        }
    }

    /// The Home rows: each opens its screen for the Home picked in the switcher.
    static func homeRoute(forDrawer destination: NavigationDrawerDestination, homeId: String, homeName: String?) -> HubRoute? {
        switch destination {
        case .homeProperty: .propertyDetails(homeId: homeId)
        case .homeOverview: .homeDashboard(homeId: homeId)
        case .homeRecord: .homeRecord(homeId: homeId)
        case .homeTasks: .homeTasks(homeId: homeId)
        case .homeIssues: .homeIssues(homeId: homeId)
        case .homeMaintenance: .homeMaintenance(homeId: homeId)
        case .homeBills: .homeBills(homeId: homeId)
        case .homeMembers: .homeMembers(homeId: homeId)
        case .homeOwners: .homeOwners(homeId: homeId)
        case .homeMailbox: .mailboxRoot
        case .homePackages: .homePackages(homeId: homeId)
        case .homeDocuments: .homeDocs(homeId: homeId)
        case .homeEmergency: .homeEmergency(homeId: homeId)
        case .homeAccessCodes: .accessCodes(homeId: homeId, homeName: homeName)
        case .homeGuestPasses: .guestPasses(homeId: homeId)
        case .homePets: .homePets(homeId: homeId)
        case .homeCalendar: .homeCalendar(homeId: homeId)
        case .homePolls: .homePolls(homeId: homeId)
        case .homeSettings: .homeSettings(homeId: homeId)
        default: nil
        }
    }

    /// The screens a business notice's section opens, the last one on top.
    static func businessSectionRoutes(
        _ section: DeepLinkRouter.BusinessOwnerSection,
        businessId: String,
        opens: String? = nil
    ) -> [HubRoute] {
        let owner = HubRoute.businessOwner(businessId: businessId)
        return switch section {
        case .payments: [owner, .businessPaymentsOwner(businessId: businessId)]
        case .invoices: [owner, .businessInvoicesOwner(businessId: businessId)]
        case .legal: [owner, .businessLegal(businessId: businessId)]
        case .money: [owner, .businessMoney(businessId: businessId)]
        case .quotes: [owner, .businessQuotes(businessId: businessId)]
        case .file: [owner, .businessFile(businessId: businessId)]
        case .mail where opens != nil: [owner, .businessMailOffers(businessId: businessId, starts: opens)]
        case .mail: [.businessOwnerAt(businessId: businessId, opening: .mailOffers)]
        case .reviews: [.businessOwnerAt(businessId: businessId, opening: .reviews)]
        // The web dashboard's other tabs (2026-12-20): their screen over the owner view.
        case .bookings: [owner, .scheduling(.bookingsInbox(owner: .business(id: businessId)))]
        case .crewDays: [owner, .crewDay(.crewList(businessId: businessId))]
        case .inbox: [owner, .businessInbox(businessId: businessId)]
        case .catalog: [owner, .businessCatalog(businessId: businessId, itemId: opens)]
        case .customers: [owner, .businessCustomers(businessId: businessId, filter: "all")]
        case .loyalty: [owner, .businessPunchCard(businessId: businessId)]
        case .insights: [.businessOwnerAt(businessId: businessId, opening: .insights)]
        case .team: [owner, .businessTeam(businessId: businessId)]
        case .activity: [owner, .businessActivity(businessId: businessId)]
        case .profile, .settings: [owner, .editBusinessPage(businessId: businessId)]
        case .pages: [owner, .businessPages(businessId: businessId)]
        case .locations: [owner, .businessLocations(businessId: businessId)]
        case .registers: [owner, .businessCatalog(businessId: businessId)]
        }
    }

    /// The Business rows: each opens its screen for the Business picked in the switcher.
    static func businessRoute(forDrawer destination: NavigationDrawerDestination, businessId: String) -> HubRoute? {
        guard !businessId.isEmpty else { return nil }
        return switch destination {
        case .businessOverview: .businessOwner(businessId: businessId)
        case .businessInsights: .businessOwnerAt(businessId: businessId, opening: .insights)
        case .businessReviews: .businessOwnerAt(businessId: businessId, opening: .reviews)
        case .businessMailOffers: .businessOwnerAt(businessId: businessId, opening: .mailOffers)
        case .businessScanCoupon: .businessOwnerAt(businessId: businessId, opening: .scanCoupon)
        case .businessCustomers: .businessCustomers(businessId: businessId, filter: "all")
        case .businessActivity: .businessActivity(businessId: businessId)
        case .businessProfileRow: .businessProfile(businessId: businessId)
        case .businessFile: .businessFile(businessId: businessId)
        case .businessLocations: .businessLocations(businessId: businessId)
        case .businessCatalog: .businessCatalog(businessId: businessId)
        case .businessOrders: .businessOrders(businessId: businessId, orderId: nil)
        case .businessPunchCard: .businessPunchCard(businessId: businessId)
        // C4 — the drawer's "Pages" row opens the custom-pages CMS, not the
        // profile-field editor it used to alias.
        case .businessPages: .businessPages(businessId: businessId)
        case .businessInbox: .businessInbox(businessId: businessId)
        case .businessQuotes: .businessQuotes(businessId: businessId)
        case .businessBookings: .scheduling(.bookingsInbox(owner: .business(id: businessId)))
        case .businessBookingSetup: .scheduling(.hub(owner: .business(id: businessId)))
        case .businessPostTask: .quickPostGig(category: GigsCategory.all.rawValue)
        case .businessTeam: .businessTeam(businessId: businessId)
        case .businessMoney: .businessMoney(businessId: businessId)
        case .businessInvoices: .businessInvoicesOwner(businessId: businessId)
        // C3 — the business drawer's Payments row belongs on the business's
        // own Stripe Connect surface, not on the personal payout settings.
        case .businessPayments: .businessPaymentsOwner(businessId: businessId)
        case .businessLegal: .businessLegal(businessId: businessId)
        // Business settings are the page's profile fields, publishing and
        // closing, which the page editor holds (the owner screen's gear opens it).
        case .businessSettings: .editBusinessPage(businessId: businessId)
        case .businessPublicPage: .businessSetupHub(businessId: businessId, kind: .publicPage)
        case .businessActivityLegal: .businessSetupHub(businessId: businessId, kind: .activityLegal)
        default: nil
        }
    }

    /// S2 — maps a universal-search result onto the route that opens it.
    /// Mirrors Android `routeForUniversalSearch(...)` in
    /// `RootTabScreen.kt`.
    static func route(forUniversalSearch destination: UniversalSearchDestination) -> HubRoute {
        switch destination {
        case let .task(gigId): .gigDetail(gigId: gigId)
        case let .person(userId): .publicProfile(userId: userId)
        case let .beacon(handle): .beaconProfile(handle: handle)
        case let .business(businessId): .businessProfile(businessId: businessId)
        case let .businessListing(listing, around): .businessMapAt(.place(listing, around: around))
        // Home rows come from `/api/homes/discover`: `public_preview` homes the viewer may not belong to. The
        // dashboard is for who lives there; anyone else can say it's theirs, as from Find or Add Home.
        case let .home(homeId, isMember):
            if isMember { .homeDashboard(homeId: homeId) } else { .claimOwnership(homeId: homeId) }
        }
    }

    private var navigationPathBinding: Binding<NavigationPath> {
        Binding(
            get: { stack.navigationPath },
            set: { stack.replaceNavigationPath($0) }
        )
    }

    /// An app link on a Home's record page opens its screen on this stack; any
    /// other link goes through the app's link router.
    @MainActor
    private func openHomeRecordLink(_ link: String, push: @MainActor (HubRoute) -> Void) {
        switch HomeRecordLinkTarget.resolve(link) {
        case let .record(homeId): push(.homeRecord(homeId: homeId))
        case let .claimOwnership(homeId): push(.claimOwnership(homeId: homeId))
        case let .verifyResidency(homeId): push(.verifyResidency(homeId: homeId))
        case let .waitingRoom(homeId): push(.waitingRoom(homeId: homeId))
        // A Home's record never sends the lookup's id-less steps; Add Home is their place.
        case .addLookedUpHome: push(.addHome)
        // Signed in on a Home's stack: nothing to sign up for, and saving opens Save a place.
        case .savePlace: push(.savePlace)
        case .signUp, .signIn: break
        case let .other(other): router.handle(path: other)
        }
    }

    private func consumeAddHomeRequestIfNeeded() {
        guard mode == .hub, navigationReady, rootTabs.restingTab == .place, addHomeRequest != nil else { return }
        addHomeRequest = nil
        // The sidebar's row stays in view over the screen it opened.
        if rootTabs.showsSidebar, path.last == .addHome { return }
        path.append(.addHome)
    }

    /// Consume the subset of deep-link destinations that map onto a
    /// concrete push within this stack. Tab-level dispatch (selecting a
    /// root tab) stays in `RootTabView`; the ownership guard makes the
    /// Place- and Mail-tab instances consume only while their own tab is
    /// selected, so two mounted instances never race for one destination.
    private func consumeDeepLinkIfNeeded(pending: DeepLinkRouter.Destination?) {
        guard navigationReady, rootTabs.restingTab == owningTab else { return }
        // An onChange callback can still carry a value consumed by the
        // mount task in the same frame. Never push that stale value twice.
        let fromChat = router.pendingFromChat
        guard let pending, pending == router.pending(in: rootTabs.sceneID),
              fromChat ? pending.tabFromChat == owningTab : Self.ownsDeepLink(pending, tab: owningTab) else { return }
        // A business's link waits until the person's businesses are known; one of theirs is Business Mode's, but for a chat's
        // card: Back from its screen is the chat, with nothing put under it.
        if !fromChat, let id = pending.businessLinkId, !rootTabs.businessesKnown || rootTabs.ownBusinessIds.contains(id) { return }
        // Mailbox is off for launch: a mailbox link or mail push opens the
        // "not in the app yet" placeholder (the mailbox root's launch scope).
        if pending.opensMailbox, !LaunchFeatures.mailbox {
            path.append(.mailboxRoot)
            _ = router.consume()
            return
        }
        switch pending {
        case let .gig(id) where !LaunchFeatures.openGigs || fromChat:
            // Launch cut #4 (Open gigs): with the Tasks door hidden, a task's
            // detail (the lifecycle of a task you are part of) opens here.
            path.append(.gigDetail(gigId: id))
            _ = router.consume()
        case let .listing(id) where fromChat:
            path.append(.listingDetail(listingId: id))
            _ = router.consume()
        case .feed, .post, .gig, .listing:
            // The Pulse tab owns these links. The Place stack can observe a
            // link before RootTabView switches tabs, and must leave it pending.
            return
        case .pulse:
            // `/nearby` (the neighborhood milestone push among them).
            path.append(.verifiedHomesNearby)
            _ = router.consume()
        case let .homeDetail(id), let .homeDashboard(id):
            path.append(.homeDashboard(homeId: id))
            _ = router.consume()
        case let .homeTasks(homeId):
            path.append(.homeTasks(homeId: homeId))
            _ = router.consume()
        case let .homeTask(homeId, taskId, openDueDateEdit):
            path.append(.householdTaskDetail(homeId: homeId, taskId: taskId))
            if openDueDateEdit {
                path.append(.editHouseholdTask(homeId: homeId, taskId: taskId, focusDueDate: true))
            }
            _ = router.consume()
        case let .homeMemberRequests(id):
            path.append(.homeMemberRequests(homeId: id))
            _ = router.consume()
        case let .homeMembers(id):
            path.append(.homeMembers(homeId: id))
            _ = router.consume()
        case let .homeOwners(id):
            path.append(.homeOwners(homeId: id))
            _ = router.consume()
        case let .homeClaimReview(id, residency):
            path.append(.homeClaimReview(homeId: id, initialTab: residency ? .residency : .ownership))
            _ = router.consume()
        case let .homeOwnersTransfer(id):
            // Push the home's dashboard underneath so a back-tap from the
            // transfer form lands somewhere useful rather than at the
            // empty Hub root.
            path.append(.homeDashboard(homeId: id))
            path.append(.transferOwnership(homeId: id))
            _ = router.consume()
        case let .verifyLandlord(id):
            path.append(.verifyLandlord(homeId: id))
            _ = router.consume()
        case let .homeRecord(id):
            path.append(.homeRecord(homeId: id))
            _ = router.consume()
        case let .homeClaimOwnership(id):
            path.append(.claimOwnership(homeId: id))
            _ = router.consume()
        case let .homeVerifyResidency(id):
            path.append(.verifyResidency(homeId: id))
            _ = router.consume()
        case let .homeResidency(id):
            path.append(.residencyStatus(homeId: id))
            _ = router.consume()
        case let .postcardVerification(id, code):
            // A scanned card's code waits for the postcard screen, outside the navigation path.
            PostcardLinkCode.hand(code, homeId: id)
            // The screen already showing takes the code itself; a second copy of it would lose the code.
            if path.last != .postcardVerification(homeId: id) { path.append(.postcardVerification(homeId: id)) }
            _ = router.consume()
        case .notifications:
            path.append(.notifications)
            _ = router.consume()
        case let .user(id, tab):
            ProfileOpenTab.request(tab, for: id)
            path.append(.publicProfile(userId: id))
            _ = router.consume()
        case let .beaconProfile(handle):
            path.append(.beaconProfile(handle: handle))
            _ = router.consume()
        case let .connections(tab):
            path.append(.connections(initialTab: tab))
            _ = router.consume()
        case .beacons:
            path.append(.beaconsFeed)
            _ = router.consume()
        case .discoverHub:
            path.append(.discoverHub)
            _ = router.consume()
        case let .hubToday(briefingDeliveryId, kind):
            // Morning/Evening Briefing push → the stored delivery, not just
            // the live `/api/hub/today` snapshot.
            path.append(.todayDetail(briefingDeliveryId: briefingDeliveryId, briefingKind: kind))
            _ = router.consume()
        case .wallet:
            path.append(.wallet)
            _ = router.consume()
        case .paymentsSettings:
            path.append(.paymentsSettings)
            _ = router.consume()
        case .accountSettings:
            path.append(.menu)
            _ = router.consume()
        case .securityDevices:
            path.append(.securityDevices)
            _ = router.consume()
        case .notificationSettings:
            path.append(.notificationSettings)
            _ = router.consume()
        case .assistantMemory:
            path.append(.assistantMemory)
            _ = router.consume()
        case let .memoryPage(page):
            path.append(.memoryPage(page))
            _ = router.consume()
        case .assistantRules:
            path.append(.assistantRules)
            _ = router.consume()
        case let .taxAppeal(homeId):
            // Back from the payment page: the page it was opened from is still there, and asks about the payment itself.
            if case .taxAppeal = path.last {} else { path.append(.taxAppeal(homeId: homeId)) }
            _ = router.consume()
        case .createBusiness:
            path.append(.createBusiness)
            _ = router.consume()
        case let .supportTrain(id):
            // A10.9 (P3.1) — pantopus://support-trains/:id deep links
            // now land on the participant detail. Organizers reach the
            // review queue via the dock overflow on the detail screen;
            // the explicit `support-trains/:id/manage` deep link is
            // their shortcut to the queue. The list goes under a link
            // opened from the stack root, so Back has somewhere known to
            // land; opened from a screen (Notifications), Back returns there.
            if path.isEmpty, !fromChat { path.append(.supportTrains) }
            if !id.isEmpty {
                path.append(.supportTrainDetail(supportTrainId: id))
            }
            _ = router.consume()
        case let .supportTrainManage(id):
            // P4.3 / A13.13 — `pantopus://support-trains/:id/manage`
            // lands on the organizer Manage Train surface. Drop the
            // user on the Support Trains list first (from the stack root)
            // so a back-tap pops to a known surface, then push manage.
            if path.isEmpty { path.append(.supportTrains) }
            if !id.isEmpty {
                path.append(.manageTrain(trainId: id))
            }
            _ = router.consume()
        case .vacationHold:
            // A14.8 — `pantopus://mailbox/vacation` lands users on the
            // Vacation hold screen over the Mailbox, so Back goes to the
            // mailbox, matching the in-app entry point.
            openMailboxScreen(.vacationHold)
            _ = router.consume()
        case let .place(homeId, slug):
            // `pantopus://place` — the destination every Place-derived push
            // carries. Server-sent links carry the home id: that Home becomes
            // the root when the person can open it. A bare link opens the root.
            _ = router.consume()
            if let homeId, !homeId.isEmpty {
                openPlace(homeId: homeId, slug: slug)
            } else {
                openPlaceRoot(slug: slug)
            }
        case .mailDay:
            // pantopus://mailbox/mailday opens the day editor over the
            // Mailbox, so Back walks back through the drawer view.
            openMailboxScreen(.mailDay(variant: .populated))
            _ = router.consume()
        case let .businessProfile(businessId):
            path.append(.businessProfile(businessId: businessId))
            _ = router.consume()
        case let .businessListing(id, lat, lng):
            // Its card is on the business map; while the map is off for the person, the list of businesses. Right after a
            // first sign-in this phone doesn't know yet which: the server says.
            _ = router.consume()
            Task { @MainActor in
                let onMap = await BusinessMapFlags.shared.ready()
                path.append(onMap ? .businessMapAt(.link(id: id, lat: lat, lng: lng)) : .discoverBusinesses)
            }
        case let .businessPage(businessId, pageSlug):
            // C4 — `pantopus://b/:username/:slug` keeps the slug so the named
            // custom page opens, matching RN's `?pageSlug=` redirect.
            path.append(.businessProfilePage(businessId: businessId, pageSlug: pageSlug))
            _ = router.consume()
        case let .editBusinessPage(businessId):
            path.append(.editBusinessPage(businessId: businessId))
            _ = router.consume()

        // MARK: - B1.6 batch-2 routing seam
        // The mailbox sub-screens open over the Mailbox so Back walks back
        // through the mailbox, matching `.vacationHold` / `.mailDay`.
        case .stamps:
            openMailboxScreen(.stamps)
            _ = router.consume()
        case let .mailTask(taskId):
            openMailboxScreen(.mailTask(taskId: taskId))
            _ = router.consume()
        case let .mailTranslation(mailId):
            openMailboxScreen(.mailTranslation(mailId: mailId))
            _ = router.consume()
        case let .unboxing(mailId):
            openMailboxScreen(.unboxing(mailId: mailId))
            _ = router.consume()
        case let .packageGig(mailId, isPreDelivery):
            // While package tasks aren't available, the link opens the package's mail instead.
            openMailboxScreen(PackageGigAvailability.isAvailable
                ? .packageGig(mailId: mailId, isPreDelivery: isPreDelivery)
                : .mailItemDetail(mailId: mailId))
            _ = router.consume()
        case .earn:
            openMailboxScreen(.earn)
            _ = router.consume()
        case let .businessOwner(businessId):
            path.append(.businessOwner(businessId: businessId))
            _ = router.consume()
        case let .businessOwnerSection(businessId, section, opens):
            // A payment, invoice or verification notice: the owner view underneath, so Back lands on the
            // business, then the section the notice is about (the web opens that dashboard tab). Mail & Offers and
            // the reviews are part of the owner view, which opens on them.
            for route in Self.businessSectionRoutes(section, businessId: businessId, opens: opens) {
                path.append(route)
            }
            _ = router.consume()
        case let .businessConversation(businessId, roomId):
            // A business inbox notice: the owner view underneath, so Back
            // lands on the business, then the thread acting as the business.
            _ = router.consume()
            path.append(.businessOwner(businessId: businessId))
            Task { @MainActor in
                let thread = await Self.businessThread(businessId: businessId, roomId: roomId)
                path.append(.chatConversation(thread))
            }
        case .viewAs:
            path.append(.viewAs)
            _ = router.consume()
        case let .waitingRoom(homeId):
            // Drop the home dashboard underneath so a back-tap from the
            // waiting room lands on the home, mirroring `.homeOwnersTransfer`.
            // A Home the person can't open yet (a claim in review) has no
            // dashboard to show: Back lands on the tab's root, its address.
            if HomesStoreReads.peekMyHomes().map({ PlaceRootResolver.isOpenable(homeId, in: $0.value) }) ?? true {
                path.append(.homeDashboard(homeId: homeId))
            }
            path.append(.waitingRoom(homeId: homeId))
            _ = router.consume()
        case let .homeOwnerNotice(homeId, claimId):
            if path.last != .ownerNotice(homeId: homeId, claimId: claimId) {
                path.append(.ownerNotice(homeId: homeId, claimId: claimId))
            }
            _ = router.consume()
        case .mailbox:
            // `/mailbox` (the Mail Day summary notification) — the Mail tab's
            // own root.
            path.removeAll { _ in true }
            _ = router.consume()
        case let .mailItem(mailId):
            // A mail notification's letter, in the item detail the mailbox
            // list opens, over the Mailbox like the other mailbox links so
            // Back returns to the mailbox.
            openMailboxScreen(.mailItemDetail(mailId: mailId))
            _ = router.consume()
        case let .mailOffer(deliveryId):
            openMailOffer(deliveryId)
            _ = router.consume()
        case let .mailSentCard(id):
            // A card notice (they joined and have it, or its 90 days ended):
            // the card's page, over the Mailbox showing Sent.
            openSentCard(id)
            _ = router.consume()
        case let .mailCards(design):
            // A public card page's link, or a photo shared into a card: the card flow, with its picture chosen.
            path.append(.christmasCards(design: design))
            _ = router.consume()
        case let .cards(slug):
            // The sheet, and that card over it: Back is all the cards.
            if path.last != .cardSheet { path.append(.cardSheet) }
            if let slug { path.append(slug == CardSheetList.christmas ? .christmasCards() : .cardPage(CardPage(slug: slug))) }
            _ = router.consume()
        case let .neighborMessage(messageId):
            path.append(.neighborMessage(messageId: messageId))
            _ = router.consume()
        case let .bookingDetail(bookingId, owner):
            path.append(.scheduling(.bookingDetail(owner: owner, bookingId: bookingId)))
            _ = router.consume()
        case .myBookings:
            // `/app/scheduling/my-bookings`: "Orders, bookings & rewards" on Bookings (NAV-6).
            path.append(.activityHub(segment: .bookings))
            _ = router.consume()
        case .myPackages:
            path.append(.scheduling(.myPackages))
            _ = router.consume()
        case let .invoiceDetail(invoiceId):
            path.append(.invoiceDetail(invoiceId: invoiceId))
            _ = router.consume()
        case let .order(id):
            path.append(.order(id: id))
            _ = router.consume()
        case let .dispatch(id):
            path.append(.dispatchDetail(id: id, businessId: nil))
            _ = router.consume()
        case let .businessDispatch(businessId, dispatchId):
            // A business's quote request or job: the owner view underneath, so Back lands on the business.
            path.append(.businessOwner(businessId: businessId))
            path.append(.dispatchDetail(id: dispatchId, businessId: businessId))
            _ = router.consume()
        case let .table(id):
            path.append(.table(id: id))
            _ = router.consume()
        case let .gigBids(gigId, bidId):
            path.append(.compareBids(gigId: gigId, bidId: bidId))
            _ = router.consume()
        case let .gigTalk(gigId, talkId):
            path.append(.gigTalk(gigId: gigId, talkId: talkId))
            _ = router.consume()
        case let .visitRequest(id):
            path.append(.visitRequest(id: id))
            _ = router.consume()
        case let .homeSearch(id):
            path.append(.homeSearch(id: id))
            _ = router.consume()
        case let .dealRecap(period):
            path.append(.dealRecap(period))
            _ = router.consume()
        case let .deal(id):
            path.append(.deal(id: id))
            _ = router.consume()
        case .findWork:
            path.append(.findWork)
            _ = router.consume()
        case let .dealStart(start):
            path.append(.dealStart(start))
            _ = router.consume()
        case .findItem:
            path.append(.findItem(FindItemStart()))
            _ = router.consume()
        case let .listingPart(id, part):
            path.append(.listingPart(id: id, part: part))
            _ = router.consume()
        case let .businessTables(businessId, requestId):
            path.append(.businessOwner(businessId: businessId))
            path.append(.businessTables(businessId: businessId, requestId: requestId))
            _ = router.consume()
        case .crewDayInvitation, .crewDayVisit, .crewDays, .crewDayAsk:
            if let route = CrewDayRoute(pending) { path.append(.crewDay(route)) }
            _ = router.consume()
        case let .businessCrewDay(businessId, dayId, homeId):
            path.append(.businessOwner(businessId: businessId))
            for route in Self.crewDayRoutes(businessId, dayId, homeId) {
                path.append(route)
            }
            _ = router.consume()
        case .myOrders:
            path.append(.myOrders)
            _ = router.consume()
        case let .activityHub(segment):
            // "everything": the whole list as the old "Orders & receipts" showed it (Receipts on "All").
            let hubSegment: ActivityHubSegment? = segment.flatMap(ActivityHubSegment.init(rawValue:))
            let route: HubRoute = segment == "everything" ? HubRoute.customerHub : HubRoute.activityHub(segment: hubSegment)
            path.append(route)
            _ = router.consume()
        case let .businessOrders(businessId, orderId):
            // An order notice: the owner view underneath, so Back lands on the business.
            if !fromChat { path.append(.businessOwner(businessId: businessId)) }
            path.append(.businessOrders(businessId: businessId, orderId: orderId))
            _ = router.consume()
        default:
            break
        }
    }

    /// Root tab selection and child observers can run in either order. Only
    /// the destination's owning stack may consume it, even while another tab
    /// is still selected during the hand-off.
    static func ownsDeepLink(_ destination: DeepLinkRouter.Destination, tab: RootTab) -> Bool {
        // First-launch scope: RootTabView drops links into hidden features.
        guard destination.isAvailableAtLaunch else { return false }
        switch destination {
        // Launch cut #4 (Open gigs): a task's detail opens in the Place stack.
        case .gig where !LaunchFeatures.openGigs:
            return tab == .place
        case .feed, .post, .gig, .listing, .hubToday, .conversation,
             .invite, .joinInvite, .monthlyReceipt, .resetPassword, .verifyEmail, .unknown, .home,
             .creatorInbox, .fanInbox, .creatorAudienceMembers,
             .plans, .plan, .planRequests, .planGuests, .planCheck, .planChange, .planNew, .moments,
             .moment:
            return false
        // `/nearby` opens "Verified homes nearby" here while the Pulse redesign
        // is off (founder decision 2026-11-07); with it on, the Pulse tab takes it.
        case .pulse:
            return tab == .place && !LaunchFeatures.pulseRedesign
        case .vacationHold, .mailDay, .stamps, .mailTask,
             .mailTranslation, .unboxing, .packageGig, .earn, .mailbox, .mailItem, .mailOffer, .mailSentCard:
            // With Mailbox off for launch, the Place stack shows the placeholder.
            return tab == (LaunchFeatures.mailbox ? .mail : .place)
        case .mailCards:
            return tab == .place
        default:
            return tab == .place
        }
    }

    /// The Place tab's root (see `PlaceRoot`). Your Place, the saved address and
    /// the first-run screen draw the bell and menu in their own header; My homes
    /// and the error state get them in the bar.
    @ViewBuilder
    private var placeRootContent: some View {
        switch shownPlaceRoot {
        case let .home(homeId):
            placeDashboard(homeId: homeId, isActive: path.isEmpty && rootTabs.selected == owningTab, isRoot: true)
                // Another Home is another dashboard, with its own state.
                .id(homeId)
                .onAppear { Self.placeRootViewed("home") }
                // The guidance reminder "Invite your household": its button opens the Members invite.
                .guidanceAction(.nextInvite) { path.append(.homeMembersInvite(homeId: homeId)) }
        case let .claim(homeId):
            // The same dashboard: the claimed Home's public view, its claim's status on top.
            placeDashboard(homeId: homeId, isActive: path.isEmpty && rootTabs.selected == owningTab, isRoot: true)
                .id(homeId)
                .onAppear { Self.placeRootViewed("claim") }
        case let .savedPlace(place):
            SavedPlaceRootView(
                viewModel: SavedPlaceRootViewModel(place: place),
                unreadCount: placeUnreadCount,
                scrollToTop: rootTabs.placeReselectedAtRoot,
                onOpenNotifications: { path.append(.notifications) },
                onOpenMenu: { rootTabs.showsNavigationMenu = true },
                onSetUpHome: { path.append(.addHomeAt(address: place.label)) },
                onLookUpAddress: { path.append(.savePlace) },
                onOpenDetail: { path.append(.savedPlaceDetail(savedPlaceId: place.id, group: $0)) }
            )
            .id(place.id)
            .guidanceScreen(.place, variants: GuidanceVariants(savedAddress: true, placeHasAddress: true, savedPlaceAt: place.createdAt))
            // The guidance reminder "Set up your home": its button opens the set-up flow, as the page's own does.
            .guidanceAction(.nextSetupHome) { path.append(.addHomeAt(address: place.label)) }
            .onAppear { Self.placeRootViewed("saved_place") }
            .task { await refreshPlaceUnread() }
            .refreshesOnStoreChange { await refreshPlaceUnread() }
        case .firstRun:
            PlaceLaunchView(
                onSignIn: {},
                onCreateAccount: {},
                onSavePreview: { path.append(.placeArrival) },
                onAddHome: { address in path.append(.addHomeAt(address: address)) },
                embedded: PlaceLaunchEmbedding(
                    unreadCount: placeUnreadCount,
                    onOpenNotifications: { path.append(.notifications) },
                    onOpenMenu: { rootTabs.showsNavigationMenu = true }
                )
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("place.firstRun")
            .toolbar(.hidden, for: .navigationBar)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .guidanceScreen(.place, variants: GuidanceVariants(firstRun: true))
            .onAppear { Self.placeRootViewed("first_run") }
            .task { await refreshPlaceUnread() }
            .refreshesOnStoreChange { await refreshPlaceUnread() }
        case .homes:
            placeRootBar(destination(for: .myHomes) { path.append($0) })
                .guidanceScreen(.place, variants: GuidanceVariants(placeHasAddress: true))
                .onAppear { Self.placeRootViewed("homes") }
        case .resolving:
            PlaceDashboardSkeleton()
                .background(Theme.Color.appBg)
                .toolbar(.hidden, for: .navigationBar)
                .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        case let .error(message):
            placeRootBar(
                ErrorState(headline: "Couldn't load your place", message: message) {
                    await resolvePlaceRoot()
                }
                .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            )
        }
    }

    /// Before its first read has started, the root the kept copies decide:
    /// with a copy, the first frame after sign-in is already the person's place.
    private var shownPlaceRoot: PlaceRoot {
        guard placeRoot == .resolving, mode == .hub, !currentUserId.isEmpty, !placeRootNeedsFreshList else { return placeRoot }
        return keptPlaceRoot() ?? .resolving
    }

    /// The root the kept copies decide, the same way the reads will. Nil
    /// without the copies to decide it.
    private func keptPlaceRoot() -> PlaceRoot? {
        guard let copy = HomesStoreReads.peekMyHomes() else { return nil }
        if let root = PlaceRootResolver.root(for: copy.value, current: currentHomeId) { return root }
        if let claims = HomesStoreReads.peekMyClaims(), let root = PlaceRootResolver.root(forClaims: claims.value) { return root }
        guard let saved = HomesStoreReads.peekSavedPlaces() else { return nil }
        return PlaceRootResolver.savedPlace(in: saved.value.savedPlaces).map(PlaceRoot.savedPlace) ?? .firstRun
    }

    /// `screen.place.viewed` each time a settled root shows, as the Hub sent
    /// `screen.hub.viewed`: first shown, back from a pushed screen or another
    /// tab, or replaced by another Home. Not for the skeleton or the error.
    private static func placeRootViewed(_ root: String) {
        Analytics.track(.screenPlaceViewed(root: root))
    }

    /// The root depends on the home list and the saved places only. A
    /// reconnect names kinds instead of topics: read again then.
    private static func affectsPlaceRoot(_ note: Notification) -> Bool {
        guard let topics = note.userInfo?["topics"] as? Set<String> else { return true }
        return topics.contains(ScreenTopic.homes) || topics.contains(ScreenTopic.savedPlaces)
    }

    /// The menu, bell and chat button for the roots that keep the navigation
    /// bar, which slides away while the page scrolls down: ☰ at the top left,
    /// the bell and the chat button at the top right (founder decision 2026-11-08).
    private func placeRootBar(_ content: some View) -> some View {
        content
            .toolbar(.visible, for: .navigationBar)
            .navigationBarScrollsAway()
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { rootTabs.showsNavigationMenu = true } label: {
                        Icon(.menu, size: 20, color: Theme.Color.appText)
                            .guidanceAnchor(.tipMenu)
                    }
                    .accessibilityLabel("Menu")
                    .accessibilityHint(rootTabs.menuHint)
                    .accessibilityIdentifier("place.menu")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    PlaceBellButton(unreadCount: placeUnreadCount) { path.append(.notifications) }
                    MessagesButton(accessibilityIdentifier: "place.chat")
                }
            }
            .task { await refreshPlaceUnread() }
            .refreshesOnStoreChange { await refreshPlaceUnread() }
    }

    private func refreshPlaceUnread() async {
        guard let unread = try? await ScreenStore.shared.load(
            NotificationsEndpoints.unreadCount,
            as: NotificationUnreadCountResponse.self,
            kind: .notifications,
            topics: [ScreenTopic.notifications]
        ).value else { return }
        placeUnreadCount = unread.personalBellCount
    }

    /// Project an `InboxConversationDestination.Mode` onto the
    /// `ChatThreadMode` consumed by `ChatConversationViewModel`. Mirrors
    /// the helper of the same name on `InboxTabRoot` so the chat shell
    /// behaves identically when reached from Connections vs Inbox.
    private static func chatMode(
        for mode: InboxConversationDestination.Mode
    ) -> ChatThreadMode {
        switch mode {
        case .ai: .ai
        case let .room(id): .room(id: id)
        case let .person(otherUserId): .person(otherUserId: otherUserId)
        }
    }

    /// Project an `InboxConversationDestination` onto the
    /// `ChatCounterparty` consumed by `ChatConversationViewModel`.
    private static func chatCounterparty(
        for dest: InboxConversationDestination
    ) -> ChatCounterparty {
        switch dest.mode {
        case .ai:
            .ai(name: dest.displayName)
        case .room:
            .group(name: dest.displayName, memberCount: nil)
        case .person:
            .person(
                name: dest.displayName,
                initials: dest.initials,
                locality: nil,
                verified: dest.verified,
                online: false
            )
        }
    }

    /// A one-to-one chat with a support train's organizer.
    /// Chat with a confirmed helper from Review signups.
    static func chatDestination(toHelper reservation: SupportTrainReservationDTO) -> InboxConversationDestination {
        let name = reservation.displayName
        let initials = String(name.split(separator: " ").compactMap(\.first).prefix(2)).uppercased()
        return InboxConversationDestination(
            mode: .person(otherUserId: reservation.userId ?? reservation.helper?.id ?? ""),
            displayName: name,
            initials: initials,
            identityKind: nil,
            verified: false
        )
    }

    static func chatRoute(toHost host: HostedByFooter) -> HubRoute {
        .chatConversation(InboxConversationDestination(
            mode: .person(otherUserId: host.organizerUserId ?? ""),
            displayName: host.organizerDisplayName,
            initials: host.organizerInitials,
            identityKind: nil,
            verified: false
        ))
    }

    /// Two-letter initials derived from a display name. Falls back to
    /// `··` when the input has no alphanumeric content so the chat header's
    /// avatar still renders.
    fileprivate static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let joined = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return joined.isEmpty ? "··" : joined
    }

    /// A business inbox notice names only the business and the room. The
    /// thread is headed with the room's member who isn't the business, as
    /// its inbox row is; "Conversation" when the room can't be read (the
    /// thread then shows its own error).
    static func businessThread(businessId: String, roomId: String) async -> InboxConversationDestination {
        let detail = try? await APIClient.shared.request(
            ChatEndpoints.room(roomId: roomId, asBusinessUserId: businessId), as: ChatRoomDetailResponse.self
        )
        let name = detail?.room.participants?
            .first { $0.userId != nil && $0.userId != businessId }?
            .user?.displayName
        let displayName = name.flatMap { $0.isEmpty ? nil : $0 } ?? "Conversation"
        return InboxConversationDestination(
            mode: .room(id: roomId),
            displayName: displayName,
            initials: initials(from: displayName),
            identityKind: nil,
            verified: false,
            asBusinessUserId: businessId
        )
    }

    #if DEBUG
    /// Observe the developer gesture without covering the Profile button.
    /// An invisible overlay here consumed ordinary avatar taps.
    private var debugTapGesture: some Gesture {
        SpatialTapGesture(count: 5).onEnded { value in
            if value.location.x < 44, value.location.y < 44 {
                debugSheet = .tokenGallery
            }
        }
    }
    #endif

    /// First-launch scope: a screen of a feature hidden for the first launch
    /// (reached by a stray link — server content, a jump-back-in route)
    /// renders the "not in the app yet" placeholder instead.
    @ViewBuilder
    private func launchScopedDestination(
        for route: HubRoute,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        if route.isAvailableAtLaunch {
            // The Mail tab has one guard around its whole stack (`RootTabView`).
            if mode != .mailbox, route.isMailScreen {
                SensitiveScreenGuard(reason: HubRoute.mailGuardReason, onRejected: pop) {
                    destination(for: route, push: push)
                }
            } else {
                destination(for: route, push: push)
            }
        } else {
            NotYetAvailableView(tabName: "This feature", icon: .info)
        }
    }

    @ViewBuilder
    private func destination(
        for route: HubRoute,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> some View {
        switch route {
        case .myHomes:
            MyHomesListView(
                viewModel: MyHomesListViewModel(
                    onOpenHome: { homeId in Task { @MainActor in push(.homeDashboard(homeId: homeId)) } },
                    onOpenTasks: { homeId in Task { @MainActor in push(.homeTasks(homeId: homeId)) } },
                    onAddHome: { Task { @MainActor in push(.addHome) } },
                    onFindHome: { Task { @MainActor in push(.findHome) } },
                    onUploadOwnershipEvidence: { homeId in
                        Task { @MainActor in push(.claimOwnership(homeId: homeId)) }
                    },
                    onVerifyResidency: { homeId in
                        Task { @MainActor in push(.residencyStatus(homeId: homeId)) }
                    },
                    onSendResidencyDocument: { homeId in Task { @MainActor in push(.verifyResidency(homeId: homeId)) } },
                    onOpenWaitingRoom: { homeId in
                        Task { @MainActor in push(.waitingRoom(homeId: homeId)) }
                    }
                )
            )
        case .myBusinesses:
            MyBusinessesView(
                viewModel: MyBusinessesViewModel(
                    onOpenBusiness: { businessId in
                        Task { @MainActor in rootTabs.openBusinessMode(businessId) }
                    },
                    onRegister: { Task { @MainActor in push(.createBusiness) } },
                    onClaim: {
                        Task { @MainActor in
                            push(BusinessMapFlags.shared.isOn ? .businessMap : .discoverBusinesses)
                        }
                    }
                )
            )
        case .myListings:
            MyListingsView(
                viewModel: MyListingsViewModel(
                    onOpenListing: { listingId in
                        Task { @MainActor in push(.listingDetail(listingId: listingId)) }
                    },
                    onCompose: { Task { @MainActor in push(.composeListing) } },
                    onOpenSelling: { Task { @MainActor in push(.selling) } }
                )
            )
            .pushedPage("myListings")
        case .selling:
            SellingView(onSell: { push(.composeListing) }, onBack: { pop() })
                .pushedPage("selling")
        case .myClaims:
            MyClaimsListView(
                viewModel: MyClaimsListViewModel(
                    onStartNewClaim: { Task { @MainActor in push(.addHome) } },
                    onOpenClaim: { claimId in
                        Task { @MainActor in push(.claimStatus(claimId: claimId)) }
                    }
                )
            )
        case let .claimStatus(claimId):
            ClaimEvidenceDestinationView(claimId: claimId)
        case let .homeDashboard(homeId):
            HomeDashboardView(
                homeId: homeId,
                onBack: { Task { @MainActor in pop() } },
                onClaimOwnership: {
                    // The ownership-claim flow branches on whether the
                    // resident is the owner or a renter. Until the
                    // backend wires that decision into the claim
                    // start endpoint, we key off the sample-data
                    // homeId pattern so QA can hit either path. Both
                    // branches start identically from the dashboard
                    // banner.
                    Task { @MainActor in
                        if homeId.localizedCaseInsensitiveContains("renter")
                            || homeId.localizedCaseInsensitiveContains("verify-landlord") {
                            push(.verifyLandlord(homeId: homeId))
                        } else {
                            push(.claimOwnership(homeId: homeId))
                        }
                    }
                },
                onOpenClaimsList: { Task { @MainActor in push(.myClaims) } },
                onOpenBills: { Task { @MainActor in push(.homeBills(homeId: homeId)) } },
                onOpenPolls: { Task { @MainActor in push(.homePolls(homeId: homeId)) } },
                onOpenPlaceholder: { label in
                    Task { @MainActor in push(.placeholder(label: label)) }
                },
                onOpenPets: { id in
                    Task { @MainActor in push(.homePets(homeId: id)) }
                },
                onOpenCalendar: { id in
                    Task { @MainActor in push(.homeCalendar(homeId: id)) }
                },
                onOpenDocs: { id in
                    Task { @MainActor in push(.homeDocs(homeId: id)) }
                },
                onOpenEmergency: { id in
                    Task { @MainActor in push(.homeEmergency(homeId: id)) }
                },
                onOpenPackages: { id in
                    Task { @MainActor in push(.homePackages(homeId: id)) }
                },
                onOpenAccessCodes: { accessHomeId, homeName in
                    Task { @MainActor in push(.accessCodes(homeId: accessHomeId, homeName: homeName)) }
                },
                onOpenGuestPasses: { id in
                    Task { @MainActor in push(.guestPasses(homeId: id)) }
                },
                onOpenTasks: { id in
                    Task { @MainActor in push(.homeTasks(homeId: id)) }
                },
                onOpenMaintenance: { id in
                    Task { @MainActor in push(.homeMaintenance(homeId: id)) }
                },
                onOpenIssues: { id in
                    Task { @MainActor in push(.homeIssues(homeId: id)) }
                },
                onOpenMembers: { id in
                    Task { @MainActor in push(.homeMembers(homeId: id)) }
                },
                onOpenPropertyDetails: { id in
                    Task { @MainActor in push(.propertyDetails(homeId: id)) }
                },
                onOpenSettings: { id in
                    Task { @MainActor in push(.homeSettings(homeId: id)) }
                },
                onHireHelp: { categoryKey, checklist in
                    // H1 — "Hire" on a seasonal-checklist item opens the
                    // gig composer pre-filtered to the item's category and
                    // links the posted task back to the item.
                    Task { @MainActor in push(.composeGig(category: categoryKey, checklist: checklist)) }
                },
                onAddTask: { id in
                    Task { @MainActor in push(.addHouseholdTask(homeId: id)) }
                },
                onTrackBill: { id in
                    Task { @MainActor in push(.addBill(homeId: id)) }
                },
                onTrackPackage: { id in
                    Task { @MainActor in push(.logPackage(homeId: id)) }
                },
                onSendMail: { _ in
                    Task { @MainActor in push(.ceremonialMail()) }
                },
                // The owners themselves, with adding one and handing the home over. Discoverability and the claim
                // rules stay in Home settings, "Ownership & Security".
                onOpenOwnership: { id in
                    Task { @MainActor in push(.homeOwners(homeId: id)) }
                },
                onOpenRecord: { id in
                    Task { @MainActor in push(.homeRecord(homeId: id)) }
                },
                onOpenResidencyStatus: { id in
                    Task { @MainActor in push(.residencyStatus(homeId: id)) }
                },
                onMovedOut: { id in
                    Task { @MainActor in push(.leaveHome(homeId: id)) }
                },
                onConfirmHome: { id in
                    Task { @MainActor in mailVerifyHome = MailVerifyHome(homeId: id, address: Self.homeStreet(id)) }
                }
            )
            // Another Home picked in the sidebar takes this one's place in the stack: its own identity, or SwiftUI keeps
            // the first Home's view model and shows its facts.
            .id(homeId)
            .pushedPage(homeId)
        case let .homeRecord(homeId):
            HomeRecordView(
                source: .home(homeId: homeId),
                onBack: { Task { @MainActor in pop() } },
                onOpenAppLink: { link in Task { @MainActor in openHomeRecordLink(link, push: push) } }
            )
        case let .homeMaintenance(homeId):
            MaintenanceListView(
                viewModel: MaintenanceListViewModel(
                    homeId: homeId,
                    onOpenTask: { taskId in
                        Task { @MainActor in
                            push(.maintenanceDetail(homeId: homeId, taskId: taskId))
                        }
                    },
                    onAddTask: {
                        Task { @MainActor in push(.logMaintenance(homeId: homeId)) }
                    },
                    onOpenIssues: {
                        Task { @MainActor in push(.homeIssues(homeId: homeId)) }
                    }
                )
            )
        case let .homeIssues(homeId):
            HomeIssuesListView(homeId: homeId)
        case let .logMaintenance(homeId):
            LogMaintenanceFormView(
                viewModel: LogMaintenanceFormViewModel(homeId: homeId),
                onClose: { Task { @MainActor in pop() } },
                onSubmitted: { taskId in
                    Task { @MainActor in
                        path.removeAll { route in
                            if case .logMaintenance = route { return true }
                            return false
                        }
                        path.append(.maintenanceDetail(homeId: homeId, taskId: taskId))
                    }
                }
            )
        case let .maintenanceDetail(homeId, taskId):
            MaintenanceDetailView(
                homeId: homeId,
                taskId: taskId,
                onBack: { Task { @MainActor in pop() } },
                onEdit: {
                    Task { @MainActor in
                        push(.editMaintenance(homeId: homeId, taskId: taskId))
                    }
                }
            )
        case let .editMaintenance(homeId, taskId):
            LogMaintenanceFormView(
                viewModel: LogMaintenanceFormViewModel(
                    homeId: homeId,
                    mode: .edit(taskId: taskId)
                ),
                onClose: { Task { @MainActor in pop() } },
                onSubmitted: { _ in
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                    }
                }
            )
        case let .homeBills(homeId):
            BillsListView(
                viewModel: Self.billsListViewModel(homeId: homeId, push: push)
            )
        case let .billDetail(homeId, billId):
            BillDetailView(
                homeId: homeId,
                billId: billId,
                onBack: { Task { @MainActor in pop() } },
                onEdit: {
                    Task { @MainActor in
                        push(.addBill(homeId: homeId, billId: billId))
                    }
                }
            )
        case let .addBill(homeId, billId):
            AddBillWizardView(
                homeId: homeId,
                billId: billId,
                onClose: { Task { @MainActor in pop() } },
                onCreated: { newBillId in
                    // Replace the wizard with the new bill's detail so
                    // Back returns to the Bills list, not the success
                    // step.
                    path.removeAll { route in
                        if case .addBill = route { return true }
                        return false
                    }
                    path.append(.billDetail(homeId: homeId, billId: newBillId))
                },
                onUpdated: {
                    // Edit mode pops back to the bill detail in place
                    // — no new detail to push since the same bill is
                    // already on the stack underneath the wizard.
                    Task { @MainActor in pop() }
                }
            )
        case let .homePolls(homeId):
            PollsListView(
                viewModel: Self.pollsListViewModel(homeId: homeId, push: push)
            )
        case let .pollDetail(homeId, pollId):
            PollDetailView(
                homeId: homeId,
                pollId: pollId
            ) { Task { @MainActor in pop() } }
        case let .startPoll(homeId):
            StartPollFormView(homeId: homeId) { Task { @MainActor in pop() } }
        case let .accessCodes(homeId, homeName):
            AccessCodesView(
                viewModel: AccessCodesViewModel(
                    homeId: homeId,
                    homeName: homeName
                ) { target in
                    Task { @MainActor in
                        switch target {
                        case let .addCode(homeId: targetHomeId, category: category):
                            push(.editAccessCode(
                                homeId: targetHomeId,
                                secretId: nil,
                                categoryRaw: category?.rawValue
                            ))
                        case let .editCode(homeId: targetHomeId, secretId: secretId):
                            push(.editAccessCode(
                                homeId: targetHomeId,
                                secretId: secretId,
                                categoryRaw: nil
                            ))
                        case let .search(homeId: targetHomeId):
                            push(.searchAccessCodes(homeId: targetHomeId))
                        }
                    }
                }
            )
        case let .searchAccessCodes(homeId):
            AccessCodesSearchView(
                viewModel: AccessCodesSearchViewModel(
                    homeId: homeId,
                    onOpenCode: { secretId in
                        Task { @MainActor in
                            push(.editAccessCode(
                                homeId: homeId,
                                secretId: secretId,
                                categoryRaw: nil
                            ))
                        }
                    },
                    onCancel: { Task { @MainActor in pop() } }
                )
            )
        case let .editAccessCode(homeId, secretId, categoryRaw):
            EditAccessCodeFormView(
                homeId: homeId,
                secretId: secretId,
                initialCategory: categoryRaw.flatMap { AccessCategory(rawValue: $0) }
            ) {
                if !path.isEmpty { path.removeLast() }
            }
        case let .homePets(homeId):
            PetsListView(homeId: homeId).pushedPage(homeId)
        case let .homeCalendar(homeId):
            HomeCalendarView(
                viewModel: HomeCalendarViewModel(
                    homeId: homeId,
                    onAddEvent: {
                        Task { @MainActor in
                            push(.addCalendarEvent(
                                homeId: homeId,
                                eventId: nil,
                                prefilledCategory: nil
                            ))
                        }
                    },
                    onOpenEvent: { eventId in
                        Task { @MainActor in
                            push(.calendarEventDetail(homeId: homeId, eventId: eventId))
                        }
                    }
                )
            )
        case let .addCalendarEvent(homeId, eventId, prefilledCategory):
            CalendarEventFormRoute(
                homeId: homeId,
                eventId: eventId,
                prefilledCategory: prefilledCategory,
                onClose: { Task { @MainActor in pop() } },
                onCommitted: { event in
                    switch event {
                    case let .created(newId):
                        // Replace the form with the new event's detail so
                        // Back returns to the calendar list.
                        path.removeAll { route in
                            if case .addCalendarEvent = route { return true }
                            return false
                        }
                        path.append(.calendarEventDetail(homeId: homeId, eventId: newId))
                    case let .updated(updatedId):
                        // Pop both the form AND the stale detail, then
                        // push the detail again so it re-fetches.
                        path.removeAll { route in
                            if case .addCalendarEvent = route { return true }
                            if case .calendarEventDetail = route { return true }
                            return false
                        }
                        path.append(.calendarEventDetail(homeId: homeId, eventId: updatedId))
                    }
                }
            )
        case let .calendarEventDetail(homeId, eventId):
            EventDetailView(
                homeId: homeId,
                eventId: eventId,
                onBack: { Task { @MainActor in pop() } },
                onEdit: { event in
                    Task { @MainActor in
                        push(.addCalendarEvent(
                            homeId: homeId,
                            eventId: event.id,
                            prefilledCategory: event.eventType
                        ))
                    }
                }
            )
        case let .homeEmergency(homeId):
            EmergencyInfoView(
                viewModel: EmergencyInfoViewModel(
                    homeId: homeId,
                    onAction: { dto in
                        Task { @MainActor in
                            push(.emergencyItem(homeId: homeId, emergencyId: dto.id))
                        }
                    },
                    onAdd: {
                        Task { @MainActor in
                            push(.addEmergencyInfo(homeId: homeId))
                        }
                    }
                )
            )
            .pushedPage(homeId)
        case let .addEmergencyInfo(homeId):
            AddEmergencyInfoFormView(
                viewModel: AddEmergencyInfoFormViewModel(homeId: homeId) { _ in
                    Task { @MainActor in pop() }
                }
            )
        case let .emergencyItem(homeId, emergencyId):
            EmergencyInfoDetailView(
                homeId: homeId,
                emergencyId: emergencyId
            ) {
                Task { @MainActor in
                    if !path.isEmpty { path.removeLast() }
                }
            }
            .pushedPage([homeId, emergencyId])
        case let .homeDocs(homeId):
            DocumentsView(
                viewModel: DocumentsViewModel(
                    homeId: homeId,
                    onOpenDocument: { dto in
                        Task { @MainActor in
                            push(.documentDetail(homeId: homeId, documentId: dto.id))
                        }
                    },
                    onUpload: {
                        Task { @MainActor in
                            push(.uploadDocument(homeId: homeId))
                        }
                    },
                    onSearch: {
                        Task { @MainActor in
                            push(.documentSearch(homeId: homeId))
                        }
                    },
                    onExport: {
                        Task { @MainActor in
                            push(.placeholder(label: "Export documents"))
                        }
                    },
                    onDocumentAction: { dto, action in
                        Task { @MainActor in
                            switch action {
                            case .view:
                                push(.documentDetail(homeId: homeId, documentId: dto.id))
                            case .share, .download, .delete:
                                push(.documentDetail(homeId: homeId, documentId: dto.id))
                            }
                        }
                    }
                )
            )
        case let .uploadDocument(homeId):
            UploadDocumentFormView(
                homeId: homeId,
                // swiftlint:disable:next trailing_closure
                onClose: { Task { @MainActor in pop() } }
            )
        case let .documentDetail(homeId, documentId):
            DocumentDetailView(
                homeId: homeId,
                documentId: documentId,
                // swiftlint:disable:next trailing_closure
                onBack: { Task { @MainActor in pop() } }
            )
        case let .documentSearch(homeId):
            DocumentSearchView(
                viewModel: DocumentSearchViewModel(
                    homeId: homeId,
                    onOpenDocument: { dto in
                        Task { @MainActor in
                            push(.documentDetail(homeId: homeId, documentId: dto.id))
                        }
                    },
                    onCancel: {
                        Task { @MainActor in
                            if !path.isEmpty { path.removeLast() }
                        }
                    }
                )
            )
        case let .homePackages(homeId):
            PackagesListView(
                viewModel: Self.packagesListViewModel(
                    homeId: homeId,
                    currentUserId: currentUserId.isEmpty ? nil : currentUserId,
                    push: push
                )
            )
        case let .packageDetail(homeId, packageId):
            PackageDetailView(
                homeId: homeId,
                packageId: packageId
            ) { Task { @MainActor in pop() } }
        case let .logPackage(homeId):
            LogPackageSheetView(
                homeId: homeId,
                onClose: { Task { @MainActor in pop() } },
                onCreated: { packageId in
                    Task { @MainActor in
                        path.removeAll { route in
                            if case .logPackage = route { return true }
                            return false
                        }
                        path.append(.packageDetail(homeId: homeId, packageId: packageId))
                    }
                }
            )
        case let .homeTasks(homeId):
            HouseholdTasksListView(
                viewModel: HouseholdTasksListViewModel(
                    homeId: homeId,
                    onOpenTask: { taskId in push(.householdTaskDetail(homeId: homeId, taskId: taskId)) },
                    onAddTask: { push(.addHouseholdTask(homeId: homeId)) }
                ),
                // Still on top with a task open beside it.
                isActive: (besidePlace == nil ? stack.last : path.last) == route && rootTabs.selected == owningTab
            )
        case let .householdTaskDetail(homeId, taskId):
            HouseholdTaskDetailView(homeId: homeId, taskId: taskId) {
                push(.editHouseholdTask(homeId: homeId, taskId: taskId))
            }
        case let .addHouseholdTask(homeId):
            AddHouseholdTaskFormView(
                homeId: homeId,
                onClose: { pop() },
                onCreated: { taskId in
                    // Publish one replacement, without activating the list
                    // between the saved form and its task detail.
                    var destinationPath = path
                    if !destinationPath.isEmpty { destinationPath.removeLast() }
                    destinationPath.append(.householdTaskDetail(homeId: homeId, taskId: taskId))
                    path = destinationPath
                }
            )
        case let .editHouseholdTask(homeId, taskId, focusDueDate):
            AddHouseholdTaskFormView(
                homeId: homeId,
                taskId: taskId,
                focusDueDate: focusDueDate
            ) {
                if !path.isEmpty { path.removeLast() }
            }
        case let .homeMembers(homeId):
            // Guests tab "Add a guest": the guest-pass manager, which lists the new pass on return.
            MembersListView(homeId: homeId) { userId in
                Task { @MainActor in push(.publicProfile(userId: userId)) }
            } onAddGuest: {
                Task { @MainActor in push(.guestPasses(homeId: homeId)) }
            } onLeaveHome: {
                Task { @MainActor in push(.leaveHome(homeId: homeId)) }
            }
        case let .homeMemberRequests(homeId):
            MembersListView(homeId: homeId, initialTab: MembersTab.requests) { userId in
                Task { @MainActor in push(.publicProfile(userId: userId)) }
            } onAddGuest: {
                Task { @MainActor in push(.guestPasses(homeId: homeId)) }
            } onLeaveHome: {
                Task { @MainActor in push(.leaveHome(homeId: homeId)) }
            }
        case let .homeMembersInvite(homeId):
            MembersListView(homeId: homeId, opensInvite: true) { userId in
                Task { @MainActor in push(.publicProfile(userId: userId)) }
            } onAddGuest: {
                Task { @MainActor in push(.guestPasses(homeId: homeId)) }
            } onLeaveHome: {
                Task { @MainActor in push(.leaveHome(homeId: homeId)) }
            }
        case let .homeOwners(homeId):
            OwnersListView(
                homeId: homeId,
                currentUserId: currentUserId.isEmpty ? nil : currentUserId,
                onOpenClaimReview: {
                    Task { @MainActor in push(.homeClaimReview(homeId: homeId, initialTab: .ownership)) }
                },
                onOpenTransfer: {
                    Task { @MainActor in push(.transferOwnership(homeId: homeId)) }
                }
            )
            .pushedPage([homeId, currentUserId])
        case let .homeClaimReview(homeId, initialTab):
            HomeClaimReviewView(homeId: homeId, initialTab: initialTab) { pop() }
        case let .homeSettings(homeId):
            HomeSettingsView(
                viewModel: HomeSettingsViewModel(homeId: homeId) { route in
                    handleHomeSettingsRoute(route, homeId: homeId)
                }
            ) {
                pop()
            }
        case let .homeSecurity(homeId):
            HomeSecurityView(viewModel: HomeSecurityViewModel(homeId: homeId)) {
                pop()
            }
        case let .homeOwnershipSecurity(homeId):
            HomeOwnershipSecurityView(
                viewModel: HomeOwnershipSecurityViewModel(homeId: homeId)
            ) {
                pop()
            }
        case let .leaveHome(homeId):
            LeaveHomeView(
                viewModel: LeaveHomeViewModel(homeId: homeId),
                onBack: { pop() },
                onLeft: {
                    // Leave old Home screens after acknowledging the original.
                    // A later Home entry must establish current access again.
                    path.removeAll { route in
                        switch route {
                        case let .leaveHome(id) where id == homeId: true
                        case let .homeMembers(id) where id == homeId: true
                        case let .homeMemberRequests(id) where id == homeId: true
                        case let .homeMembersInvite(id) where id == homeId: true
                        case let .homeSettings(id) where id == homeId: true
                        case let .homeSecurity(id) where id == homeId: true
                        case let .homeOwnershipSecurity(id) where id == homeId: true
                        case let .homeDashboard(id) where id == homeId: true
                        case let .placeDashboard(id) where id == homeId: true
                        case let .placeDetail(id, _) where id == homeId: true
                        case let .waitingRoom(id) where id == homeId: true
                        default: false
                        }
                    }
                },
                onTransfer: { path.append(.homeOwners(homeId: homeId)) }
            )
        case let .cancelClaim(homeId):
            CancelClaimView(
                viewModel: CancelClaimViewModel(homeId: homeId),
                onBack: { pop() },
                onCancelled: { pop() }
            )
        case let .homePhotos(homeId):
            HomePhotosView(
                onBack: { pop() },
                onOpenDocuments: { push(.homeDocs(homeId: homeId)) }
            )
        case let .trustedNeighbors(homeId):
            TrustedNeighborsView { pop() }
        case let .homeNotifications(homeId):
            HomeNotificationsView(homeId: homeId) { pop() }
        case let .propertyCorrection(homeId):
            PropertyCorrectionView(homeId: homeId) { pop() }
        case let .claimOwnership(homeId):
            ClaimOwnershipWizardView(
                homeId: homeId,
                onClose: {
                    if !path.isEmpty { path.removeLast() }
                },
                onOpenClaimsList: {
                    path.removeAll { route in
                        if case .claimOwnership = route { return true }
                        return false
                    }
                    path.append(.myClaims)
                },
                onOpenFindHome: {
                    path.removeAll { route in
                        if case .claimOwnership = route { return true }
                        return false
                    }
                    path.append(.findHome)
                },
                onOpenWaitingRoom: {
                    path.removeAll { route in
                        if case .claimOwnership = route { return true }
                        return false
                    }
                    if path.last != .waitingRoom(homeId: homeId) { path.append(.waitingRoom(homeId: homeId)) }
                }
            )
        case let .residencyStatus(homeId):
            HomeResidencyProgressView(viewModel: HomeResidencyProgressViewModel(homeId: homeId)) { destination in
                switch destination {
                case .home: push(.homeDashboard(homeId: homeId))
                case .document: push(.verifyResidency(homeId: homeId))
                case .mail: push(.postcardVerification(homeId: homeId))
                case .ownership: push(.claimOwnership(homeId: homeId))
                case .addHome: push(.joinHome(homeId: homeId))
                }
            }
        case let .verifyResidency(homeId):
            ClaimOwnershipWizardView(
                homeId: homeId,
                verificationType: .residency,
                onClose: {
                    if !path.isEmpty { path.removeLast() }
                },
                onOpenClaimsList: {
                    path.removeAll { route in
                        if case .verifyResidency = route { return true }
                        return false
                    }
                    path.append(.myClaims)
                },
                onOpenFindHome: {
                    path.removeAll { route in
                        if case .verifyResidency = route { return true }
                        return false
                    }
                    path.append(.findHome)
                },
                billVerified: BillVerifiedActions(
                    address: Self.homeStreet(homeId),
                    isRenter: Self.isRenter(homeId),
                    onMailCode: {
                        path.removeAll { route in
                            if case .verifyResidency = route { return true }
                            return false
                        }
                        path.append(.postcardVerification(homeId: homeId))
                    },
                    onGoToPlace: { leaveFastCheck(homeId: homeId) }
                )
            )
        case let .verifyLandlord(homeId):
            VerifyLandlordWizardView(
                homeId: homeId,
                onClose: {
                    if !path.isEmpty { path.removeLast() }
                },
                onOpenDocumentVerification: { resolvedHomeId in
                    if !path.isEmpty { path.removeLast() }
                    path.append(.verifyResidency(homeId: resolvedHomeId))
                },
                onOpenPostcardVerification: { resolvedHomeId in
                    // Replace the wizard with the postcard tracker so
                    // Back returns to the home dashboard, not the
                    // wizard.
                    path.removeAll { route in
                        if case .verifyLandlord = route { return true }
                        return false
                    }
                    path.append(.postcardVerification(homeId: resolvedHomeId))
                }
            )
        case let .postcardVerification(homeId):
            HomePostalVerificationView(
                viewModel: .live(homeId: homeId),
                onClose: { if !path.isEmpty { path.removeLast() } },
                onNavigate: { destination in
                    if !path.isEmpty { path.removeLast() }
                    switch destination {
                    case .home: path.append(.homeDashboard(homeId: homeId))
                    case .residency:
                        if path.last != .residencyStatus(homeId: homeId) { path.append(.residencyStatus(homeId: homeId)) }
                    case .ownership: path.append(.claimOwnership(homeId: homeId))
                    case .addHome, .addressWrong: path.append(.joinHome(homeId: homeId))
                    case .document: path.append(.verifyResidency(homeId: homeId))
                    }
                }
            )
        case let .mailItemDetail(mailId):
            // T6.5b (P20) — Generic A17.1 mail detail. P21–P23 will
            // extend this with package / coupon / booklet / certified
            // variants that compose the same shell with their own slots.
            MailDetailView(
                mailId: mailId,
                viewModel: mailScreenModels.model(for: route) { MailDetailViewModel(mailId: mailId) },
                onBack: {
                    if !path.isEmpty { path.removeLast() }
                },
                onOpenSenderProfile: { userId in
                    Task { @MainActor in push(.publicProfile(userId: userId)) }
                },
                onOpenSenderBusiness: { businessId in
                    Task { @MainActor in push(.businessProfile(businessId: businessId)) }
                },
                onOpenExtractedTask: { sourceMailId in
                    // A17.12 — the certified-notice "view task" affordance
                    // opens the mail-derived task keyed by its source mail.
                    Task { @MainActor in push(.mailTask(taskId: sourceMailId)) }
                },
                onOpenCeremonialMail: { ceremonialId in
                    // Replace (not push) so Back returns to the Mailbox,
                    // matching RN's `router.replace`.
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.ceremonialMailOpen(mailId: ceremonialId))
                    }
                },
                onCreateTask: { mailSubject, mailSender in
                    // A17.12 — RN's "Create Task" in the detail MORE row
                    // (`src/app/mailbox/detail.tsx:221-227`).
                    Task { @MainActor in
                        push(.mailTaskList(mailId: mailId, mailSubject: mailSubject, mailSender: mailSender))
                    }
                },
                onOpenUnboxing: {
                    Task { @MainActor in push(.unboxing(mailId: mailId)) }
                },
                onAskNeighbor: { isPreDelivery in
                    // A17.8 → "Ask a Neighbor" (RN `mailbox/package.tsx:204`).
                    Task { @MainActor in
                        push(.packageGig(mailId: mailId, isPreDelivery: isPreDelivery))
                    }
                },
                onPay: { invoiceId in Task { @MainActor in push(.invoiceDetail(invoiceId: invoiceId)) } },
                onOpenMail: { pieceId in Task { @MainActor in push(.mailItemDetail(mailId: pieceId)) } },
                onVerifyHome: { homeId in showVerifyHome(homeId) },
                onSendCard: { userId, name in
                    Task { @MainActor in push(.christmasCards(toUserId: userId, toName: name)) }
                },
                // "Open the next card": the next card's page takes this one's place, so ✕ still returns to the Mailbox.
                onOpenNextCard: { nextId in
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.mailItemDetail(mailId: nextId))
                    }
                }
            )
            // A link that swaps one open letter for another gets a fresh page,
            // not the first letter's view model.
            .id(mailId)
        case let .publicProfile(userId):
            PublicProfileView(
                userId: userId,
                onBack: { Task { @MainActor in pop() } },
                onOpenMessages: { profile in
                    Task { @MainActor in
                        var previousPath = path
                        previousPath.removeLast()
                        if let previous = previousPath.last,
                           case let .chatConversation(destination) = previous,
                           destination.mode == .person(otherUserId: profile.id),
                           destination.kind == .dm {
                            path = previousPath
                            return
                        }
                        push(.chatConversation(InboxConversationDestination(
                            mode: .person(otherUserId: profile.id),
                            displayName: profile.displayName,
                            initials: Self.initials(from: profile.displayName),
                            identityKind: nil,
                            verified: profile.hasVerifiedResidency
                        )))
                    }
                },
                onOpenGig: { gigId in
                    Task { @MainActor in push(.gigDetail(gigId: gigId)) }
                },
                onOpenProfile: { reviewerId in
                    Task { @MainActor in push(.publicProfile(userId: reviewerId)) }
                },
                onOpenPost: { postId in
                    Task { @MainActor in push(.pulsePost(postId: postId)) }
                }
            )
        case let .businessProfile(businessId):
            BusinessProfileDestination(
                businessId: businessId,
                pageSlug: nil,
                onBack: { Task { @MainActor in pop() } },
                onOpenMessages: { destination in
                    Task { @MainActor in push(.chatConversation(destination)) }
                },
                onShare: { text in systemSheet = .share(items: [text]) },
                onEdit: { id in Task { @MainActor in push(.editBusinessPage(businessId: id)) } }
            )
        case let .businessProfilePage(businessId, pageSlug):
            BusinessProfileDestination(
                businessId: businessId,
                pageSlug: pageSlug,
                onBack: { Task { @MainActor in pop() } },
                onOpenMessages: { destination in
                    Task { @MainActor in push(.chatConversation(destination)) }
                },
                onShare: { text in systemSheet = .share(items: [text]) },
                onEdit: { id in Task { @MainActor in push(.editBusinessPage(businessId: id)) } }
            )
        case let .businessPages(businessId):
            BusinessPagesView(
                businessId: businessId,
                onBack: { Task { @MainActor in pop() } },
                onOpenPage: { row in
                    Task { @MainActor in
                        push(.businessPageBlocks(
                            businessId: businessId,
                            pageId: row.id,
                            pageTitle: row.title
                        ))
                    }
                }
            )
        case let .businessPageBlocks(businessId, pageId, pageTitle):
            BusinessPageBlocksView(
                businessId: businessId,
                pageId: pageId,
                pageTitle: pageTitle
            ) { Task { @MainActor in pop() } }
        case let .editBusinessPage(businessId):
            EditBusinessPageView(
                businessId: businessId,
                onBack: { Task { @MainActor in pop() } },
                onPreview: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        // The button opens the page: in the editor's place,
                        // unless it was under the editor.
                        switch path.last {
                        case .businessProfile?, .businessProfilePage?: break
                        default:
                            path.append(.businessProfile(businessId: businessId))
                        }
                    }
                },
                onClosed: { Task { @MainActor in showMyBusinesses(afterClosing: businessId) } }
            )
        case .createBusiness:
            CreateBusinessWizardView(
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { businessId in
                    // The wizard goes, and the business opens in Business Mode, where its orders, catalog and money are.
                    path.removeAll { route in
                        if case .createBusiness = route { return true }
                        return false
                    }
                    rootTabs.openBusinessMode(businessId)
                },
                onOpenDocumentUpload: { businessId in
                    // The draft's dashboard, then its document upload (Legal & verification) over it.
                    path.removeAll { route in
                        if case .createBusiness = route { return true }
                        return false
                    }
                    path.append(.businessOwner(businessId: businessId))
                    path.append(.businessLegal(businessId: businessId))
                }
            )
        case let .pulsePost(postId):
            PulsePostDetailView(
                postId: postId,
                currentUserId: currentUserId.isEmpty ? nil : currentUserId,
                onBack: {
                    if !path.isEmpty { path.removeLast() }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in push(.publicProfile(userId: userId)) }
                },
                onEdit: { id in
                    Task { @MainActor in push(.editPost(postId: id)) }
                },
                onOpenBusiness: { business in
                    // A "Nearby Providers" row (username) or a business author (id) → `/business/:key`.
                    Task { @MainActor in push(.businessProfile(businessId: business)) }
                },
                onOpenSaved: { SavedDoor.open("posts") },
                onOpenPost: { id in push(.pulsePost(postId: id)) }
            )
            .navigationBarHiddenUnlessBesideList()
        case .mailboxVault:
            // T6.5e (P19.5) — Mailbox Vault list. Personal-pillar
            // surface — both the FAB ("Save mail to vault") and the
            // empty-state CTA ("Open Mailbox") navigate to the inbox
            // list, popping to an existing instance if one is already
            // on the stack so we don't pile mailbox screens on top of
            // each other.
            let goToMailbox: @MainActor () -> Void = {
                if mode == .mailbox {
                    // The Mail tab: the Mailbox is this stack's root.
                    path.removeAll { _ in true }
                } else if path.contains(.mailboxRoot) {
                    while let last = path.last, last != .mailboxRoot {
                        path.removeLast()
                    }
                } else {
                    push(.mailboxRoot)
                }
            }
            VaultListView(
                viewModel: VaultListViewModel(
                    onOpenItem: { mailId in
                        Task { @MainActor in push(.mailItemDetail(mailId: mailId)) }
                    },
                    onAddTapped: { Task { @MainActor in goToMailbox() } },
                    onOpenMailbox: { Task { @MainActor in goToMailbox() } }
                )
            )
        case .pulseFeed:
            FeedView(
                onOpenPost: { postId in
                    Task { @MainActor in push(.pulsePost(postId: postId)) }
                },
                onOpenAuthor: { link in
                    switch link {
                    case let .person(userId):
                        Task { @MainActor in push(.publicProfile(userId: userId)) }
                    case let .business(businessId):
                        Task { @MainActor in push(.businessProfile(businessId: businessId)) }
                    }
                },
                onCompose: { intent in
                    Task { @MainActor in push(.composePost(intent: intent.rawValue)) }
                },
                onBack: { Task { @MainActor in pop() } },
                asksPantopus: true,
                // swiftlint:disable:next trailing_closure
                onOpenSaved: { SavedDoor.open("posts") }
            )
        case let .myPosts(initialTab):
            MyPostsView(
                viewModel: MyPostsViewModel(
                    initialTab: initialTab ?? MyPostsTab.active,
                    onOpenPost: { dto in
                        Task { @MainActor in push(.pulsePost(postId: dto.id)) }
                    },
                    onCompose: {
                        // No preset purpose: the composer asks what the post is for.
                        Task { @MainActor in push(.composePost(intent: PulseIntent.all.rawValue)) }
                    },
                    onEditPost: { dto in
                        Task { @MainActor in push(.editPost(postId: dto.id)) }
                    }
                )
            )
        case .beaconsFeed:
            BeaconsFeedView(
                onOpenPost: { postId in
                    Task { @MainActor in push(.pulsePost(postId: postId)) }
                },
                onCompose: { intent in
                    Task { @MainActor in push(.composePost(intent: intent.rawValue)) }
                },
                onDiscover: { Task { @MainActor in push(.beaconSearch) } },
                onFollowing: { Task { @MainActor in push(.following) } },
                onBack: { Task { @MainActor in pop() } }
            )
        case .following:
            FollowingView(viewModel: FollowingViewModel(
                onBack: { Task { @MainActor in pop() } },
                onDiscover: { Task { @MainActor in push(.beaconSearch) } },
                onOpenPersona: { handle in
                    Task { @MainActor in push(.beaconProfile(handle: handle)) }
                },
                onOpenPost: { postId in
                    Task { @MainActor in push(.pulsePost(postId: postId)) }
                }
            ))
        case .myBeacon:
            BeaconProfileView(
                mode: .owner,
                onBack: { Task { @MainActor in pop() } },
                onEditPersona: { personaId in
                    Task { @MainActor in push(.editPersona(personaId: personaId)) }
                },
                onComposeBroadcast: { personaId in
                    Task { @MainActor in push(.composeBroadcast(personaId: personaId)) }
                },
                onOpenInsights: { Task { @MainActor in push(.beaconInsights) } },
                onCreateBeacon: {
                    // Empty id = "create" — the editor resolves the real
                    // Beacon (or an empty create form) from GET /api/personas/me.
                    Task { @MainActor in push(.editPersona(personaId: "")) }
                },
                onOpenLink: { url in UIApplication.shared.open(url) }
            )
        case let .beaconProfile(handle):
            BeaconProfileView(
                mode: .visitor(handle: handle),
                onBack: { Task { @MainActor in pop() } },
                onOpenLink: { url in UIApplication.shared.open(url) }
            )
        case .editPersona:
            // The editor resolves the signed-in user's Beacon itself via
            // GET /api/personas/me, so the route payload is advisory only.
            EditPersonaView(
                onClose: { if !path.isEmpty { path.removeLast() } },
                onViewBeacon: { handle in Task { @MainActor in push(.beaconProfile(handle: handle)) } }
            )
        case let .composeBroadcast(personaId):
            ComposeBroadcastView(
                viewModel: .live(personaId: personaId) {
                    if !path.isEmpty { path.removeLast() }
                }
            ) {
                if !path.isEmpty { path.removeLast() }
            }
        case .beaconInsights:
            AudienceProfileView(
                onBack: { Task { @MainActor in pop() } },
                onComposeBroadcast: { personaId in
                    Task { @MainActor in push(.composeBroadcast(personaId: personaId)) }
                },
                onOpenEditPersona: {
                    Task { @MainActor in push(.editPersona(personaId: "")) }
                },
                onOpenBeacons: { Task { @MainActor in push(.beaconsFeed) } }
            )
        case let .composePost(intent):
            PulseComposeFlowView(
                prefillFeedIntent: PulseIntent(rawValue: intent),
                // No kind asked for (My posts' "New post"): on the words, as every Post while the new Pulse is on.
                opensOnWords: intent == PulseIntent.all.rawValue && PulseReinventedFlags.shared.isOn,
                onCancel: { pop() },
                onPosted: { _ in pop() }
            )
        case let .editPost(postId):
            PulseComposeFlowView(
                editingPostId: postId,
                onCancel: { pop() },
                onPosted: { _ in pop() }
            )
        case .gigsFeed:
            GigsFeedView(
                onOpenGig: { gigId in
                    Task { @MainActor in push(.gigDetail(gigId: gigId)) }
                },
                onCompose: { category in
                    Task { @MainActor in push(.composeGig(category: category.rawValue)) }
                },
                onOpenMap: { category in
                    Task { @MainActor in push(.tasksMap(categoryKey: category.rawValue)) }
                },
                onOpenSearch: { Task { @MainActor in push(.gigSearch) } },
                onBack: pop,
                onOpenSupportTrain: { trainId in
                    Task { @MainActor in push(.supportTrainDetail(supportTrainId: trainId)) }
                },
                onOpenMyTasks: { Task { @MainActor in push(.myTasks) } },
                onOpenMySupportTrains: { Task { @MainActor in push(.supportTrains) } }
            )
        case .gigSearch:
            GigSearchView(
                onOpenGig: { gigId in
                    Task { @MainActor in push(.gigDetail(gigId: gigId)) }
                },
                onBack: pop
            )
        case .universalSearch, .beaconSearch:
            universalSearch(tab: route == .beaconSearch ? .beacons : .all, push: push)
        case let .universalSearchFor(words):
            universalSearch(words: words, push: push)
        case let .gigDetail(gigId):
            GigDetailView(
                viewModel: GigDetailViewModel(gigId: gigId),
                onBack: { Task { @MainActor in pop() } },
                onOpenChat: { destination in
                    Task { @MainActor in
                        push(.chatConversation(destination))
                    }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in push(.publicProfile(userId: userId)) }
                }
            )
            .id(gigId)
            // It opens pages of its own over itself: compared by its task, the stack isn't laid out again and again.
            .pushedPage(gigId)
        case let .composeGig(category, checklist):
            GigComposeWizardView(preselectedCategoryKey: category, checklistLink: checklist) { gigId in
                // Replace the wizard with the gig's detail so Back goes
                // to the Gigs feed, not the success screen.
                path.removeAll { route in
                    if case .composeGig = route { return true }
                    return false
                }
                path.append(.gigDetail(gigId: gigId))
            }
        case let .quickPostGig(category):
            PostGigV1View(
                viewModel: PostGigV1ViewModel(
                    initialState: PostGigV1State(
                        form: PostGigV1Form(
                            category: GigsCategory(rawValue: category) ?? .all
                        )
                    )
                ),
                onClose: pop
            ) { gigId in
                path.removeAll { route in
                    if case .quickPostGig = route { return true }
                    return false
                }
                path.append(.gigDetail(gigId: gigId))
            }
        case let .nearbyMapForGigs(categoryKey):
            TasksMapView(
                viewModel: TasksMapViewModel(
                    initialCategory: GigsCategory(rawValue: categoryKey) ?? .all
                ),
                onOpenTask: { taskId in
                    Task { @MainActor in push(.gigDetail(gigId: taskId)) }
                },
                onCompose: { category in
                    Task { @MainActor in push(.composeGig(category: category.rawValue)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
        case .marketplace:
            MarketplaceView(
                onOpenListing: { listingId in
                    Task { @MainActor in push(.listingDetail(listingId: listingId)) }
                },
                onCompose: { Task { @MainActor in push(.composeListing) } },
                onBack: { Task { @MainActor in pop() } }
            )
            .pushedPage("marketplace")
        case let .listingDetail(listingId):
            ListingDetailView(
                viewModel: ListingDetailViewModel(listingId: listingId),
                onBack: { Task { @MainActor in pop() } },
                onMessage: { listing in
                    Task { @MainActor in
                        guard let sellerId = listing.userId else { return }
                        let name = listing.title ?? "Seller"
                        push(.chatConversation(InboxConversationDestination(
                            mode: .person(otherUserId: sellerId),
                            displayName: name,
                            initials: Self.initials(from: name),
                            identityKind: nil,
                            verified: false
                        )))
                    }
                },
                onOpenInbox: {
                    // The seller's own "Message" opens their Messages inbox.
                    rootTabs.selected = .messages
                },
                onViewOffers: { dto in
                    Task { @MainActor in
                        push(.listingOffers(listingId: dto.id, title: dto.title))
                    }
                },
                onEditListing: { dto in
                    Task { @MainActor in
                        push(.editListing(listingId: dto.id, jumpToStep: nil))
                    }
                },
                onFindSimilar: {
                    Task { @MainActor in
                        // Back to the marketplace this listing was opened from, else open it.
                        if path.contains(.marketplace) {
                            while let last = path.last, last != .marketplace {
                                path.removeLast()
                            }
                        } else {
                            push(.marketplace)
                        }
                    }
                },
                onOpenChat: { chat in push(.chatConversation(chat)) },
                onOpenItem: { push(.listingDetail(listingId: $0)) }
            )
            .pushedPage(listingId)
        case let .listingOffers(listingId, titleHint):
            ListingOffersView(
                viewModel: ListingOffersViewModel(
                    listingId: listingId,
                    listingTitleHint: titleHint,
                    onShareListing: {
                        let name = titleHint ?? "this listing"
                        systemSheet = .share(
                            items: ["Check out \(name) on Pantopus — \(InviteLinks.publicPageURLString(path: "/listing/\(listingId)"))"]
                        )
                    },
                    onOpenBuyer: { buyer in
                        Task { @MainActor in push(.publicProfile(userId: buyer.id)) }
                    },
                    onMessageBuyer: { offer in
                        guard let chat = ListingOffersViewModel.buyerChat(
                            for: offer, listingId: listingId, listingTitle: titleHint
                        ) else { return }
                        Task { @MainActor in push(.chatConversation(chat)) }
                    },
                    onEditPrice: {
                        Task { @MainActor in
                            push(.editListing(listingId: listingId, jumpToStep: .price))
                        }
                    }
                )
            )
            .pushedPage(listingId)
        case .composeListing:
            ListingComposeWizardView(
                onOpenListingDetail: listingCreatedHandler(push: push),
                onOpenPrivate: privatePostedHandler(push: push)
            )
        case let .editListing(listingId, jumpToStep):
            ListingComposeWizardView(
                mode: .edit(listingId: listingId, jumpToStep: jumpToStep),
                onListingUpdated: handleListingUpdated
            )
        case let .invoiceDetail(invoiceId):
            InvoiceDetailView(
                viewModel: InvoiceDetailViewModel(invoiceId: invoiceId)
            ) { Task { @MainActor in pop() } }
        case .notifications:
            NotificationsView(
                viewModel: NotificationsViewModel()
            ) { Task { @MainActor in pop() } }
        case let .notificationsZone(context):
            NotificationsView(
                viewModel: NotificationsViewModel(initialContext: context)
            ) { Task { @MainActor in pop() } }
        case let .connections(initialTab):
            ConnectionsView(
                viewModel: ConnectionsViewModel(
                    initialTab: initialTab,
                    onMessage: { target in
                        Task { @MainActor in
                            push(.chatConversation(InboxConversationDestination(
                                mode: .person(otherUserId: target.userId),
                                displayName: target.displayName,
                                initials: target.initials,
                                identityKind: nil,
                                verified: target.verified
                            )))
                        }
                    },
                    // The search of people, as on Android and the website; the contacts are for inviting somebody.
                    onFindPeople: { Task { @MainActor in push(.universalSearch) } },
                    onInvite: { showFindPeople = true },
                    onOpenProfile: { userId in
                        Task { @MainActor in push(.publicProfile(userId: userId)) }
                    },
                    onOpenBlockedUsers: { Task { @MainActor in push(.blockedUsers) } }
                )
            )
        case .supportTrains:
            SupportTrainsView(
                viewModel: SupportTrainsViewModel(
                    onStartTrain: {
                        Task { @MainActor in push(.startSupportTrain) }
                    },
                    onOpenTrain: { trainId in
                        Task { @MainActor in push(.supportTrainDetail(supportTrainId: trainId)) }
                    },
                    onSearch: {
                        Task { @MainActor in push(.searchSupportTrains) }
                    }
                )
            )
        case .searchSupportTrains:
            SupportTrainsSearchView(
                viewModel: SupportTrainsSearchViewModel(
                    onOpenTrain: { trainId in
                        Task { @MainActor in push(.supportTrainDetail(supportTrainId: trainId)) }
                    },
                    onCancel: { pop() }
                )
            )
        case .startSupportTrain:
            StartSupportTrainWizardView(
                onDismiss: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                    }
                },
                onOpenTrain: { trainId in
                    // After publish we land on the participant detail —
                    // the organizer who just launched the train can
                    // open the review queue from the dock overflow.
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        path.append(.supportTrainDetail(supportTrainId: trainId))
                    }
                }
            )
        case let .supportTrainDetail(supportTrainId):
            SupportTrainDetailView(
                viewModel: SupportTrainDetailViewModel(trainId: supportTrainId),
                onBack: { Task { @MainActor in pop() } },
                onOpenManage: {
                    // P4.3 / A13.13 — the A10.9 dock-overflow lands on
                    // the organizer Manage Train surface (was wired to
                    // the review-signups queue as a stub before A13.13
                    // shipped).
                    Task { @MainActor in
                        push(.manageTrain(trainId: supportTrainId))
                    }
                },
                onShare: {
                    systemSheet = .share(
                        items: [SupportTrainShareText.message(trainId: supportTrainId, asOrganizer: false)]
                    )
                },
                onSignUp: {
                    // S1 — the reserve sheet is owned by the detail
                    // screen itself (`ReserveSlotSheet`), which posts
                    // `POST …/slots/:slotId/reserve`. Nothing to push.
                },
                onEditSignup: { reservation, zone in
                    Task { @MainActor in
                        push(.editSignup(supportTrainId: supportTrainId, reservation: reservation, timeZoneId: zone))
                    }
                },
                // Edit slot, Send a card and Join as backup have no backend
                // route yet, so they aren't wired and the screen hides them
                // (Leave / Mark delivered cover a helper's own slot).
                onMessageHost: { host in
                    Task { @MainActor in push(Self.chatRoute(toHost: host)) }
                },
                onOpenChat: { destination in
                    Task { @MainActor in push(.chatConversation(destination)) }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in push(.publicProfile(userId: userId)) }
                }
            )
        case let .reviewSignups(supportTrainId):
            ReviewSignupsView(
                viewModel: ReviewSignupsViewModel(
                    supportTrainId: supportTrainId,
                    onShareTrain: {
                        systemSheet = .share(
                            items: [SupportTrainShareText.message(trainId: supportTrainId, asOrganizer: false)]
                        )
                    },
                    onConfirm: { reservationId in
                        // S1 — the optimistic row flip is paired with the
                        // real `POST …/reservations/:reservationId/confirm`
                        // (`backend/routes/supportTrains.js:3214`).
                        Task { @MainActor in
                            _ = try? await APIClient.shared.request(
                                SupportTrainActionsEndpoints.confirmDelivery(
                                    supportTrainId: supportTrainId,
                                    reservationId: reservationId
                                ),
                                as: EmptyResponse.self
                            )
                        }
                    },
                    onMessage: { reservation in
                        Task { @MainActor in push(.chatConversation(Self.chatDestination(toHelper: reservation))) }
                    },
                    onEdit: { reservation in
                        Task { @MainActor in
                            push(.editSignup(supportTrainId: supportTrainId, reservation: reservation))
                        }
                    }
                )
            )
        case let .editSignup(supportTrainId, reservation, timeZoneId):
            EditSignupFormView(supportTrainId: supportTrainId, reservation: reservation, timeZoneId: timeZoneId) {
                if !path.isEmpty { path.removeLast() }
            }
        case let .manageTrain(trainId):
            ManageTrainView(
                viewModel: ManageTrainViewModel(trainId: trainId),
                onClose: { Task { @MainActor in if !path.isEmpty { path.removeLast() } } },
                // The deleted train's detail underneath could only show "not
                // found", so a delete leaves it too.
                onDeleted: {
                    Task { @MainActor in
                        pop()
                        if path.last == .supportTrainDetail(supportTrainId: trainId) { path.removeLast() }
                    }
                },
                // Someone who isn't an organizer gets the train's own page, as on the web.
                onNotOrganizer: {
                    Task { @MainActor in
                        pop()
                        if path.last != .supportTrainDetail(supportTrainId: trainId) {
                            push(.supportTrainDetail(supportTrainId: trainId))
                        }
                    }
                },
                // Invite shares the train, as the detail's Share does.
                // Analytics and Edit dates have no backend / native editor
                // yet, so they aren't wired and their rows are hidden.
                onInviteHelpers: { _ in
                    systemSheet = .share(
                        items: [SupportTrainShareText.message(trainId: trainId, asOrganizer: true)]
                    )
                }
            )
        case .discoverHub:
            DiscoverHubView(
                viewModel: DiscoverHubViewModel(
                    onSelect: { target in
                        Task { @MainActor in
                            switch target {
                            case let .person(userId, _):
                                push(.publicProfile(userId: userId))
                            case let .business(businessId, _):
                                push(.businessProfile(businessId: businessId))
                            case let .gig(gigId):
                                push(.gigDetail(gigId: gigId))
                            case let .listing(listingId):
                                push(.listingDetail(listingId: listingId))
                            case let .post(postId):
                                push(.pulsePost(postId: postId))
                            case .seeAllPeople:
                                push(.connections(initialTab: nil))
                            case .seeAllBusinesses:
                                push(BusinessMapFlags.shared.isOn ? .businessMap : .discoverBusinesses)
                            case .seeAllGigs:
                                push(.gigsFeed)
                            case .seeAllListings:
                                push(.marketplace)
                            case .seeAllPosts:
                                push(.pulseFeed)
                            }
                        }
                    },
                    onOpenMap: { Task { @MainActor in push(.explore) } }
                )
            )
        case .discoverBusinesses:
            DiscoverBusinessesView(
                viewModel: DiscoverBusinessesViewModel { target in
                    Task { @MainActor in
                        switch target {
                        case let .business(businessId, _):
                            push(.businessProfile(businessId: businessId))
                        case .setHomeAddress:
                            push(.addHome)
                        case .inviteBusiness:
                            let draft = MailDraft(
                                subject: "Join Pantopus",
                                body: "I'd love to see your business on Pantopus — people near me are "
                                    + "looking for trusted local pros. \(PersonalInviteLink.shared.url.absoluteString)"
                            )
                            if MailDraft.canSendMail {
                                systemSheet = .mail(draft)
                            } else if let url = draft.mailtoURL {
                                UIApplication.shared.open(url)
                            }
                        }
                    }
                }
            )
        case .myBids:
            MyBidsView(
                viewModel: MyBidsViewModel(
                    onOpenBid: { bid in
                        Task { @MainActor in
                            if let gigId = bid.gigId {
                                push(.gigDetail(gigId: gigId))
                            }
                        }
                    },
                    onBrowseTasks: {
                        Task { @MainActor in push(.gigsFeed) }
                    },
                    onMessageClient: { bid in
                        Task { @MainActor in
                            guard let posterId = bid.gig?.userId else { return }
                            push(.chatConversation(InboxConversationDestination(
                                mode: .person(otherUserId: posterId),
                                displayName: bid.gig?.title ?? "Conversation",
                                initials: "··",
                                identityKind: nil,
                                verified: false
                            )))
                        }
                    }
                    // Edit-bid + Leave-review are presented as sheets from
                    // inside the screen (P3.4) — no router wiring needed.
                )
            )
        case .offers:
            OffersView(
                viewModel: OffersViewModel(
                    onOpenOfferDetail: { dto in
                        guard let gigId = dto.gigId ?? dto.gig?.id else { return }
                        Task { @MainActor in push(.gigDetail(gigId: gigId)) }
                    },
                    onBrowseListings: { Task { @MainActor in push(.marketplace) } },
                    onPostTask: { Task { @MainActor in push(.quickPostGig(category: GigsCategory.all.rawValue)) } }
                )
            )
        case .myTasks:
            MyTasksView(
                viewModel: MyTasksViewModel(
                    onOpenTask: { dto in
                        push(.gigDetail(gigId: dto.id))
                    },
                    onOpenBids: { dto in
                        // Bids live inside the owner's gig detail (the
                        // "Review bids" section). Android mirrors this.
                        push(.gigDetail(gigId: dto.id))
                    },
                    onEditTask: { dto in
                        push(.editGig(gigId: dto.id))
                    },
                    onMessageWorker: { dto in
                        push(.gigDetail(gigId: dto.id))
                    },
                    onLeaveReview: { dto in
                        push(.gigDetail(gigId: dto.id))
                    },
                    onPostTask: {
                        push(.composeGig(category: GigsCategory.all.rawValue))
                    },
                    onRepost: { _ in
                        push(.composeGig(category: GigsCategory.all.rawValue))
                    },
                    onRebook: { gig in
                        push(.composeGig(category: GigsCategory.from(backendKey: gig.category).rawValue))
                    }
                )
            )
        case let .editGig(gigId):
            PostGigV1View(
                viewModel: PostGigV1ViewModel(editGigId: gigId),
                onClose: pop
            ) { savedGigId in
                // Replace the editor with the gig's detail so Back lands
                // on My tasks, not the editor we just left.
                path.removeAll { route in
                    if case .editGig = route { return true }
                    return false
                }
                path.append(.gigDetail(gigId: savedGigId))
            }
        case let .chatConversation(dest):
            ChatConversationView(
                viewModel: ChatConversationViewModel(
                    mode: Self.chatMode(for: dest.mode),
                    counterparty: Self.chatCounterparty(for: dest),
                    currentUserId: currentUserId,
                    initialTopic: dest.initialTopic,
                    asBusinessUserId: dest.asBusinessUserId
                ),
                mode: dest.kind,
                roomPersonUserId: dest.personUserId,
                onOpenProfile: { userId in
                    Task { @MainActor in push(.publicProfile(userId: userId)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
            // The whole screen has no tab bar; beside the Mailbox, the bar stays.
            .hidesTabBar(!mailSideBySide)
        case .menu:
            SettingsView(
                onClose: { Task { @MainActor in pop() } },
                onEditProfile: { Task { @MainActor in push(.editProfile) } },
                onOpenVerificationHomes: { Task { @MainActor in path.append(.myHomes) } },
                onOpenReviewClaims: {
                    // Close the settings sheet/screen then push the admin
                    // queue at the Hub level so its top-bar back chevron
                    // returns to the Hub root, not back into Settings.
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.reviewClaims)
                    }
                },
                onOpenWallet: {
                    // Same close-then-push pattern as reviewClaims: the
                    // wallet is a top-level destination, not a sub-route
                    // of Settings, so back from it returns to the Hub.
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.wallet)
                    }
                },
                // The audience profile lives in the profile cover's stack;
                // closing the cover returns here.
                onOpenAudienceProfile: { onOpenProfileScreen(.audienceProfile) },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case .helpCenter:
            HelpCenterView { Task { @MainActor in pop() } }
        case .guidanceTips:
            GuidanceTipsView { Task { @MainActor in pop() } }
        case .professionalProfile:
            // Opened by a link in the Mail tab, whose fold draws its pages anew: what is typed stays.
            ProfessionalProfileView(viewModel: mailScreenModels.model(for: route) { ProfessionalProfileViewModel() }) {
                Task { @MainActor in pop() }
            }
        case .paymentsSettings:
            SettingsView(
                initialRoute: .payments,
                onClose: { Task { @MainActor in pop() } },
                onEditProfile: { Task { @MainActor in push(.editProfile) } },
                onOpenVerificationHomes: { Task { @MainActor in path.append(.myHomes) } },
                onOpenReviewClaims: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.reviewClaims)
                    }
                },
                onOpenWallet: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.wallet)
                    }
                },
                onOpenAudienceProfile: { onOpenProfileScreen(.audienceProfile) },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case .securityDevices:
            // Opens Settings on Devices & sessions; its Back closes Settings.
            SettingsView(
                initialRoute: .securityDevices,
                onClose: { Task { @MainActor in pop() } },
                onEditProfile: { Task { @MainActor in push(.editProfile) } },
                onOpenVerificationHomes: { Task { @MainActor in path.append(.myHomes) } },
                onOpenReviewClaims: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.reviewClaims)
                    }
                },
                onOpenWallet: {
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        push(.wallet)
                    }
                },
                onOpenAudienceProfile: { onOpenProfileScreen(.audienceProfile) },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case .editProfile:
            // `EditProfileView` reads `@Environment(\.dismiss)` and uses
            // it for both Close and save-success pop. Inside a
            // NavigationStack push, `dismiss()` pops to the previous
            // route, so wiring an explicit `onClose` is unnecessary.
            EditProfileView { push(.myHomes) }
        case .reviewClaims:
            ReviewClaimsView(
                viewModel: ReviewClaimsViewModel { claimId in
                    Task { @MainActor in push(.reviewClaimDetail(claimId: claimId)) }
                }
            )
        case let .reviewClaimDetail(claimId):
            ReviewClaimDetailView(
                viewModel: ReviewClaimDetailViewModel(claimId: claimId)
            ) { Task { @MainActor in pop() } }
        case .mailboxSearch:
            MailboxSearchView(
                viewModel: mailScreenModels.model(for: route) {
                    MailboxSearchViewModel(
                        onOpenMail: { mailId in
                            Task { @MainActor in
                                // In the Mail tab, beside the search on the open Duo.
                                if mode == .mailbox {
                                    openFromMailbox(.mailItemDetail(mailId: mailId))
                                } else {
                                    push(.mailItemDetail(mailId: mailId))
                                }
                            }
                        },
                        onCancel: {
                            Task { @MainActor in
                                if mode == .mailbox {
                                    path.closeMailSearch(sideBySide: mailSideBySide)
                                } else if !path.isEmpty {
                                    path.removeLast()
                                }
                            }
                        }
                    )
                }
            )
        case let .placeholder(label):
            NotYetAvailableView(tabName: label, icon: .info)
        // Wave A — pre-staged placeholder destinations. When an A.x screen
        // ships, swap its single line below for the real view.
        case let .todayDetail(briefingDeliveryId, briefingKind):
            TodayDetailView(
                viewModel: TodayDetailViewModel(
                    briefingDeliveryId: briefingDeliveryId,
                    requestedKind: briefingKind
                ),
                onBack: pop,
                onShare: { text in systemSheet = .share(items: [text]) },
                onMore: { push(.menu) },
                onManage: { push(.notificationSettings) }
            )
        case let .propertyDetails(homeId):
            PropertyDetailsView(
                homeId: homeId,
                onBack: { Task { @MainActor in pop() } },
                onRequestCorrection: {
                    Task { @MainActor in push(.propertyCorrection(homeId: homeId)) }
                }
            )
        case let .addGuest(homeId):
            // A13.1 — Add Guest form, pushed from the guest-pass manager's
            // FAB (the Members screen's Guests tab opens that manager).
            AddGuestFormView(
                viewModel: AddGuestFormViewModel(homeId: homeId)
            )
        case let .guestPasses(homeId):
            // A13.6 — Guest-pass manager. The FAB pushes the Add Guest
            // form; popping back re-fetches so the new pass appears.
            GuestPassesListView(homeId: homeId) {
                Task { @MainActor in push(.addGuest(homeId: homeId)) }
            }
        case let .transferOwnership(homeId):
            let transferUser: UserDTO? = {
                if case let .signedIn(user) = auth.state { return user }
                return nil
            }()
            TransferOwnershipView(
                viewModel: TransferOwnershipViewModel(
                    homeId: homeId,
                    currentUserId: transferUser?.id,
                    currentUserName: transferUser?.displayName ?? MadeUpUsername.chosen(transferUser?.username)
                )
            ) {
                // Handed over: past the owners' list too, which only owners may open.
                pop()
                if path.last == .homeOwners(homeId: homeId) { pop() }
            }
        case let .tasksMap(categoryKey):
            TasksMapView(
                viewModel: TasksMapViewModel(
                    initialCategory: GigsCategory(rawValue: categoryKey) ?? .all
                ),
                onOpenTask: { taskId in
                    Task { @MainActor in push(.gigDetail(gigId: taskId)) }
                },
                onCompose: { category in
                    Task { @MainActor in push(.composeGig(category: category.rawValue)) }
                },
                onBack: pop
            )
        case .explore:
            ExploreMapView(
                focus: savedPlaceMapFocus,
                onOpenEntity: { entity in
                    Task { @MainActor in
                        switch entity.kind {
                        case .task: push(.gigDetail(gigId: entity.id))
                        case .item: push(.listingDetail(listingId: entity.id))
                        case .post: push(.pulsePost(postId: entity.id))
                        case .spot: push(.businessProfile(businessId: entity.id))
                        // `homes` markers are neighborhood addresses, not
                        // homes the viewer owns — the backend has no
                        // viewer-facing detail route for someone else's
                        // home, so the tap selects the pin and the rail
                        // card carries the address + locality.
                        case .home: break
                        }
                    }
                },
                onBack: { pop() },
                onOpenSaved: { Task { @MainActor in push(.savedPlaces) } }
            )
        case .placeArrival:
            PendingPlaceView(
                viewModel: PendingPlaceViewModel(userId: currentUserId) {
                    if case let .signedIn(user) = auth.state { return user.id }
                    return nil
                },
                onDone: { pop() },
                onToday: {
                    pop()
                    router.handle(path: "/app/today", expectedUserID: currentUserId)
                },
                // From the signed-in "Save a place" entry the list is already
                // underneath; return to it rather than stacking a second one.
                onSavedPlaces: { path.contains(.savedPlaces) ? pop() : push(.savedPlaces) },
                onSetUpHome: { address in push(.addHomeAt(address: address)) }
            )
        case .savePlace:
            PlaceLaunchView(
                onSignIn: { pop() },
                onCreateAccount: { pop() },
                onSavePreview: {
                    if path.last == .savePlace { path.removeLast() }
                    path.append(.placeArrival)
                },
                onAddHome: { address in path.append(.addHomeAt(address: address)) }
            )
        case .savedPlaces:
            SavedPlacesView(
                viewModel: SavedPlacesViewModel(
                    onBack: { Task { @MainActor in pop() } },
                    onExplore: { Task { @MainActor in pop() } },
                    onSavePlace: { Task { @MainActor in push(.savePlace) } },
                    onOpenMap: { latitude, longitude, label in
                        Task { @MainActor in
                            savedPlaceMapFocus = ExploreMapFocus(latitude: latitude, longitude: longitude, label: label)
                            while let last = path.last, last != .explore {
                                path.removeLast()
                            }
                            if !path.contains(.explore) {
                                path.append(.explore)
                            }
                        }
                    }
                )
            )
        case .mailboxRoot:
            makeMailboxRoot(push: push)
        case .communityMail:
            CommunityMailView(viewModel: mailScreenModels.model(for: route) { CommunityMailViewModel { pop() } })
        case .homeRecords:
            HomeRecordsView(
                viewModel: mailScreenModels.model(for: route) {
                    HomeRecordsViewModel(
                        onBack: { pop() },
                        onOpenMail: { mailId in
                            Task { @MainActor in push(.mailItemDetail(mailId: mailId)) }
                        }
                    )
                }
            )
        case let .ceremonialMail(draft):
            CeremonialMailWizardView(
                viewModel: mailScreenModels.model(for: route) { CeremonialMailViewModel(draft: draft) },
                onDismiss: { Task { @MainActor in pop() } },
                onOpenMail: { _ in Task { @MainActor in pop() } }
            )
            // Another letter from the assistant opens its own wizard, not the one already up.
            .id(draft)
        case let .ceremonialMailOpen(mailId):
            CeremonialMailOpenView(
                viewModel: mailScreenModels.model(for: route) { CeremonialMailOpenViewModel(mailId: mailId) },
                onBack: { Task { @MainActor in pop() } },
                onWriteBack: { _ in Task { @MainActor in push(.ceremonialMail()) } }
            )
        case let .mailWelcome(mail) where LaunchFeatures.cardTable:
            // The welcome letter arrives on the table (plan Part 10); out of its envelope it reads on the letter page.
            CardTableLetterHost(
                model: mailScreenModels.model(for: route) { CardTableModel.welcomeLetter() },
                onOpen: {
                    Task { @MainActor in
                        NotificationCenter.default.post(name: .mailboxMailViewed, object: mail.id)
                        if !path.isEmpty { path.removeLast() }
                        push(.mailItemDetail(mailId: mail.id))
                    }
                },
                onClose: { Task { @MainActor in pop() } }
            )
            .hidesTabBar()
        case let .mailWelcome(mail):
            CeremonialMailOpenView(
                viewModel: mailScreenModels.model(for: route) { CeremonialMailOpenViewModel(sealed: mail) },
                onBack: { Task { @MainActor in pop() } },
                onWriteBack: { _ in },
                onLetterOpened: {
                    // Once its seal breaks the welcome letter reads on the
                    // letter page, in place of the porch (Back returns to Mail).
                    // The letter page opens it, so the Mailbox draws it opened.
                    Task { @MainActor in
                        NotificationCenter.default.post(name: .mailboxMailViewed, object: mail.id)
                        if !path.isEmpty { path.removeLast() }
                        push(.mailItemDetail(mailId: mail.id))
                    }
                }
            )
            // The welcome moment is full screen: no tab bar (founder, 11-09).
            .hidesTabBar()
        case .mailRoutingQueue:
            MailRoutingQueueView(viewModel: mailScreenModels.model(for: route) { MailRoutingQueueViewModel() }) {
                Task { @MainActor in pop() }
            }
        case let .christmasCards(design, toUserId, toName, samePicture, draft):
            HolidayCardFlowView(
                viewModel: mailScreenModels.model(for: route) {
                    HolidayCardFlowViewModel(
                        fromName: MailPieceRecipient.personName,
                        designId: design,
                        to: toUserId.map { ($0, toName ?? "") },
                        keepsPicture: samePicture,
                        draft: draft
                    )
                },
                asksForSent: mode != .mailbox,
                onSeeInSent: { cardId in Task { @MainActor in seeInSent(cardId) } },
                onDone: {
                    Task { @MainActor in
                        // Sent from a card's page ("Send {first name} a card"): Done goes to the Mailbox, as on web,
                        // not back to that card; Back before sending still returns to it.
                        if toUserId != nil, path.routes.count >= 2,
                           case .mailItemDetail = path.routes[path.routes.count - 2] {
                            path.removeLast(2)
                        } else {
                            pop()
                        }
                    }
                },
                onClose: { Task { @MainActor in pop() } }
            )
            .id(draft)
        case .cardSheet:
            CardSheetView(
                typed: mailScreenModels.model(for: route) { CardSheetTyped() },
                onOpen: { kind, going in push(.card(kind, going)) },
                onMade: { push(.cardPage(.made)) },
                onBack: { pop() }
            )
        case let .cardPage(page):
            CardPageView(
                model: mailScreenModels.model(for: route) {
                    CardPageModel(page: page, account: currentUserId, fromName: HolidayCardWords.ownFirstName)
                },
                onSheet: {
                    pop()
                    if path.last != .cardSheet { push(.cardSheet) }
                },
                onBack: { pop() }
            )
        case let .mailSentCard(id):
            MailSentPieceView(
                viewModel: mailScreenModels.model(for: route) { MailSentPieceViewModel(id: id) },
                onSendThisCard: { design in
                    Task { @MainActor in push(.christmasCards(design: design, samePicture: true)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
            // A notice that swaps one open Sent page for another gets a fresh page,
            // not the first piece's view model.
            .id(id)
        case .mailParty:
            MailPartyView(
                viewModel: mailScreenModels.model(for: route) {
                    MailPartyViewModel { mailId in Task { @MainActor in push(.mailItemDetail(mailId: mailId)) } }
                }
            ) { Task { @MainActor in pop() } }
        case .mailboxMap:
            MailboxMapView(viewModel: mailScreenModels.model(for: route) { MailboxMapViewModel() }) { pop() }
        case .vacationHold:
            VacationHoldView(
                // Keep the `onBack:` label: as a trailing closure it binds to
                // the last closure (`onPickToDate`) and Back does nothing.
                // swiftlint:disable:next trailing_closure
                viewModel: mailScreenModels.model(for: route) { VacationHoldViewModel(onBack: { pop() }) }
            )
        case let .mailDay(variant):
            // Keep the `onClose:` label: as a trailing closure it binds to
            // `onSeeHistory` and Back does nothing.
            // swiftlint:disable:next trailing_closure
            MailDayView(viewModel: mailScreenModels.model(for: route) { MailDayViewModel(variant: variant) }, onClose: { pop() })
        case .wallet:
            wallet(push: push)
        case let .walletAt(asked):
            wallet(opening: asked, push: push)
        case let .settingsAt(page):
            SettingsView(
                initialRoute: page,
                onClose: { Task { @MainActor in pop() } },
                // "Delete account" found by a search: money in the wallet has to come out first.
                onOpenWallet: { Task { @MainActor in push(.wallet) } },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case .walletActivityList:
            WalletActivityListView(
                viewModel: WalletActivityListViewModel(),
                onBack: pop
            )
        case let .insights(asked):
            InsightsPage(asked: asked) { pop() }
        case .receivedInvoices:
            ReceivedInvoicesView(viewModel: ReceivedInvoicesViewModel { invoiceId in
                Task { @MainActor in push(.invoiceDetail(invoiceId: invoiceId)) }
            })
        case .orderBookShop:
            orderBookShop(push: push)
        case let .businessSetupHub(businessId, kind):
            BusinessSetupHubView(kind: kind, businessId: businessId, push: push)
        case .customerHub:
            // The old "Orders & receipts" is the hub's Receipts segment on "All", the list it was.
            activityHub(segment: .receipts, receiptsStart: .all, push: push)
        case let .activityHub(segment):
            // "Active now" picked in the sidebar over the hub's own row: the segment it names.
            activityHub(segment: segment, push: push)
                .id(segment)

        // MARK: - B1.6 batch-2 routing seam
        // Placeholder destinations. Each screen prompt (B2–B5) swaps the one
        // line below for its real view without editing the route declarations.
        case .stamps:
            StampsView(viewModel: mailScreenModels.model(for: route) { StampsViewModel { pop() } })
        case let .mailTask(taskId):
            // A17.12 — Mail-derived task detail. Source-mail + next-up
            // taps push the originating mail item onto this same stack.
            MailTaskView(
                viewModel: mailScreenModels.model(for: route) {
                    MailTaskViewModel(
                        taskId: taskId,
                        onOpenMail: { mailId in
                            Task { @MainActor in push(.mailItemDetail(mailId: mailId)) }
                        },
                        onBack: { if !path.isEmpty { path.removeLast() } }
                    )
                }
            )
        case let .mailTaskList(mailId, mailSubject, mailSender):
            // A17.12 (list) — every mail-linked task, plus the
            // create-from-mail form when the route carries a mail id.
            MailTaskListView(
                viewModel: mailScreenModels.model(for: route) {
                    MailTaskListViewModel(
                        mailId: mailId,
                        mailSubject: mailSubject,
                        mailSender: mailSender,
                        onOpenTask: { taskId in
                            Task { @MainActor in push(.mailTask(taskId: taskId)) }
                        },
                        onBack: { if !path.isEmpty { path.removeLast() } },
                        onPostAsNeighborTask: { sourceMailId in
                            // A17.8 — RN's "Post as Neighbor Task Instead"
                            // (`mailbox/tasks.tsx:236`) always escalates in
                            // post-delivery mode.
                            Task { @MainActor in
                                push(.packageGig(mailId: sourceMailId, isPreDelivery: false))
                            }
                        }
                    )
                }
            )
        case let .mailTranslation(mailId):
            MailTranslationView(
                viewModel: mailScreenModels.model(for: route) { MailTranslationViewModel(mailId: mailId) },
                onBack: { if !path.isEmpty { path.removeLast() } },
                onReply: { _ in Task { @MainActor in push(.placeholder(label: "Reply in English")) } }
            )
        case let .unboxing(mailId):
            // A17.14 — the capture flow loads the real `MailPackage` row for
            // `mailId` and every action writes to `/api/mailbox/v2/p2`.
            // Without a mail id there is nothing to persist, and the screen
            // says so rather than projecting a fixture.
            let openDrawer: @MainActor () -> Void = {
                Task { @MainActor in push(.mailboxVault) }
            }
            UnboxingView(
                viewModel: mailScreenModels.model(for: route) { UnboxingViewModel(mailId: mailId, onOpenDrawer: openDrawer) }
            ) { if !path.isEmpty { path.removeLast() } }
        case let .packageGig(mailId, isPreDelivery):
            // A17.8 → "Ask a Neighbor" — posts the package-help gig via
            // `POST /api/mailbox/v2/p2/package/:mailId/gig` and deep-links
            // into the created gig, matching RN `mailbox/gig.tsx`.
            PackageGigView(
                viewModel: mailScreenModels.model(for: route) {
                    PackageGigViewModel(
                        mailId: mailId,
                        isPreDelivery: isPreDelivery,
                        onBack: { if !path.isEmpty { path.removeLast() } },
                        onOpenGig: { gigId in
                            Task { @MainActor in push(.gigDetail(gigId: gigId)) }
                        }
                    )
                }
            )
        case .earn:
            let models = mailScreenModels.model(for: route) { EarnScreenModels() }
            EarnView(
                viewModel: models.earnings,
                offersViewModel: models.offers,
                onBack: pop,
                onHelp: { Task { @MainActor in push(.helpCenter) } },
                onCashOut: { Task { @MainActor in push(.paymentsSettings) } },
                onBrowseTasks: { Task { @MainActor in push(.gigsFeed) } },
                onReferNeighbor: { Task { @MainActor in push(.placeholder(label: "Refer someone")) } },
                onOfferService: { Task { @MainActor in push(.professionalProfile) } },
                onManagePayout: { Task { @MainActor in push(.paymentsSettings) } },
                onAddBank: { Task { @MainActor in push(.paymentsSettings) } },
                onOpenTaxDocs: { Task { @MainActor in push(.placeholder(label: "Tax documents")) } }
            )
        case let .businessOwner(businessId):
            businessOwnerScreen(businessId: businessId, push: push)
        case let .businessOwnerAt(businessId, opening):
            businessOwnerScreen(businessId: businessId, opening: opening, push: push)
        case let .businessMailOffers(businessId, starts):
            businessMailOffersScreen(businessId: businessId, starts: starts, push: push)
        case let .businessTeam(businessId):
            BusinessTeamView(businessId: businessId) { push(.publicProfile(userId: $0)) }
        case let .businessPaymentsOwner(businessId):
            BusinessPaymentsView(businessId: businessId)
        case let .businessInvoicesOwner(businessId):
            BusinessInvoicesView(businessId: businessId) {
                push(.businessPaymentsOwner(businessId: businessId))
            }
        case let .businessMoney(businessId):
            BusinessMoneyView(
                businessId: businessId,
                onOpenInvoices: { push(.businessInvoicesOwner(businessId: businessId)) },
                onOpenStatement: { push(.businessStatement(businessId: businessId)) },
                onOpenCustomers: { push(.businessCustomers(businessId: businessId, filter: "all")) },
                onOpenPayouts: { push(.businessPaymentsOwner(businessId: businessId)) }
            )
        case let .businessStatement(businessId):
            BusinessStatementView(businessId: businessId)
        case let .businessCustomers(businessId, filter):
            BusinessCustomersView(
                businessId: businessId,
                filter: BusinessCustomerFilter(rawValue: filter) ?? .all,
                onOpenPayouts: { push(.businessPaymentsOwner(businessId: businessId)) },
                // Wave F: Message, Send quote and a quote's chat, as the business.
                onOpenChat: { destination in push(.chatConversation(destination)) }
            )
        case let .businessLegal(businessId):
            BusinessLegalView(businessId: businessId)
        case .businessMap:
            businessMap(push: push)
        case let .businessMapAt(opening):
            businessMap(opening: opening, push: push)
        case let .claimListing(candidateId):
            CreateBusinessWizardView(
                claimCandidateId: candidateId,
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { businessId in
                    // The wizard goes (the map stays under it), and the claimed business opens in Business Mode.
                    Task { @MainActor in
                        pop()
                        rootTabs.openBusinessMode(businessId)
                    }
                },
                onOpenDocumentUpload: { businessId in
                    Task { @MainActor in
                        pop()
                        push(.businessOwner(businessId: businessId))
                        push(.businessLegal(businessId: businessId))
                    }
                }
            )
        case let .claimBusiness(businessId):
            CreateBusinessWizardView(
                claimBusinessId: businessId,
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { _ in Task { @MainActor in pop() } },
                onOpenDocumentUpload: { businessId in
                    Task { @MainActor in
                        pop()
                        push(.businessLegal(businessId: businessId))
                    }
                }
            )
        case let .businessFile(businessId):
            BusinessFileView(businessId: businessId) { push(.editBusinessPage(businessId: businessId)) }
        case let .businessLocations(businessId):
            BusinessLocationsView(businessId: businessId)
        case let .businessActivity(businessId):
            BusinessActivityLogView(businessId: businessId)
        case let .businessQuotes(businessId):
            BusinessQuotesListView(
                businessId: businessId,
                onOpenChat: { push(.chatConversation($0)) },
                onOpenRequest: { push(.dispatchDetail(id: $0, businessId: businessId)) },
                onOpenLocal: { push(.localRequests($0)) }
            )
        case let .businessCatalog(businessId, itemId):
            BusinessCatalogView(
                businessId: businessId,
                itemId: itemId,
                onBack: { pop() },
                onOpenLocations: { push(.businessLocations(businessId: businessId)) },
                onOpenPayments: { push(.businessPaymentsOwner(businessId: businessId)) },
                onEditPage: { push(.editBusinessPage(businessId: businessId)) }
            )
        case let .businessOrders(businessId, orderId):
            BusinessOrdersView(
                businessId: businessId,
                orderId: orderId,
                onBack: { pop() },
                onOpenPayments: { push(.businessPaymentsOwner(businessId: businessId)) }
            )
        case let .order(id):
            OrderTrackerView(orderId: id) { pop() }
        case let .dispatchDetail(id, businessId):
            requestPage(id: id, businessId: businessId, push: push)
                .id("\(id)|\(businessId ?? "")")
                .pushedPage("\(id)|\(businessId ?? "")")
        case let .localRequests(.settings(businessId)):
            LocalRequestSettingsView(businessId: businessId, onBack: { pop() }, onOpen: { push($0) })
                .id(businessId)
                .pushedPage(businessId)
        case let .localRequests(.request(businessId, lead)):
            LocalRequestView(
                businessId: businessId,
                lead: lead,
                onBack: { pop() },
                onOpenTask: { push(.gigDetail(gigId: lead.id)) }
            )
            .id(lead.id)
            .pushedPage(lead.id)
        case let .compareBids(gigId, bidId):
            CompareBidsScreen(gigId: gigId, opensBid: bidId, onBack: { pop() }, onOpenProfile: { push(.publicProfile(userId: $0)) })
                .id("\(gigId)|\(bidId ?? "")")
                .pushedPage("\(gigId)|\(bidId ?? "")")
        case let .gigTalk(gigId, talkId):
            GigTalkScreen(gigId: gigId, talkId: talkId, onBack: { pop() }, onOpenProfile: { push(.publicProfile(userId: $0)) })
                .id(talkId)
                .pushedPage(talkId)
        case let .visitRequest(id):
            VisitRequestView(id: id) { pop() }.id(id).pushedPage(id)
        case let .deal(id):
            DealPageView(id: id) { pop() }.id(id).pushedPage(id)
        case let .homeSearch(id):
            HomeSearchPage(id: id) { pop() }.id(id).pushedPage(id)
        case let .dealRecap(period):
            DealRecapView(period) { pop() }.pushedPage(period)
        case .findWork:
            FindWorkScreen { pop() }.pushedPage("work")
        case let .dealStart(start):
            DealStartScreen(start: start) { pop() }.pushedPage(start)
        case let .findItem(start):
            FindItemScreen(start: start) { pop() }.pushedPage(start)
        case let .listingPart(id, part):
            ListingPartScreen(listingId: id, part: part) { pop() }
                .id("\(id)|\(part)")
                .pushedPage("\(id)|\(part)")
        case let .table(id):
            // Another table's notice in the place of this one is another page.
            TablePage(id: id) { pop() }
                .opensPagesOver(from: .table(id: id))
                .id(id)
        case let .businessTables(businessId, requestId):
            if let requestId {
                CafeTableScreen(businessId: businessId, id: requestId) { pop() }.id("\(businessId)|\(requestId)")
            } else {
                CafeTablesView(businessId: businessId) { pop() }
            }
        case let .crewDay(route):
            CrewDayScreen(route: route, onBack: { pop() }, open: { exit in
                if case let .replacing(next) = exit {
                    pop()
                    // Asked for from Your Crew Days: back on it, not on a second one.
                    if path.last == .crewDay(next) { return }
                }
                push(.crewDay(exit))
            })
            .id(route)
        case .myOrders:
            activityHub(segment: .orders, push: push)
        case .rewards:
            activityHub(segment: .rewards, push: push)
        case let .businessPunchCard(businessId):
            PunchCardSetupView(businessId: businessId) { pop() }
        case let .businessInbox(businessId, section):
            BusinessInboxView(
                businessId: businessId,
                initialSection: section,
                onBack: { pop() },
                onOpenRoom: { roomId, name, _ in
                    push(.chatConversation(InboxConversationDestination(
                        mode: .room(id: roomId),
                        displayName: name,
                        initials: Self.initials(from: name),
                        identityKind: nil,
                        verified: false,
                        asBusinessUserId: businessId
                    )))
                },
                onOpenPost: { postId in push(.pulsePost(postId: postId)) }
            )
        case .viewAs:
            ViewAsView(
                onBack: { Task { @MainActor in pop() } },
                onManagePrivacy: { Task { @MainActor in push(.privacySettings) } },
                onEdit: { Task { @MainActor in push(.editProfile) } }
            )
        case .privacySettings:
            PrivacyView(viewModel: PrivacySettingsViewModel { link in
                switch link {
                case .dataExport: push(.dataExport)
                case .privacyPolicy: push(.legalContent(.privacy))
                case .knownBusinesses: push(.knownBusinesses)
                case .wallet: push(.wallet)
                }
            }) { Task { @MainActor in pop() } }
        case .knownBusinesses:
            KnownBusinessesView { Task { @MainActor in pop() } }
        case .notificationSettings:
            NotificationSettingsView { Task { @MainActor in pop() } }
        case .assistantMemory:
            AssistantMemoryView { Task { @MainActor in pop() } }.pushedPage("assistantMemory")
        case let .memoryPage(page):
            MemoryLinkScreen(page: page, onBack: { pop() }, onOpen: { push(.memoryPage($0)) }).pushedPage(page)
        case .assistantRules:
            AssistantRulesScreen { Task { @MainActor in pop() } }.pushedPage("assistantRules")
        case let .taxAppeal(homeId):
            TaxAppealView(homeId: homeId, onBack: { pop() }, onOpen: { place in push(Self.route(forTaxAppeal: place)) })
                .pushedPage("taxAppeal.\(homeId ?? "")")
        case .dataExport:
            DataExportView { Task { @MainActor in pop() } }
        case .blockedUsers:
            BlockedUsersView { Task { @MainActor in pop() } }
        case let .legalContent(doc):
            LegalContentView(document: doc) { Task { @MainActor in pop() } }
        case let .waitingRoom(homeId):
            WaitingRoomView(
                viewModel: WaitingRoomViewModel(homeId: homeId, state: .active),
                onBack: { pop() },
                onNav: { nav in handleWaitingRoomNav(nav, homeId: homeId) }
            )
        case .addHome, .addHomeAt, .joinHome:
            AddHomeWizardView(
                viewModel: AddHomeWizardViewModel(
                    requiredHomeId: route.homeEntryTarget,
                    initialSearchQuery: route.addHomeSearchQuery,
                    completionOpensPlace: mode == .hub
                ),
                onOpenHomes: {
                    path.removeAll { $0.isHomeEntry || $0 == .myHomes }
                    path.append(.myHomes)
                },
                // The Place tab lands on Your Place for the new Home.
                onOpenHome: mode == .hub ? { homeId in openPlaceRoot(homeId: homeId) } : nil,
                onOpenClaimOwnership: { homeId in
                    path.removeAll { $0.isHomeEntry }
                    path.append(.claimOwnership(homeId: homeId))
                },
                onOpenWaitingRoom: { homeId in
                    path.removeAll { $0.isHomeEntry }
                    path.append(.waitingRoom(homeId: homeId))
                },
                // Two steps (FASTVERIFY): Your Place for the new Home, then "Verify you live here".
                onOpenHomeToVerify: mode == .hub ? { homeId, street in openPlaceToVerify(homeId: homeId, street: street) } : nil
            )
        case .findHome:
            FindHomeView(
                onBack: { pop() },
                onOpenClaimOwnership: { homeId in
                    Task { @MainActor in push(.claimOwnership(homeId: homeId)) }
                },
                onOpenHome: { homeId in Task { @MainActor in push(.homeDashboard(homeId: homeId)) } },
                onOpenAddHome: { typed in
                    Task { @MainActor in push(typed.isEmpty ? .addHome : .addHomeAt(address: typed)) }
                }
            )
        case let .placeDashboard(homeId):
            placeDashboard(homeId: homeId, isActive: path.last == route && rootTabs.selected == owningTab)
        case let .savedPlaceDetail(savedPlaceId, group):
            PlaceDetailView(
                viewModel: PlaceDetailViewModel(homeId: "", group: group, savedPlaceId: savedPlaceId)
            ) { pop() }
        case let .placeDetail(homeId, group):
            PlaceDetailView(
                viewModel: PlaceDetailViewModel(
                    homeId: homeId,
                    group: group,
                    onStartVerify: { method in
                        // A locked section's "Verify address" opens the same doors as the dashboard's verify sheet.
                        push(Self.verifyRoute(method, homeId: homeId))
                    },
                    onOpenVerificationStatus: { push(.waitingRoom(homeId: homeId)) },
                    onOpenTaxAppeal: { push(.taxAppeal(homeId: homeId)) }
                ),
                // The Today page's "Open your ballot": back to Your Place, at its ballot card.
                onOpenBallot: {
                    rootTabs.placeBallotHomeId = homeId
                    pop()
                },
                onBack: { pop() }
            )
            // A link to another Home's page replaces this one in place (`openPlaceRoot` empties the path and
            // pushes again): without its own identity SwiftUI keeps the first Home's view model and shows its facts.
            .id("\(homeId)/\(group.rawValue)")
        case let .placePulse(homeId):
            PlacePulseView(
                viewModel: PlacePulseViewModel(homeId: homeId)
            ) { pop() }
        case let .privacyMirror(homeId):
            PlacePrivacyMirrorView(viewModel: PlacePrivacyMirrorViewModel(homeId: homeId)) { pop() }
        case let .phoneCheck(homeId):
            PhoneCheckView(
                viewModel: PhoneCheckViewModel(homeId: homeId, address: Self.checkAddress(homeId)),
                isRenter: Self.isRenter(homeId),
                onStart: { method in
                    pop()
                    push(Self.verifyRoute(method, homeId: homeId))
                },
                onMailCode: { push(.postcardVerification(homeId: homeId)) },
                onGoToPlace: { leaveFastCheck(homeId: homeId) },
                onBack: { pop() }
            )
        case let .locationCheck(homeId):
            LocationCheckView(
                viewModel: LocationCheckViewModel(homeId: homeId, address: Self.checkAddress(homeId)),
                isRenter: Self.isRenter(homeId),
                onStart: { method in
                    pop()
                    push(Self.verifyRoute(method, homeId: homeId))
                },
                onMailCode: { push(.postcardVerification(homeId: homeId)) },
                onGoToPlace: { leaveFastCheck(homeId: homeId) },
                onBack: { pop() }
            )
        case let .idCheck(homeId):
            IDCheckView(
                viewModel: IDCheckViewModel(homeId: homeId, address: Self.checkAddress(homeId)),
                isRenter: Self.isRenter(homeId),
                onStart: { method in
                    pop()
                    push(Self.verifyRoute(method, homeId: homeId))
                },
                onMailCode: { push(.postcardVerification(homeId: homeId)) },
                onGoToPlace: { leaveFastCheck(homeId: homeId) },
                onBack: { pop() }
            )
        case let .residencyForPerson(homeId):
            ClaimOwnershipWizardView(
                homeId: homeId,
                verificationType: .residency,
                readByPerson: true,
                onClose: { if !path.isEmpty { path.removeLast() } },
                onOpenClaimsList: {
                    path.removeAll { $0 == .residencyForPerson(homeId: homeId) }
                    path.append(.myClaims)
                },
                onOpenFindHome: {
                    path.removeAll { $0 == .residencyForPerson(homeId: homeId) }
                    path.append(.findHome)
                }
            )
        case let .ownerNotice(homeId, claimId):
            OwnerNoticeView(
                viewModel: OwnerNoticeViewModel(homeId: homeId, claimId: claimId, address: Self.homeStreet(homeId))
            ) { pop() }
        case let .neighborCompose(homeId, address, recipient):
            NeighborMessageComposeView(
                viewModel: NeighborMessageComposeViewModel(
                    senderHomeId: homeId,
                    address: address,
                    recipient: recipient
                ),
                onBack: { pop() },
                onDone: { pop() }
            )
        case .neighborInbox:
            NeighborMessageInboxView(
                viewModel: NeighborMessageInboxViewModel(),
                onBack: { pop() },
                onOpenMessage: { messageId in push(.neighborMessage(messageId: messageId)) }
            )
        case let .neighborMessage(messageId):
            NeighborMessageReceivedView(
                viewModel: NeighborMessageReceivedViewModel(messageId: messageId)
            ) { pop() }
        case .verifiedHomesNearby:
            VerifiedHomesNearbyView(onBack: { pop() }, onAddHome: { push(.addHome) })
        case let .scheduling(route):
            SchedulingRouter.destination(for: route, owner: .personal) { next in
                if case .inviteeConfirmed = next {
                    // Booked: Done goes back to where it started, never to the form that was just sent.
                    path.removeTail { if case let .scheduling(step) = $0 { step.isBookingStep } else { false } }
                }
                push(.scheduling(next))
            }
        #if DEBUG
        case .tokenGallery: TokenGalleryView()
        case .iconGallery: IconGalleryView()
        case .componentGallery: ComponentGalleryView()
        #endif
        }
    }

    /// Your Place for one Home: the Place tab's root, or pushed by a link to a
    /// Home the tab can't open. Choosing a Home in its sheet makes that Home
    /// the root, so the stack never grows a dashboard per switch.
    private func placeDashboard(homeId: String, isActive: Bool, isRoot: Bool = false) -> some View {
        PlaceDashboardView(
            viewModel: PlaceDashboardViewModel(
                homeId: homeId,
                onOpenDetail: { group in path.append(.placeDetail(homeId: homeId, group: group)) },
                onOpenTaxAppeal: { path.append(.taxAppeal(homeId: homeId)) },
                onOpenPulse: { path.append(.placePulse(homeId: homeId)) },
                onSelectHome: { id in openPlaceRoot(homeId: id) },
                onAddPlace: { path.append(.addHome) },
                onManageHomes: { path.append(.myHomes) },
                // A new default changes where Place lands next time, not the Home on screen now.
                onDefaultHomeChanged: { if isRoot, currentHomeId == nil { currentHomeId = homeId } },
                // The sheet's doors open the REAL flows (Wedge Phase 2, D3).
                onStartVerify: { method, _ in
                    path.append(Self.verifyRoute(method, homeId: homeId))
                },
                // A residency document already in review: its status, not a second upload.
                onOpenVerificationStatus: { path.append(.waitingRoom(homeId: homeId)) },
                onComposeMessage: { address in
                    path.append(.neighborCompose(homeId: homeId, address: address, recipient: nil))
                },
                onOpenInbox: { path.append(.neighborInbox) },
                onOpenVerifiedHomes: { path.append(.verifiedHomesNearby) },
                onOpenPrivacyMirror: { path.append(.privacyMirror(homeId: homeId)) },
                onOpenHubHome: { path.append(.homeDashboard(homeId: homeId)) },
                onOpenHomeShortcut: { shortcut in
                    switch shortcut {
                    case .tasks: path.append(.homeTasks(homeId: homeId))
                    case .members: path.append(.homeMembers(homeId: homeId))
                    case .documents: path.append(.homeDocs(homeId: homeId))
                    case .emergency: path.append(.homeEmergency(homeId: homeId))
                    }
                },
                onOpenNotifications: { path.append(.notifications) },
                onMovedOut: { path.append(.leaveHome(homeId: homeId)) }
            ),
            isActive: isActive,
            isRoot: isRoot,
            scrollToTop: isRoot ? rootTabs.placeReselectedAtRoot : nil,
            showsBallot: rootTabs.placeBallotHomeId == homeId,
            onBallotShown: { rootTabs.placeBallotHomeId = nil },
            onOpenMenu: { rootTabs.showsNavigationMenu = true }
        )
    }

    /// A Place link. A Home the person can open becomes the root (the named
    /// section page goes on top, so Back lands on Your Place); any other Home
    /// opens on top of the stack. An unrecognised slug degrades to the
    /// dashboard rather than a dead end.
    private func openPlace(homeId: String, slug: String?) {
        let group = slug.flatMap(PlaceDetailGroup.init(rawValue:))
        guard mode == .hub else { return pushPlace(homeId: homeId, group: group) }
        if let copy = HomesStoreReads.peekMyHomes() {
            showPlace(homeId: homeId, group: group, openable: PlaceRootResolver.isOpenable(homeId, in: copy.value))
            return
        }
        Task {
            let homes = try? await HomesStoreReads.myHomes().value
            showPlace(homeId: homeId, group: group, openable: homes.map { PlaceRootResolver.isOpenable(homeId, in: $0) } ?? false)
        }
    }

    private func showPlace(homeId: String, group: PlaceDetailGroup?, openable: Bool) {
        guard openable else { return pushPlace(homeId: homeId, group: group) }
        let back = rootTabs.comingPlaceReturn
        openPlaceRoot(homeId: homeId)
        guard let group else { return }
        // Opened from a "Needs you" row, the page goes back to it.
        rootTabs.placeReturn = back
        path.append(.placeDetail(homeId: homeId, group: group))
    }

    private func pushPlace(homeId: String, group: PlaceDetailGroup?) {
        // Already showing this dashboard: stay rather than push a copy.
        if path.last != .placeDashboard(homeId: homeId) {
            path.append(.placeDashboard(homeId: homeId))
        }
        if let group { path.append(.placeDetail(homeId: homeId, group: group)) }
    }

    /// A bare Place link: the root, with the named section page on top of the
    /// root's Home once there is one.
    private func openPlaceRoot(slug: String?) {
        let back = rootTabs.comingPlaceReturn
        openPlaceRoot(homeId: nil)
        guard let group = slug.flatMap(PlaceDetailGroup.init(rawValue:)) else { return }
        Task {
            if case .home = placeRoot {} else { await resolvePlaceRoot() }
            if case let .home(homeId) = placeRoot, path.isEmpty {
                rootTabs.placeReturn = back
                path.append(.placeDetail(homeId: homeId, group: group))
            }
        }
    }

    /// Back to the Place tab's root, on `homeId` when one was chosen (the homes
    /// sheet, a finished Add Home, a link). The root then re-reads the list.
    private func openPlaceRoot(homeId: String?) {
        if let homeId {
            currentHomeId = homeId
            // A Home the kept list knows shows at once; a new one waits for the
            // fresh list (the root never opens a Home the person can't open).
            if let copy = HomesStoreReads.peekMyHomes(), PlaceRootResolver.isOpenable(homeId, in: copy.value) {
                placeRoot = .home(homeId)
            } else {
                placeRootNeedsFreshList = true
            }
        }
        // Taken down on purpose: nobody pressed Back.
        rootTabs.forgetPlaceReturn()
        path.removeAll { _ in true }
        Task { await resolvePlaceRoot() }
    }

    /// Works out the Place tab's root (see `PlaceRoot`). The kept home list
    /// answers at once, also offline; the server's list then confirms it.
    /// Claims in review, then saved places, count only when there are no Home
    /// entries at all. What is on screen stays when a read fails; only an
    /// empty root shows the error.
    private func resolvePlaceRoot() async {
        guard mode == .hub, !currentUserId.isEmpty else { return }
        placeRootGeneration += 1
        let generation = placeRootGeneration
        openPendingArrivalIfNeeded()
        let fresh = placeRootNeedsFreshList
        if !fresh, let root = keptPlaceRoot() { placeRoot = root }
        do {
            let homes = try await HomesStoreReads.myHomes(force: fresh).value
            if fresh { placeRootNeedsFreshList = false }
            // A newer read (a switch, a link, a retry) wins over this one.
            guard generation == placeRootGeneration else { return }
            if let root = PlaceRootResolver.root(for: homes, current: currentHomeId) {
                placeRoot = root
                return
            }
            let claims = try await HomesStoreReads.myClaims(force: fresh).value
            guard generation == placeRootGeneration else { return }
            if let root = PlaceRootResolver.root(forClaims: claims) {
                placeRoot = root
                return
            }
            let saved = try await HomesStoreReads.savedPlaces().value
            guard generation == placeRootGeneration else { return }
            placeRoot = PlaceRootResolver.savedPlace(in: saved.savedPlaces).map(PlaceRoot.savedPlace) ?? .firstRun
        } catch {
            // A cancelled read (the tab changed, or the first sign-in covered the
            // shell) shows nothing; the next showing reads again.
            guard generation == placeRootGeneration, !Task.isCancelled, !(error is CancellationError) else { return }
            switch placeRoot {
            case .resolving, .error:
                placeRoot = .error((error as? APIError)?.errorDescription ?? "Check your connection and try again.")
            default:
                break
            }
        }
    }

    /// A preview kept through sign-in opens its save step over the root, once,
    /// unless a link or another screen already took the stack.
    private func openPendingArrivalIfNeeded() {
        guard !didOfferPendingArrival, navigationReady, path.isEmpty, rootTabs.selected == owningTab,
              router.pending == nil, PendingDeepLinkStore.peek() == nil,
              PlacePendingStore.bind(to: currentUserId) != nil else { return }
        didOfferPendingArrival = true
        path.append(.placeArrival)
    }

    private static func billsListViewModel(
        homeId: String,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> BillsListViewModel {
        let openBill: @Sendable (String) -> Void = { billId in
            Task { @MainActor in push(.billDetail(homeId: homeId, billId: billId)) }
        }
        let addBill: @Sendable () -> Void = {
            Task { @MainActor in push(.addBill(homeId: homeId)) }
        }
        return BillsListViewModel(
            homeId: homeId,
            onOpenBill: openBill,
            onAddBill: addBill
        )
    }

    private static func packagesListViewModel(
        homeId: String,
        currentUserId: String?,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> PackagesListViewModel {
        let openPackage: @Sendable (String) -> Void = { packageId in
            Task { @MainActor in push(.packageDetail(homeId: homeId, packageId: packageId)) }
        }
        let logPackage: @Sendable () -> Void = {
            Task { @MainActor in push(.logPackage(homeId: homeId)) }
        }
        return PackagesListViewModel(
            homeId: homeId,
            currentUserId: currentUserId,
            onOpenPackage: openPackage,
            onLogPackage: logPackage
        )
    }

    /// Construct the Polls list VM with navigation callbacks wired to
    /// `push(.pollDetail(…))` for row taps and `push(.startPoll(…))` for
    /// the FAB + empty-state CTA (P2.5 composer).
    private static func pollsListViewModel(
        homeId: String,
        push: @escaping @MainActor @Sendable (HubRoute) -> Void
    ) -> PollsListViewModel {
        let openPoll: @Sendable (String) -> Void = { pollId in
            Task { @MainActor in push(.pollDetail(homeId: homeId, pollId: pollId)) }
        }
        let startPoll: @Sendable () -> Void = {
            Task { @MainActor in push(.startPoll(homeId: homeId)) }
        }
        return PollsListViewModel(
            homeId: homeId,
            onOpenPoll: openPoll,
            onStartPoll: startPoll
        )
    }
}

private struct HubModalRoute: Identifiable, Equatable {
    let route: HubRoute

    var id: HubRoute {
        route
    }
}

#if DEBUG
extension HubRoute: Identifiable {
    public var id: Self {
        self
    }
}
#endif

/// Small wrapper that injects the `openURL` environment action into the
/// Business Profile screen so the "Visit" button can punch out to Safari
/// without the navigation host having to depend on `UIApplication`.
@MainActor
struct BusinessProfileDestination: View {
    let businessId: String
    /// C4 — non-nil when the `pantopus://b/:username/:slug` link named a
    /// custom page; the profile then loads that page's published blocks.
    var pageSlug: String?
    let onBack: @MainActor () -> Void
    let onOpenMessages: @MainActor (InboxConversationDestination) -> Void
    let onShare: @MainActor (String) -> Void
    /// Gets the id the page resolved; `businessId` is the username on a `/b/:username` link.
    let onEdit: @MainActor (String) -> Void
    /// Where the page was opened from (Wave F); nil takes a mark left by the opener, else a direct link.
    var source: BusinessPageSource?

    @Environment(\.openURL) private var openURL

    var body: some View {
        BusinessProfileView(
            businessId: businessId,
            pageSlug: pageSlug,
            onBack: onBack,
            onOpenMessages: onOpenMessages,
            onShare: onShare,
            onOpenWebsite: { url in openURL(url) },
            onEdit: onEdit,
            source: source
        )
        // A table asked for here opens over it.
        .opensPagesOver()
    }
}

#Preview {
    HubTabRoot()
}

/// The selected Home survives address editing and original-request recovery.
extension HubRoute {
    var homeEntryTarget: String? {
        if case let .joinHome(homeId) = self { return homeId }
        return nil
    }

    var addHomeSearchQuery: String? {
        if case let .addHomeAt(address) = self { return address }
        return nil
    }

    var isHomeEntry: Bool {
        switch self {
        case .addHome, .addHomeAt, .joinHome: true
        default: false
        }
    }
}

/// Personal mail asks who's holding the phone first (founder, 2026-11-06). Writing a card shows none: `.christmasCards`
/// doesn't ask (founder, 2026-12-26), and what was sent does.
extension HubRoute {
    static let mailGuardReason = "Verify to open Mail"

    var isMailScreen: Bool {
        switch self {
        case .mailItemDetail, .mailboxVault, .mailboxSearch, .mailboxRoot, .mailboxMap, .vacationHold, .ceremonialMail,
             .ceremonialMailOpen, .mailWelcome, .mailRoutingQueue, .mailSentCard, .mailParty, .mailDay,
             .stamps, .mailTask, .mailTaskList, .mailTranslation, .unboxing, .packageGig, .communityMail, .homeRecords, .earn:
            true
        default:
            false
        }
    }
}

/// First-launch scope (`LaunchFeatures`): the screens of features hidden for
/// the first launch. A screen serving two cut features needs both switched on.
extension HubRoute {
    var isAvailableAtLaunch: Bool {
        switch self {
        // Launch cut #1 (Beacon): Beacon feeds, following, audience, broadcasts.
        case .beaconsFeed, .following, .beaconSearch, .beaconInsights, .composeBroadcast:
            LaunchFeatures.beacon
        // Launch cuts #1 + #2: the Audience notification stream (the backend
        // serves it only with both on).
        case let .notificationsZone(context):
            context != NotificationsZone.audience.rawValue || (LaunchFeatures.beacon && LaunchFeatures.personas)
        // Launch cuts #1 + #2 (Personas): Beacon profiles and the persona editor.
        case .myBeacon, .beaconProfile, .editPersona:
            LaunchFeatures.beacon && LaunchFeatures.personas
        // Launch cut #2 (Personas): "View as".
        case .viewAs:
            LaunchFeatures.personas
        // Launch cuts #2 + #4: the professional (service-provider) profile.
        case .professionalProfile:
            LaunchFeatures.personas && LaunchFeatures.openGigs
        // A card that is held keeps its page, for its two people alone.
        case .listingPart(_, .handover(.some)):
            true
        // Launch cut #3 (Marketplace).
        case .myListings, .selling, .marketplace, .listingDetail, .composeListing, .editListing, .listingOffers, .findItem, .listingPart,
             .homeSearch:
            LaunchFeatures.marketplace
        case .deal:
            LaunchFeatures.openGigs || LaunchFeatures.marketplace
        // Launch cut #4 (Open gigs): browse, post, bids and gig offers. A
        // task's own detail (`.gigDetail`) and My tasks stay.
        case .gigsFeed, .gigSearch, .nearbyMapForGigs, .tasksMap, .composeGig, .quickPostGig, .editGig,
             .myBids, .offers, .compareBids, .gigTalk, .visitRequest, .findWork:
            LaunchFeatures.openGigs
        case let .dealStart(start):
            start.isAboutItems ? LaunchFeatures.marketplace : LaunchFeatures.openGigs
        // Launch cuts #4 + #10: a package's task, opened from its mail.
        case .packageGig:
            LaunchFeatures.openGigs && LaunchFeatures.mailbox
        // Launch cut #5 (Public scheduling); invoices, packages and payouts stay.
        case let .scheduling(route):
            route.isAvailableAtLaunch
        // Launch cuts #6 + #4 + #3: the Discover hub rails businesses, open
        // tasks and listings.
        case .discoverHub:
            LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace
        // Launch cut #6 (Business directory).
        case .discoverBusinesses:
            LaunchFeatures.businessDirectory
        // Launch cut #7 (Household extras): pets, packages, bills, calendar, polls.
        case .homePets, .homePackages, .packageDetail, .logPackage, .homeBills, .billDetail, .addBill,
             .homeCalendar, .addCalendarEvent, .calendarEventDetail, .homePolls, .pollDetail, .startPoll:
            LaunchFeatures.householdExtras
        // Launch cuts #7 + #10: package unboxing starts from a mail item.
        case .unboxing:
            LaunchFeatures.householdExtras && LaunchFeatures.mailbox
        // Launch cuts #8 + #10 (Mail extras, inside the mailbox): letters, Mail
        // Party, community mail, translations, and Earn (offers and ad earnings).
        case .ceremonialMail, .ceremonialMailOpen, .mailParty, .communityMail, .mailTranslation, .earn:
            LaunchFeatures.mailExtras && LaunchFeatures.mailbox
        // Launch cut #10 (Mailbox): received mail, the drawers, the vault and
        // records, My mail day, vacation hold, stamps, mail tasks and search.
        // Postcard address verification (`.postcardVerification`) stays.
        case .mailboxRoot, .mailboxMap, .mailboxSearch, .mailboxVault, .mailItemDetail, .mailWelcome, .vacationHold,
             .mailRoutingQueue, .mailDay, .stamps, .mailTask, .mailTaskList, .homeRecords, .mailSentCard:
            LaunchFeatures.mailbox
        // Launch cuts #12 + #10: sending a card, Christmas or any other.
        case .christmasCards, .cardSheet, .cardPage:
            LaunchFeatures.holidayCards && LaunchFeatures.mailbox
        default:
            true
        }
    }

    /// A card from the sheet, or from a door that leads straight to one: Christmas in the app's own screens, every other
    /// on its page.
    static func card(_ kind: CardSheetList.Kind, _ going: CardGoing = CardGoing()) -> HubRoute {
        kind.kind == CardSheetList.christmas ? .christmasCards() : .cardPage(CardPage(slug: kind.slug, going: going))
    }
}

/// First-launch scope for the scheduling screens (`HubRoute.scheduling` /
/// `YouRoute.scheduling`). Launch cut #5 hides public scheduling; the
/// invoice, package (session bundle), payment-setup and payout screens are
/// financial and stay.
extension SchedulingRoute {
    var isAvailableAtLaunch: Bool {
        switch self {
        case .paymentsSetup, .payoutsEarnings, .packagesList, .packageEditor, .buyPackage, .myPackages,
             .invoicesList, .invoiceDetail:
            true
        // Launch cuts #5 + #7: the home calendar and its scheduling tools
        // (family calendar, availability, Find a time, Who's free, resources, visits).
        case .homeCalendar, .homeEventDetail, .homeEventEditor, .householdAvailability, .permissionGatedScheduler,
             .findATimeSetup, .findATimeSuggested, .findATimePollResponse, .whosFree, .resourceList,
             .resourceEditor, .resourceDetail, .bookResource, .scheduleVisit, .visitDetail:
            LaunchFeatures.publicScheduling && LaunchFeatures.householdExtras
        default:
            LaunchFeatures.publicScheduling
        }
    }
}

private extension HubRoute {
    /// Whether a list may show it beside itself: not a screen that leaves with `dismiss()`, which would take the list.
    var opensBesideList: Bool {
        if case .scheduling = self { return false }
        return isAvailableAtLaunch
    }
}

/// Hides the enclosing stack's system bar on a pushed screen that draws its
/// own header, so the screen shows one Back instead of two. A screen that
/// keeps the system bar has it slide away while its page scrolls down.
struct OwnHeaderBar: ViewModifier {
    let drawsOwnHeader: Bool

    func body(content: Content) -> some View {
        if drawsOwnHeader {
            content.toolbar(.hidden, for: .navigationBar)
        } else {
            content.navigationBarScrollsAway()
        }
    }
}

/// The Home a "Verify your home" from the Mail tab is for.
struct MailVerifyHome: Identifiable {
    let homeId: String
    let address: String

    var id: String {
        homeId
    }
}
