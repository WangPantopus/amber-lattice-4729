//
//  YouTabRoot.swift
//  Pantopus
//
//  The "You" tab — the user's identity command center. Hosts the
//  navigation stack + the sign-out confirmation + the DEBUG deep-link
//  affordances. The actual screen body is `MeView` (T1.3): one chrome
//  with three identity bindings (Personal / Home / Business).
//

// swiftlint:disable cyclomatic_complexity file_length function_body_length type_body_length

import SwiftUI
import UIKit

// swiftlint:disable multiple_closures_with_trailing_closure

/// Typed routes within the You tab's NavigationStack.
public enum YouRoute: Hashable {
    case signOutConfirm
    /// Adding or changing a piece on your own Work (the profile with sources, board 10).
    case pieceEditor(ProfilePieceEditorStart)
    /// Adding or changing a role or school on your own Work (P2.6).
    case roleEditor(ProfileRoleEditorStart)
    /// Your own shelf (P3.1) and doors (P3.3) on the profile.
    case shelfEditor
    case doorsEditor(firstName: String)
    /// B.1 — unified Mailbox root (drawer chips × tabs). Entry point for
    /// mailbox navigation from the You tab.
    case mailboxRoot
    /// A.x — Mailbox map (physical postal venues), reached from the root.
    case mailboxMap
    /// A13.16 — My Mail Day editor (mid-afternoon triage + empty hero).
    /// Pushed from the Mailbox root header CTA + the
    /// `pantopus://mailbox/mailday` deep link.
    case mailDay(variant: MailDayVariant)
    case mailItemDetail(mailId: String)
    /// P4.2 — Mailbox search. Client-side filter over the user's mailbox.
    case mailboxSearch
    /// A14.8 — Vacation hold (scheduling + active variants). Reached
    /// from the Mailbox root top-bar settings menu.
    case vacationHold
    case settings
    /// A14.6 — Settings → Payments (payments-out · Stripe setup).
    case paymentsSettings
    case placeholder(label: String)
    case helpCenter
    case privacySettings
    /// Privacy → "Businesses that know me" (board U1).
    case knownBusinesses
    /// Privacy → "Download your data": the existing Data export screen.
    case dataExport
    /// Identity Center → "Blocked accounts": the existing Blocked users screen.
    case blockedUsers
    case legal
    case legalContent(LegalDocument)
    case addHome
    /// Add Home with its address search started from a saved address
    /// ("Set up a Home" after saving a place privately).
    case addHomeAt(address: String)
    case joinHome(homeId: String)
    /// A12.1 — "Find or Add Home" discovery. Mirrors RN
    /// `src/app/homes/find.tsx`.
    case findHome
    case myClaims
    case claimStatus(claimId: String)
    case claimOwnership(homeId: String)
    /// Residency-verification variant of the evidence flow. Sends
    /// `claim_type: 'resident'` and offers the lease / utility-bill /
    /// tax-bill document set (RN
    /// `homes/[id]/claim-owner/evidence.tsx?verificationType=residency`).
    case verifyResidency(homeId: String)
    case residencyStatus(homeId: String)
    /// T5.2.4 — cross-listing Offers (incoming + outgoing).
    case offers
    /// T5.3.1 — My bids. The "me.bids" action tile pushes here.
    case myBids
    /// T5.3.2 — My tasks V2. The "me.gigs" action tile pushes here.
    case myTasks
    /// "View insights" on something of your own (`opensInsights`).
    case insights(InsightsPath)
    /// Browse available neighbour gigs.
    case gigsFeed
    /// Search available neighbour gigs.
    case gigSearch
    /// Map/list browse for available neighbour gigs.
    case tasksMap(categoryKey: String)
    /// Explore map, optionally focused on a saved place coordinate.
    case explore(focus: ExploreMapFocus?)
    /// P2.2 — Post-a-Task wizard. Pushed from the My tasks FAB / empty
    /// CTA. Routes to the new gig's detail on success.
    case composeTask
    /// A Home seasonal-checklist "Hire": the same wizard with the item's
    /// category, linking the posted task back to the item.
    case composeChecklistHire(category: String, checklist: GigChecklistLink)
    /// A13.8 Phase 4 — edit an open gig with the V1 single-screen
    /// composer (prefill + `PATCH /api/gigs/:id`). Pushed from the My
    /// tasks per-row "Edit" action; routes to the gig's detail on save.
    case editGig(gigId: String)
    /// T5.3.3 — My posts. The "me.posts" Activity-section row pushes here; on
    /// one of its tabs (`MyPostsTab`; nil: Active). "View" on a "Saved."
    /// toast opens Saved (PULSEREPOST contract §5).
    case myPosts(initialTab: String?)
    /// Compose a Pulse post from the You tab's My posts surface.
    case composePost(intent: String)
    /// P3.5 — Edit an existing Pulse post. Pushed from the per-row Edit
    /// CTA on My posts; re-uses the compose flow in edit mode.
    case editPost(postId: String)
    case pulsePost(postId: String)
    /// T5.2.3 — Connections. The "me.connections" Personal action tile pushes here.
    case connections
    /// T6.6c (P26.5) — Support Trains. The "me.supportTrains" Personal
    /// action tile pushes here. Personal pillar (mutual-aid surface).
    case supportTrains
    /// P2.6 — Start-a-Support-Train wizard (organizer compose flow).
    /// Pushed when the Support Trains FAB / empty-state CTA fires.
    case startSupportTrain
    /// A nearby Support Train tapped in the Tasks feed's merged
    /// "All" / "Support Trains" scope.
    case supportTrainDetail(supportTrainId: String)
    /// T6.6c (P26.5) — Review signups (organizer-only) for one Support
    /// Train. Pushed from a Support Trains row tap.
    case reviewSignups(supportTrainId: String)
    /// P4.6 — Support Trains search. Pushed from the Support Trains list
    /// top-bar search action; reuses the shared `SearchListShell`.
    case searchSupportTrains
    /// P3.7 — Edit Signup form (organizer-side mutation of a helper
    /// reservation). Pushed from the Review-signups per-row Edit
    /// action with the seed DTO baked in so the form can prefill
    /// without a re-fetch.
    case editSignup(supportTrainId: String, reservation: SupportTrainReservationDTO, timeZoneId: String? = nil)
    /// A13.13 / P4.3 — Manage train (organizer surface). Pushed from
    /// the A10.9 detail dock overflow when the viewer is the organizer
    /// and from the `pantopus://support-trains/:id/manage` deep link.
    case manageTrain(trainId: String)
    /// T6.3f / P14 — My homes (avatar-first roster). The "me.homes"
    /// Activity-section row pushes here; tapping a row drills into the
    /// home dashboard via `homeDashboard(homeId:)`.
    case myHomes
    /// T6.3f / P14 — My listings (Active / Sold / Drafts tabs). The
    /// "me.listings" Personal action tile pushes here.
    case myListings
    /// Everything they sell, public or private, with its offers (`deal_private`).
    case selling
    /// T6.3f / P14 — My businesses (avatar-first roster). The
    /// "me.businesses" Activity-section row pushes here.
    case myBusinesses
    /// Discover businesses — where My businesses' "Claim an existing page"
    /// looks for the page to claim, as in the Hub.
    case discoverBusinesses
    /// The business map on one listing, its card up: found by a search in this stack.
    case businessMapAt(BusinessMapOpening)
    /// Public business profile reached from My businesses.
    case businessProfile(businessId: String)
    /// The same page, at one product or service it sells (Saved).
    case businessItem(businessId: String, itemId: String)
    /// P4.2 — A13.10 Edit Business Page (owner-only). Pushed from the
    /// `BusinessProfileView` overflow when the viewer owns the business
    /// and from the `pantopus://businesses/:id/page-editor` deep link.
    case editBusinessPage(businessId: String)
    /// C4 — the custom Pages CMS index for a business.
    case businessPages(businessId: String)
    /// C4 — the block builder for one custom page.
    case businessPageBlocks(businessId: String, pageId: String, pageTitle: String)
    /// Legacy waitlist route — forwards to the Create Business wizard.
    case businessWaitlist
    /// A12.10 — Create Business wizard. Reached from the My Businesses
    /// FAB / empty-state CTA in the You tab (and deep link / waitlist).
    case createBusiness
    /// The claim wizard opened on one of the business map's listings: "Claim it" on its card.
    case claimListing(candidateId: String)
    /// T6.3f / P14 — Home dashboard for a specific home, reached from
    /// the My homes row tap inside the You stack.
    case homeDashboard(homeId: String)
    /// The Home's record page, from the Home profile's "Your home's record".
    case homeRecord(homeId: String)
    /// Property details from the Home dashboard's "Property details" row
    /// (the Hub stack's `.propertyDetails`), and its correction form.
    case propertyDetails(homeId: String)
    case propertyCorrection(homeId: String)
    /// T3.2 — Identity Center. The "me.identityCenter" Personal section row pushes here.
    case identityCenter
    /// T3.3 — Audience profile. The "me.audience" Personal section row pushes here.
    case audienceProfile
    /// A22.2 — "Your audience" creator member management (pending requests +
    /// tier-grouped active members). Pushed from the Audience Profile
    /// Followers tab "Your audience" entry row.
    case creatorAudienceMembers
    /// A03.2 — Beacon Updates feed (`surface=personas`), reached from the
    /// Audience Profile "Beacon Updates" entry row.
    case beaconsFeed
    /// A21.1 — another user's public Beacon profile by handle (visitor
    /// role). Reached from the Following list row tap.
    case beaconProfile(handle: String)
    /// §1A① — "Following": the Beacons the signed-in user follows, reached
    /// from the Audience Profile "Following" entry row.
    case following
    /// Universal search on its Beacons tab: "Discover beacons" from Beacon
    /// Updates and Following, as in the Hub stack.
    case beaconSearch
    /// The search of people, businesses and homes ("Find people" in Connections).
    case peopleSearch
    /// BLOCK 2E — "Saved places": the places the user has bookmarked from
    /// Explore. Reached from the Me profile "Saved places" Activity row.
    case savedPlaces
    /// Everything the person saved, on one category or all of it (nil): from the Record tab of their profile, and "View"
    /// on a "Saved." toast.
    case saved(category: String?)
    /// A saved search, opened with its words; one for items with its filters and distance too.
    case searchTasks(words: String)
    case searchItems(ItemSearch)
    /// "Find it for me", from a saved search.
    case findItem(FindItemStart)
    /// Signed-in "Save a place" from Saved places: the address lookup and
    /// preview, then the private save confirmation (as in the Place stack).
    case savePlace
    case placeArrival
    case privacyHandshake(personaHandle: String)
    /// P1.3 — Broadcast detail full-screen takeover, pushed when the
    /// creator taps an update card on the Audience Profile. The
    /// `card` payload seeds the hero + delivered/read counters so the
    /// detail can render without a second fetch, and `tierSegments`
    /// carries the persona's tier ladder so the read-share bar paints
    /// per-tier widths immediately.
    case broadcastDetail(broadcastId: String, card: UpdateCardContent, tierSegments: [TierBreakdownContent.TierSegment])
    /// P1.2 — Creator Inbox (standalone DM thread list for creators).
    /// The "me.creatorInbox" Personal section row pushes here, and the
    /// Audience Profile Threads tab "View all messages" CTA also lands
    /// here.
    case creatorInbox
    /// C5 — Persona DM thread push from a Creator Inbox row tap. Persona
    /// DMs are a distinct surface from generic chat: addressed by thread
    /// id, with no counterparty user id on the wire.
    case creatorInboxConversation(CreatorInboxThreadDestination)
    /// C5 — Fan-side persona inbox for one persona (A15.5). Reached from
    /// the membership screen's "Open inbox" CTA.
    case fanInbox(personaId: String)
    /// T5.2.2 — Bills. The home-context "me.bills" action tile + Activity
    /// row push here with the primary home id resolved by the VM.
    case homeBills(homeId: String)
    /// Bill detail (read-mostly summary with mark-paid / remove).
    case billDetail(homeId: String, billId: String)
    /// Add / edit Bill wizard. `billId == nil` creates a new bill.
    case addBill(homeId: String, billId: String? = nil)
    /// T5.2.1 — Pets. The home-context "me.pets" action tile pushes here.
    case homePets(homeId: String)
    /// T6.4c (P18) — Home calendar. The home-context "me.calendar"
    /// action tile + Home Dashboard "calendar" quick-action push here
    /// with the primary home id resolved by the VM.
    case homeCalendar(homeId: String)
    /// P2.7 — Add / edit calendar event. `eventId` non-nil = edit.
    case addCalendarEvent(homeId: String, eventId: String?, prefilledCategory: String?)
    /// P2.7 — Calendar event detail with Edit + Delete actions.
    case calendarEventDetail(homeId: String, eventId: String)
    /// T6.4b — Emergency info. The home-context "me.emergency" Activity
    /// row pushes here with the primary home id resolved by the VM.
    case homeEmergency(homeId: String)
    /// P2.8 — Add Emergency Info form.
    case addEmergencyInfo(homeId: String)
    /// P2.8 — Emergency item detail.
    case emergencyItem(homeId: String, emergencyId: String)
    /// T6.4b — Documents. The home-context "me.docs" action tile pushes
    /// here with the primary home id resolved by the VM.
    case homeDocs(homeId: String)
    /// P2.10 — Upload document form for a home.
    case uploadDocument(homeId: String)
    /// P2.10 — Document detail (preview + metadata + footer actions).
    case documentDetail(homeId: String, documentId: String)
    /// P4.5 — Document Search surface (search across title / tags /
    /// category) for a home's vault.
    case documentSearch(homeId: String)
    /// T6.3d — Packages. The home-context "me.packages" Activity row +
    /// the Home Dashboard "view_packages" quick action push here.
    case homePackages(homeId: String)
    /// T6.3d — Package detail. Pushed from a row tap on the Packages list.
    case packageDetail(homeId: String, packageId: String)
    /// T6.3d — Log a package sheet target. Presented modally from the
    /// Packages list FAB and the empty-state CTA.
    case logPackage(homeId: String)
    /// T6.3e — Polls. The home-context "me.polls" action tile pushes here.
    case homePolls(homeId: String)
    /// T6.3e — Poll detail. Pushed from a Polls list row.
    case pollDetail(homeId: String, pollId: String)
    /// P2.5 — Start-a-poll composer. Pushed from the Polls list FAB +
    /// empty-state CTA.
    case startPoll(homeId: String)
    /// T6.4a — Access codes. Per-home roster of Wi-Fi / Alarm / Gate /
    /// Lockbox / Garage / Smart lock codes. The "me.access" Household-
    /// section row pushes here with the primary home id resolved by
    /// the VM; the Home Dashboard quick-action shares the same screen.
    /// `homeName` is an optional pre-resolved subtitle ("412 Birch Ln")
    /// rendered under the title while the underlying home payload is
    /// in flight or unavailable.
    case accessCodes(homeId: String, homeName: String?)
    /// P3.1 — Add (no secretId) / Edit (with secretId) access code.
    /// `category` is set when the user lands here from the empty-state
    /// quick-start chips so the form pre-selects the matching tile.
    case editAccessCode(homeId: String, secretId: String?, categoryRaw: String?)
    /// P4.6 — Access codes search. Pushed from the Access codes list
    /// top-bar search action; `homeId` scopes the corpus to one home.
    case searchAccessCodes(homeId: String)
    /// T6.3c / P11 — Household tasks (per-home chore list). The
    /// "me.tasks" Activity-section row pushes here with the primary
    /// home id resolved by the Me VM. Distinct from `.myTasks` which is
    /// the posted-to-neighbours gig list.
    case homeTasks(homeId: String)
    case householdTaskDetail(homeId: String, taskId: String)
    /// P2.4 — Add a new household task. Reached from the household
    /// tasks list FAB.
    case addHouseholdTask(homeId: String)
    /// P2.4 / P3.6 — Edit an existing household task. Reached from the
    /// "Edit recurring" overflow action on a Recurring row. Re-uses the
    /// `AddHouseholdTaskFormView` shell in Edit mode.
    case editHouseholdTask(homeId: String, taskId: String)
    /// T6.3b / P10 — Maintenance. The home-context "me.maintenance"
    /// action tile pushes here.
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
    /// P15 / T6.3g — Owners (legal-title roster). The "me.owners"
    /// Household-section row pushes here with the primary home id
    /// resolved by `MeViewModel.homeSections(...)`.
    case homeOwners(homeId: String)
    /// H5 — Transfer Ownership form. Pushed from the sticky
    /// "Transfer Ownership" action on the Owners list (RN parity:
    /// `src/app/homes/[id]/owners/index.tsx:116-123`).
    case transferOwnership(homeId: String)
    /// H6 — per-home **owner** claim review (ownership + residency
    /// claims on this home). Pushed from the Owners list top-bar gavel.
    /// Distinct from the admin `reviewClaims` queue in `HubRoute`.
    case homeClaimReview(homeId: String)
    /// T6.3a / P9 — Members. The home-context "me.members" action tile +
    /// "Household" section row both push here with the resolved home id.
    case homeMembers(homeId: String)
    /// A13.6 — guest-pass manager, opened by the Members screen's Guests tab.
    case guestPasses(homeId: String)
    /// A13.1 — Add Guest form, pushed from the guest-pass manager's FAB.
    case addGuest(homeId: String)
    /// T5.3.4 — per-listing offers panel. Pushed from a listing detail
    /// "View offers" affordance (visible when the current user owns the
    /// listing). The optional `title` is a hint rendered as the
    /// subtitle while the listing payload is in flight.
    case listingOffers(listingId: String, title: String?)
    /// Gig detail destination for an offer-row tap. Reuses the existing
    /// Transactional Detail shell.
    case gigDetail(gigId: String)
    /// Marketplace browse surface reached from Offers.
    case marketplace
    /// Listing detail destination reached from the listing-offers buyer
    /// row tap so the seller can drill back into the canonical view.
    case listingDetail(listingId: String)
    /// Snap & sell composer reached from My listings / Marketplace.
    case composeListing
    /// Push the chat conversation for a given counterparty. Payload
    /// mirrors the Inbox tab's `InboxConversationDestination` so the same
    /// `ChatConversationView` can host the thread inside the You stack.
    case chatConversation(InboxConversationDestination)
    case publicProfile(userId: String)
    /// P3.3 — Edit an existing listing. Reached from the listing-detail
    /// overflow ("Edit listing") for the owner, or from the listing-
    /// offers panel's "Edit price" affordance.
    case editListing(listingId: String, jumpToStep: ListingComposeStep?)
    /// A.x — Membership detail for a persona.
    case membershipDetail(personaId: String)
    /// A.5 — Professional profile.
    case professionalProfile
    /// A.6 — Edit persona.
    case editPersona(personaId: String)
    /// A.7 — Compose broadcast from a persona.
    case composeBroadcast(personaId: String)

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
    /// B2C — Business team & roles management. `pantopus://businesses/:id/team`.
    case businessTeam(businessId: String)
    /// C3 — Business Stripe Connect payouts.
    /// `pantopus://businesses/:id/payments`.
    case businessPaymentsOwner(businessId: String)
    /// C3 — Business invoicing (list / create / void).
    /// `pantopus://businesses/:id/invoices`.
    case businessInvoicesOwner(businessId: String)
    /// Wave A — the business Money hub.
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
    /// A18.5 — "View as" identity preview. `pantopus://identity/preview`.
    case viewAs
    /// A18.4 — Persistent "waiting for approval" room.
    /// `pantopus://homes/:id/waiting-room`.
    case waitingRoom(homeId: String)
    /// Cancel ownership claim from waiting room / home settings.
    case cancelClaim(homeId: String)
    /// A12 — Landlord-verification wizard. Reached from the waiting
    /// room's Verification Center action cards.
    case verifyLandlord(homeId: String)
    /// A12.7 — Postcard verification / code entry. Reached from the
    /// waiting room's Verification Center action cards.
    case postcardVerification(homeId: String)
    /// "This isn't my home" — review and recover protected self-removal.
    case leaveHome(homeId: String)
    /// Four-moment Ceremonial Mail compose wizard. Production entry point
    /// is the Mailbox root's compose FAB.
    case ceremonialMail
    /// Ceremonial open experience for a letter carrying a stationery
    /// theme. Reached by redirect from the generic mail detail.
    case ceremonialMailOpen(mailId: String)
    /// Disambiguation queue behind the Mailbox root's
    /// "N items need routing" banner.
    case mailRoutingQueue
    /// Send a Christmas card, or today's card once it's sent (`holiday_cards`).
    case christmasCards
    /// A card in Sent (`mailbox`): what they got, its trail, and Take it back.
    case mailSentCard(id: String)
    /// Family Mail Party — household co-opening (discover / join / start /
    /// react / hand off). Reached from the Mailbox root overflow menu.
    case mailParty
    /// Calendarly scheduling sub-routes (Foundation I0b).
    case scheduling(SchedulingRoute)
    #if DEBUG
    case statusWaiting
    #endif
}

#if DEBUG
private struct DebugInviteHomeItem: Identifiable, Hashable {
    let id: String
}

private struct DebugDisambiguateItem: Identifiable, Hashable {
    let id: String
}
#endif

/// NavigationStack wrapper for the You tab.
public struct YouTabRoot: View {
    @Environment(AuthManager.self) private var auth
    @Environment(\.openURL) private var openURL
    /// The tab bar under this cover (RootTabView passes it in).
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The stack's routes; everything here reads and changes them through `path`.
    @State private var stack = RouteStack<YouRoute>()
    /// On the copy of this root that wires a screen open beside a list (`openBeside(from:)`): where that screen stands.
    private var besidePlace: BesidePlace<YouRoute>?
    /// The screens open beside a list now.
    @State private var besidePlaces = BesidePlaces<YouRoute>()
    /// The stack as this root's screens see it: a screen open beside a list is on it, as if it were pushed.
    private var path: RouteStack<YouRoute> {
        get { stack.seen(from: besidePlace, with: besidePlaces) }
        nonmutating set { stack.take(newValue, from: besidePlace, with: besidePlaces) }
    }

    @State private var showsSignOutConfirm = false
    @State private var showsEditProfile = false
    /// P6.6 — share system sheet driven by "Share train".
    @State private var systemSheet: SystemSheetRequest?
    /// P6.6 — "Find people" → contacts picker → invite share.
    @State private var showFindPeople = false
    #if DEBUG
    @State private var debugToolsMenu = false
    @State private var debugProfileSheet = false
    @State private var debugPostSheet = false
    @State private var debugInviteHomeSheet = false
    @State private var debugDisambiguateSheet = false
    @State private var debugHandshakeSheet = false
    @State private var debugInviteTokenSheet = false
    @State private var debugProfileId = ""
    @State private var debugPostId = ""
    @State private var debugInviteHomeId = ""
    @State private var debugDisambiguateMailId = ""
    @State private var debugHandshakeHandle = ""
    @State private var debugInviteToken = ""
    @State private var debugCeremonialMailOpenSheet = false
    @State private var debugCeremonialMailOpenId = ""
    @State private var debugInviteFormHomeId: String?
    @State private var debugDisambiguateFormMailId: String?
    #endif

    private var currentUserId: String? {
        if case let .signedIn(user) = auth.state { return user.id }
        return nil
    }

    /// True when opened from the `monthly_receipt` push — the Monthly
    /// Receipt card renders expanded (RN `/(tabs)/profile?tab=receipt`).
    private let expandMonthlyReceipt: Bool
    /// Closes the profile cover (RootTabView presents it full screen).
    private let onClose: (@MainActor () -> Void)?
    /// Pushed once when a notification opens the cover on a screen inside it.
    private let initialRoute: YouRoute?
    /// The bar's Profile tab (founder, 2026-12-03): ☰ in the top bar where the cover has ✕.
    private let isTab: Bool
    @State private var didOpenInitialRoute = false

    public init(
        expandMonthlyReceipt: Bool = false,
        initialRoute: YouRoute? = nil,
        isTab: Bool = false,
        onClose: (@MainActor () -> Void)? = nil
    ) {
        self.expandMonthlyReceipt = expandMonthlyReceipt
        self.initialRoute = initialRoute
        self.isTab = isTab
        self.onClose = onClose
    }

    public var body: some View {
        NavigationStack(path: navigationPathBinding) {
            ownProfile
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .swipesBackFromEdge()
                .task {
                    guard !didOpenInitialRoute, let initialRoute else { return }
                    didOpenInitialRoute = true
                    path.append(initialRoute)
                }
                .navigationDestination(for: YouRoute.self) { route in
                    launchScopedDestination(for: route)
                        .readableColumn()
                        .environment(\.openBeside, openBeside(from: route))
                        .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                        .modifier(OwnHeaderBar(drawsOwnHeader: route.isAvailableAtLaunch && Self.drawsOwnHeader(route)))
                }
                .confirmationDialog(
                    "Sign out of Pantopus?",
                    isPresented: $showsSignOutConfirm,
                    titleVisibility: .visible
                ) {
                    Button("Sign out", role: .destructive) {
                        Task { await auth.signOut() }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(SignOutWords.message)
                }
                .sheet(isPresented: $showsEditProfile) {
                    EditProfileView {
                        showsEditProfile = false
                        path.append(.myHomes)
                    }
                }
                .systemSheet($systemSheet)
                .findPeopleSheet(isPresented: $showFindPeople)
                .overlay(alignment: .topLeading) { debugTapTarget }
            #if DEBUG
                // Debug builds: the developer rows the Me screen used to list,
                // now behind "Developer tools" in your profile's account list.
                .confirmationDialog("Developer tools", isPresented: $debugToolsMenu, titleVisibility: .visible) {
                    Button("Open profile by ID") { debugProfileSheet = true }
                    Button("Open post by ID") { debugPostSheet = true }
                    Button("Invite an owner") { debugInviteHomeSheet = true }
                    Button("Disambiguate mail") { debugDisambiguateSheet = true }
                    Button("Open privacy handshake") { debugHandshakeSheet = true }
                    Button("Open invite token") { debugInviteTokenSheet = true }
                    Button("Open status: waiting") { path.append(.statusWaiting) }
                    Button("Open ceremonial mail") { path.append(.ceremonialMail) }
                    Button("Open ceremonial mail (opened)") { debugCeremonialMailOpenSheet = true }
                    Button("Cancel", role: .cancel) {}
                }
                .alert("Open profile", isPresented: $debugProfileSheet) {
                    TextField("User ID", text: $debugProfileId)
                    Button("Open") {
                        let id = debugProfileId.trimmingCharacters(in: .whitespaces)
                        if !id.isEmpty {
                            path.append(.publicProfile(userId: id))
                            debugProfileId = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Paste a Pantopus user UUID")
                }
                .alert("Open post", isPresented: $debugPostSheet) {
                    TextField("Post ID", text: $debugPostId)
                    Button("Open") {
                        let id = debugPostId.trimmingCharacters(in: .whitespaces)
                        if !id.isEmpty {
                            path.append(.pulsePost(postId: id))
                            debugPostId = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Paste a Pulse post UUID")
                }
                .alert("Invite owner", isPresented: $debugInviteHomeSheet) {
                    TextField("Home ID", text: $debugInviteHomeId)
                    Button("Open") {
                        let id = debugInviteHomeId.trimmingCharacters(in: .whitespaces)
                        if !id.isEmpty {
                            debugInviteFormHomeId = id
                            debugInviteHomeId = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Paste a home UUID")
                }
                .alert("Disambiguate mail", isPresented: $debugDisambiguateSheet) {
                    TextField("Mail ID", text: $debugDisambiguateMailId)
                    Button("Open") {
                        let id = debugDisambiguateMailId.trimmingCharacters(in: .whitespaces)
                        if !id.isEmpty {
                            debugDisambiguateFormMailId = id
                            debugDisambiguateMailId = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Paste a Mail UUID to route")
                }
                .alert("Open Privacy Handshake", isPresented: $debugHandshakeSheet) {
                    TextField("Persona handle", text: $debugHandshakeHandle)
                    Button("Open") {
                        let handle = debugHandshakeHandle.trimmingCharacters(in: .whitespaces)
                        if !handle.isEmpty {
                            path.append(.privacyHandshake(personaHandle: handle))
                            debugHandshakeHandle = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Type a persona handle to open the handshake")
                }
                .alert("Open Ceremonial Mail", isPresented: $debugCeremonialMailOpenSheet) {
                    TextField("Mail ID", text: $debugCeremonialMailOpenId)
                    Button("Open") {
                        let id = debugCeremonialMailOpenId.trimmingCharacters(in: .whitespaces)
                        if !id.isEmpty {
                            path.append(.ceremonialMailOpen(mailId: id))
                            debugCeremonialMailOpenId = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Paste a Mail UUID to open the ceremonial reader")
                }
                .alert("Open invite by token", isPresented: $debugInviteTokenSheet) {
                    TextField("Invite token", text: $debugInviteToken)
                    Button("Open") {
                        let token = debugInviteToken.trimmingCharacters(in: .whitespaces)
                        if !token.isEmpty, let url = URL(string: "pantopus://invite/\(token)") {
                            DeepLinkRouter.shared.handle(url: url)
                            debugInviteToken = ""
                        }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Type a token to fire pantopus://invite/<token>")
                }
                .sheet(item: Binding<DebugInviteHomeItem?>(
                    get: { debugInviteFormHomeId.map { DebugInviteHomeItem(id: $0) } },
                    set: { debugInviteFormHomeId = $0?.id }
                )) { item in
                    let email: String = {
                        if case let .signedIn(user) = auth.state { return user.email }
                        return ""
                    }()
                    InviteOwnerFormView(
                        homeId: item.id,
                        currentUserEmail: email
                    ) { debugInviteFormHomeId = nil }
                }
                .sheet(item: Binding<DebugDisambiguateItem?>(
                    get: { debugDisambiguateFormMailId.map { DebugDisambiguateItem(id: $0) } },
                    set: { debugDisambiguateFormMailId = $0?.id }
                )) { item in
                    DisambiguateMailFormView(
                        mailId: item.id
                    ) { debugDisambiguateFormMailId = nil }
                }
            #endif
        }
        .onChange(of: rootTabs?.savedRequest) { _, request in takeSavedRequest(request) }
    }

    /// The screens a list on this stack shows beside itself (`\.openBeside`): each wired as when it is pushed, on a copy
    /// of this root whose `path` has it right after its list.
    private func openBeside(from list: YouRoute?) -> OpenBeside {
        OpenBeside { key in
            guard let route = key.base as? YouRoute, route.opensBesideList else { return nil }
            return AnyView(
                OpenedBesideScreen(route: route, from: list, among: besidePlaces) { place in
                    wired(at: place).launchScopedDestination(for: place.route)
                }
                .id(route)
            )
        }
    }

    private func wired(at place: BesidePlace<YouRoute>) -> Self {
        var root = self
        root.besidePlace = place
        return root
    }

    /// Pushed screens that draw their own header (a Back or Close of their
    /// own). The stack's system bar is hidden on them so each shows exactly
    /// one Back. Every other route keeps the system bar, which is its only
    /// Back (lists, `.homeDashboard`, placeholders).
    static func drawsOwnHeader(_ route: YouRoute) -> Bool {
        switch route {
        case .homeRecord, .savePlace, .maintenanceDetail, .billDetail, .pollDetail, .calendarEventDetail, .emergencyItem,
             .documentDetail, .packageDetail, .helpCenter, .publicProfile, .pulsePost,
             .legalContent, .privacySettings, .knownBusinesses, .dataExport, .legal, .settings, .paymentsSettings,
             .mailItemDetail, .gigDetail, .listingDetail, .businessProfile, .businessItem, .editBusinessPage, .insights,
             .gigsFeed, .marketplace, .searchItems, .findItem, .selling, .audienceProfile, .supportTrainDetail, .manageTrain,
             .chatConversation, .explore, .ceremonialMailOpen, .mailboxMap, .vacationHold,
             .stamps, .mailTask, .mailTaskList, .mailTranslation, .packageGig, .earn,
             .businessOwner, .viewAs, .membershipDetail, .identityCenter, .blockedUsers,
             .creatorAudienceMembers, .broadcastDetail, .creatorInbox,
             .creatorInboxConversation, .fanInbox, .cancelClaim, .editGig,
             .transferOwnership, .mailRoutingQueue, .mailDay, .propertyDetails, .propertyCorrection,
             .christmasCards, .mailSentCard, .businessMapAt:
            true
        // Forms and wizards with their own Close.
        case .logMaintenance, .editMaintenance, .startPoll, .editAccessCode, .addCalendarEvent,
             .addEmergencyInfo, .uploadDocument, .addHouseholdTask, .editPersona,
             .composeBroadcast, .composePost, .editPost, .editSignup, .addGuest, .addBill,
             .claimOwnership, .verifyResidency, .verifyLandlord, .businessWaitlist,
             .createBusiness, .claimBusiness, .claimListing, .composeTask, .composeChecklistHire, .composeListing, .editListing,
             .startSupportTrain, .ceremonialMail, .privacyHandshake:
            true
        case let .scheduling(route):
            HubTabRoot.schedulingDrawsOwnHeader(route)
        default:
            false
        }
    }

    /// Identity Center rows open the existing screens. A18.5 — "Privacy
    /// Preview" opens the "View as" identity preview.
    static func identityCenterRoute(forRow id: String) -> YouRoute? {
        switch id {
        case "privacyPreview": .viewAs
        case "blockedPersonal": .blockedUsers
        case "homes": .myHomes
        case "businessProfiles": .myBusinesses
        case "dataExport": .dataExport
        default: nil
        }
    }

    /// Where a universal-search result opens in this stack; the same
    /// destinations as `HubTabRoot.route(forUniversalSearch:)`.
    static func route(forUniversalSearch destination: UniversalSearchDestination) -> YouRoute {
        switch destination {
        case let .task(gigId): .gigDetail(gigId: gigId)
        case let .person(userId): .publicProfile(userId: userId)
        case let .beacon(handle): .beaconProfile(handle: handle)
        case let .business(businessId): .businessProfile(businessId: businessId)
        case let .businessListing(listing, around): .businessMapAt(.place(listing, around: around))
        case let .home(homeId, isMember):
            if isMember { .homeDashboard(homeId: homeId) } else { .claimOwnership(homeId: homeId) }
        }
    }

    /// The business map, on a listing or where it was left: its cards open their screens on this stack.
    private func businessMap(opening: BusinessMapOpening? = nil) -> some View {
        let actions = BusinessMapActions(
            openBusiness: { businessId in path.append(.businessProfile(businessId: businessId)) },
            openChat: { destination in path.append(.chatConversation(destination)) },
            claim: { candidateId in path.append(.claimListing(candidateId: candidateId)) }
        )
        return BusinessMapView(actions: actions, opening: opening) { pop() }
            .readableColumnWidens(from: ReinventedPulseColumns.widensFrom)
    }

    /// A one-to-one chat with a support train's organizer.
    static func chatRoute(toHost host: HostedByFooter) -> YouRoute {
        .chatConversation(InboxConversationDestination(
            mode: .person(otherUserId: host.organizerUserId ?? ""),
            displayName: host.organizerDisplayName,
            initials: host.organizerInitials,
            identityKind: nil,
            verified: false
        ))
    }

    private var navigationPathBinding: Binding<NavigationPath> {
        Binding(
            get: { stack.navigationPath },
            set: { stack.replaceNavigationPath($0) }
        )
    }

    /// Your own profile (the 11-01 redesign): the page neighbors see, with
    /// Edit profile, Preview as and "Your account". Its rows push this cover's
    /// screens.
    @ViewBuilder private var ownProfile: some View {
        if let currentUserId {
            PublicProfileView(
                userId: currentUserId,
                onBack: { onClose?() },
                onOpenGig: { gigId in path.append(.gigDetail(gigId: gigId)) },
                onOpenProfile: { userId in path.append(.publicProfile(userId: userId)) },
                onOpenPost: { postId in path.append(.pulsePost(postId: postId)) },
                onClose: onClose,
                opensMenu: isTab,
                onOwnerDestination: { destination in
                    #if DEBUG
                    if destination == .developerTools {
                        debugToolsMenu = true
                        return
                    }
                    #endif
                    path.append(Self.route(for: destination))
                },
                expandMonthlyReceipt: expandMonthlyReceipt
            )
        }
    }

    /// The screen behind each "Your account" row (also used when the profile
    /// was pushed in another tab and asks the root to open this cover).
    static func route(for destination: ProfileOwnerDestination) -> YouRoute {
        switch destination {
        case .myPosts: .myPosts(initialTab: nil)
        case .connections: .connections
        case .supportTrains: .supportTrains
        case .savedPlaces: .savedPlaces
        case let .saved(category): .saved(category: category)
        case .settings: .settings
        case .myHomes: .myHomes
        case .help, .developerTools: .helpCenter
        case let .piece(start): .pieceEditor(start)
        case let .role(start): .roleEditor(start)
        case .shelf: .shelfEditor
        case let .doors(firstName): .doorsEditor(firstName: firstName)
        case let .conversation(userId, name):
            .chatConversation(InboxConversationDestination(
                mode: .person(otherUserId: userId),
                displayName: name,
                initials: initials(from: name),
                identityKind: nil,
                verified: false
            ))
        }
    }

    /// Saved, asked for from a page of this profile or by a link: over that page, or in place of the Saved on top.
    @MainActor
    private func takeSavedRequest(_ request: SavedRequest?) {
        guard let request, request.inCover != isTab else { return }
        rootTabs?.savedRequest = nil
        if case .saved = stack.last { stack.removeLast() }
        stack.append(.saved(category: request.category))
    }

    /// What a row of Saved opens: its own page on this stack where there is one, and the app's link elsewhere (a plan is
    /// the Plans tab's, a coupon the Mail tab's).
    @MainActor
    private func openSaved(_ item: SavedItemDTO) {
        switch item.kind {
        case "post": path.append(.pulsePost(postId: item.itemId))
        case "task": path.append(.gigDetail(gigId: item.itemId))
        case "item": path.append(.listingDetail(listingId: item.itemId))
        case "product":
            if let business = item.businessId { path.append(.businessItem(businessId: business, itemId: item.itemId)) }
        case "business": path.append(.businessProfile(businessId: item.itemId))
        case "plan": DeepLinkRouter.shared.handle(path: "/plans/\(item.itemId)")
        case "offer":
            if let delivery = item.deliveryId {
                DeepLinkRouter.shared.handle(path: "/mailbox/home/offers/\(delivery)")
            } else if let business = item.businessId {
                path.append(.businessProfile(businessId: business))
            }
        case "place":
            if let latitude = item.latitude, let longitude = item.longitude {
                path.append(.explore(focus: ExploreMapFocus(latitude: latitude, longitude: longitude, label: item.title)))
            }
        case "steps", "card": NotificationCenter.default.post(name: .savedOpensFieldGuide, object: nil)
        case "task_search": path.append(.searchTasks(words: item.query ?? ""))
        case "item_search": path.append(.searchItems(ItemSearch(words: item.query ?? "", filters: item.filters ?? ItemSearchFilters())))
        default: break
        }
    }

    private func popAfterListingUpdate(_: String) {
        Task { @MainActor in
            if !path.isEmpty { path.removeLast() }
        }
    }

    /// Pay & Wallet, where payouts are set up: it opens in the Place stack, and Back from it is this profile.
    private func openWallet() {
        rootTabs?.openPayAndWallet()
        onClose?()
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

    /// A business's page; `item` is the product or service it opens at.
    private func businessPage(_ businessId: String, at item: String? = nil) -> some View {
        BusinessProfileView(
            businessId: businessId,
            onBack: { Task { @MainActor in pop() } },
            onOpenMessages: { destination in
                Task { @MainActor in path.append(.chatConversation(destination)) }
            },
            onShare: { text in systemSheet = .share(items: [text]) },
            onOpenWebsite: { url in openURL(url) },
            onEdit: { id in
                Task { @MainActor in path.append(.editBusinessPage(businessId: id)) }
            },
            markedItemId: item
        )
        .opensPagesOver()
    }

    /// A closed business has no screens left: back to My businesses (which
    /// re-reads on `.businessClosed`), or onto it when the editor was opened another way.
    @MainActor
    private func showMyBusinesses(afterClosing businessId: String) {
        if path.contains(.myBusinesses) {
            while let last = path.last, last != .myBusinesses {
                path.removeLast()
            }
            return
        }
        path.removeAll { route in
            switch route {
            case let .editBusinessPage(id), let .businessOwner(id), let .businessProfile(id), let .businessItem(id, _):
                id == businessId
            default:
                false
            }
        }
        path.append(.myBusinesses)
    }

    /// A claim in review that gives no way into its Home yet: back to My homes,
    /// where the claim is listed, or onto it. The Home's own screens can't show it.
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
        path.append(.myHomes)
    }

    /// An app link on a Home's record page opens its screen on this stack; any
    /// other link goes through the app's link router.
    @MainActor
    private func openHomeRecordLink(_ link: String) {
        switch HomeRecordLinkTarget.resolve(link) {
        case let .record(homeId): path.append(.homeRecord(homeId: homeId))
        case let .claimOwnership(homeId): path.append(.claimOwnership(homeId: homeId))
        case let .verifyResidency(homeId): path.append(.verifyResidency(homeId: homeId))
        case let .waitingRoom(homeId): path.append(.waitingRoom(homeId: homeId))
        // A Home's record never sends the lookup's id-less steps; Add Home is their place.
        case .addLookedUpHome: path.append(.addHome)
        // Signed in on a Home's stack: nothing to sign up for, and saving opens Save a place.
        case .savePlace: path.append(.savePlace)
        case .signUp, .signIn: break
        case let .other(other): DeepLinkRouter.shared.handle(path: other)
        }
    }

    @MainActor
    private func handleWaitingRoomNav(_ nav: WaitingRoomNav, homeId _: String) {
        switch nav {
        case .notifications:
            path.append(.settings)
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
            // The screen the room was opened from, past the Home's own screen a link puts underneath.
            path.removeAll { route in
                switch route {
                case let .waitingRoom(rid), let .homeDashboard(rid):
                    rid == id
                default:
                    false
                }
            }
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

    /// Called by `ListingComposeWizardView` on success. Pops the wizard and
    /// pushes the new listing's detail so Back returns to My Listings, not
    /// the success step. Defined as a method (not a closure literal at the
    /// call site) so SwiftLint's `trailing_closure` rule doesn't try to
    /// convert the call — the trailing-closure form would bind to
    /// `onListingUpdated` (the last function-typed init param) instead of
    /// `onOpenListingDetail`.
    private func handleListingCreated(_ listingId: String) {
        Task { @MainActor in
            pop()
            path.append(.listingDetail(listingId: listingId))
        }
    }

    /// No-op overlay slot — we previously routed debug affordances via
    /// a 5-tap gesture; debug builds now list them under "Developer tools"
    /// in your profile's account list.
    private var debugTapTarget: some View {
        EmptyView()
    }

    /// Two-letter initials derived from a display name. Falls back to
    /// `··` when the input has no alphanumeric content so the chat header's
    /// avatar still renders.
    fileprivate static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let joined = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return joined.isEmpty ? "··" : joined
    }

    /// Project an `InboxConversationDestination.Mode` onto the
    /// `ChatThreadMode` consumed by `ChatConversationViewModel`.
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

    /// First-launch scope: a screen of a feature hidden for the first launch
    /// renders the "not in the app yet" placeholder instead.
    @ViewBuilder
    private func launchScopedDestination(for route: YouRoute) -> some View {
        if route.isAvailableAtLaunch {
            if route.isMailScreen {
                SensitiveScreenGuard(reason: HubRoute.mailGuardReason, onRejected: pop) {
                    destination(for: route)
                }
            } else {
                destination(for: route)
            }
        } else {
            NotYetAvailableView(tabName: "This feature", icon: .info)
        }
    }

    /// The Mailbox, pushed from You, wired into this stack's routes.
    private func makeMailboxRootModel() -> MailboxRootViewModel {
        let model = MailboxRootViewModel(
            onOpenMail: { mailId in
                Task { @MainActor in path.append(.mailItemDetail(mailId: mailId)) }
            },
            onOpenSearch: { path.append(.mailboxSearch) },
            onOpenMap: { path.append(.mailboxMap) },
            onOpenMailDay: { path.append(.mailDay(variant: .populated)) },
            onOpenEarn: { path.append(.earn) },
            onOpenVacationHold: { path.append(.vacationHold) },
            onOpenStamps: { path.append(.stamps) },
            onOpenUnboxing: { path.append(.unboxing(mailId: nil)) },
            onOpenCompose: { path.append(.ceremonialMail) },
            onOpenRoutingQueue: { path.append(.mailRoutingQueue) },
            onOpenMailParty: { path.append(.mailParty) },
            onOpenCommunity: { path.append(.communityMail) },
            onOpenRecords: { path.append(.homeRecords) },
            onOpenMailTasks: {
                path.append(.mailTaskList(mailId: nil, mailSubject: nil, mailSender: nil))
            }
        )
        model.onOpenChristmasCards = { path.append(.christmasCards) }
        model.onOpenSentCard = { id in path.append(.mailSentCard(id: id)) }
        return model
    }

    @ViewBuilder
    private func destination(for route: YouRoute) -> some View {
        switch route {
        case .signOutConfirm:
            EmptyView()
        case .mailboxRoot:
            MailboxRootView(viewModel: makeMailboxRootModel())
        case .christmasCards:
            HolidayCardFlowView(
                viewModel: HolidayCardFlowViewModel(fromName: MailPieceRecipient.personName),
                asksForSent: true,
                onSeeInSent: { cardId in
                    // Back to the Mailbox, which shows Sent and the card.
                    Task { @MainActor in
                        pop()
                        NotificationCenter.default.post(name: .mailboxOpenSent, object: cardId)
                    }
                },
                onClose: { Task { @MainActor in pop() } }
            )
        case let .mailSentCard(id):
            MailSentPieceView(viewModel: MailSentPieceViewModel(id: id)) {
                Task { @MainActor in pop() }
            }
            // A notice that swaps one open Sent page for another gets a fresh page,
            // not the first piece's view model.
            .id(id)
        case .communityMail:
            CommunityMailView(
                viewModel: CommunityMailViewModel { Task { @MainActor in pop() } }
            )
        case .homeRecords:
            HomeRecordsView(
                viewModel: HomeRecordsViewModel(
                    onBack: { Task { @MainActor in pop() } },
                    onOpenMail: { mailId in
                        Task { @MainActor in path.append(.mailItemDetail(mailId: mailId)) }
                    }
                )
            )
        case .mailboxMap:
            MailboxMapView { Task { @MainActor in pop() } }
        case let .mailDay(variant):
            // Keep the `onClose:` label: as a trailing closure it binds to
            // `onSeeHistory` and Back does nothing.
            // swiftlint:disable:next trailing_closure
            MailDayView(viewModel: MailDayViewModel(variant: variant), onClose: { Task { @MainActor in pop() } })
        case .mailboxSearch:
            MailboxSearchView(
                viewModel: MailboxSearchViewModel(
                    onOpenMail: { mailId in
                        Task { @MainActor in path.append(.mailItemDetail(mailId: mailId)) }
                    },
                    onCancel: {
                        Task { @MainActor in
                            if !path.isEmpty { path.removeLast() }
                        }
                    }
                )
            )
        case .vacationHold:
            VacationHoldView(
                // Keep the `onBack:` label: as a trailing closure it binds to
                // the last closure (`onPickToDate`) and Back does nothing.
                // swiftlint:disable:next trailing_closure
                viewModel: VacationHoldViewModel(onBack: { Task { @MainActor in pop() } })
            )
        case let .mailItemDetail(mailId):
            // T6.5b (P20) — Generic A17.1 mail detail. P21–P23 will
            // extend this with package / coupon / booklet / certified
            // variants that compose the same shell with their own slots.
            MailDetailView(
                mailId: mailId,
                onBack: { Task { @MainActor in pop() } },
                onOpenSenderProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                },
                onOpenSenderBusiness: { businessId in
                    Task { @MainActor in path.append(.businessProfile(businessId: businessId)) }
                },
                onOpenExtractedTask: { sourceMailId in
                    // A17.12 — the certified-notice "view task" affordance
                    // opens the mail-derived task keyed by its source mail.
                    Task { @MainActor in path.append(.mailTask(taskId: sourceMailId)) }
                },
                onOpenCeremonialMail: { ceremonialId in
                    // Replace (not push) so Back returns to the Mailbox,
                    // matching RN's `router.replace`.
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        path.append(.ceremonialMailOpen(mailId: ceremonialId))
                    }
                },
                onCreateTask: { mailSubject, mailSender in
                    // A17.12 — RN's "Create Task" in the detail MORE row
                    // (`src/app/mailbox/detail.tsx:221-227`).
                    Task { @MainActor in
                        path.append(.mailTaskList(mailId: mailId, mailSubject: mailSubject, mailSender: mailSender))
                    }
                },
                onOpenUnboxing: {
                    Task { @MainActor in path.append(.unboxing(mailId: mailId)) }
                },
                onAskNeighbor: { isPreDelivery in
                    // A17.8 → "Ask a Neighbor" (RN `mailbox/package.tsx:204`).
                    Task { @MainActor in
                        path.append(.packageGig(mailId: mailId, isPreDelivery: isPreDelivery))
                    }
                },
                // "Open the next card": the next card's page takes this one's place, so ✕ still returns to the Mailbox.
                onOpenNextCard: { nextId in
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        path.append(.mailItemDetail(mailId: nextId))
                    }
                }
            )
        case .settings:
            SettingsView(
                onClose: { Task { @MainActor in pop() } },
                onEditProfile: { showsEditProfile = true },
                onOpenVerificationHomes: { Task { @MainActor in path.append(.myHomes) } },
                onOpenWallet: openWallet,
                onOpenAudienceProfile: { Task { @MainActor in path.append(.audienceProfile) } },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case .paymentsSettings:
            SettingsView(
                initialRoute: .payments,
                onClose: { Task { @MainActor in pop() } },
                onEditProfile: { showsEditProfile = true },
                onOpenVerificationHomes: { Task { @MainActor in path.append(.myHomes) } },
                onOpenWallet: openWallet,
                onOpenAudienceProfile: { Task { @MainActor in path.append(.audienceProfile) } },
                onSignedOut: { Task { @MainActor in pop() } }
            )
        case let .placeholder(label):
            NotYetAvailableView(tabName: label, icon: .info)
        case .helpCenter:
            HelpCenterView { Task { @MainActor in pop() } }
        case .privacySettings:
            // `PrivacyView` (not a bare `GroupedListView`) — it hosts the
            // account-delete confirm sheet the destructive row opens.
            PrivacyView(viewModel: PrivacySettingsViewModel { link in
                switch link {
                case .dataExport: path.append(.dataExport)
                case .privacyPolicy: path.append(.legalContent(.privacy))
                case .knownBusinesses: path.append(.knownBusinesses)
                }
            }) { Task { @MainActor in pop() } }
        case .knownBusinesses:
            KnownBusinessesView { Task { @MainActor in pop() } }
        case .dataExport:
            DataExportView { Task { @MainActor in pop() } }
        case .blockedUsers:
            BlockedUsersView { Task { @MainActor in pop() } }
        case .legal:
            LegalIndexView(
                onBack: { Task { @MainActor in pop() } },
                onSelect: { doc in path.append(.legalContent(doc)) }
            )
        case let .legalContent(doc):
            LegalContentView(document: doc) {
                if !path.isEmpty { path.removeLast() }
            }
        case .addHome, .addHomeAt, .joinHome:
            AddHomeWizardView(
                viewModel: AddHomeWizardViewModel(
                    requiredHomeId: route.homeEntryTarget,
                    initialSearchQuery: route.addHomeSearchQuery
                ),
                onOpenHomes: {
                    path.removeAll { $0.isHomeEntry || $0 == .myHomes }
                    path.append(.myHomes)
                },
                onOpenClaimOwnership: { homeId in
                    path.removeAll { $0.isHomeEntry }
                    path.append(.claimOwnership(homeId: homeId))
                },
                onOpenWaitingRoom: { homeId in
                    path.removeAll { $0.isHomeEntry }
                    path.append(.waitingRoom(homeId: homeId))
                }
            )
        case .findHome:
            FindHomeView(
                onBack: { if !path.isEmpty { path.removeLast() } },
                onOpenClaimOwnership: { homeId in
                    Task { @MainActor in path.append(.claimOwnership(homeId: homeId)) }
                },
                onOpenHome: { homeId in Task { @MainActor in path.append(.homeDashboard(homeId: homeId)) } },
                onOpenAddHome: { typed in
                    Task { @MainActor in path.append(typed.isEmpty ? .addHome : .addHomeAt(address: typed)) }
                }
            )
        case .myClaims:
            MyClaimsListView(
                viewModel: MyClaimsListViewModel(
                    onStartNewClaim: {
                        Task { @MainActor in path.append(.addHome) }
                    },
                    onOpenClaim: { claimId in
                        Task { @MainActor in path.append(.claimStatus(claimId: claimId)) }
                    }
                )
            )
        case let .claimStatus(claimId):
            ClaimEvidenceDestinationView(claimId: claimId)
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
                case .home: path.append(.homeDashboard(homeId: homeId))
                case .document: path.append(.verifyResidency(homeId: homeId))
                case .mail: path.append(.postcardVerification(homeId: homeId))
                case .ownership: path.append(.claimOwnership(homeId: homeId))
                case .addHome: path.append(.joinHome(homeId: homeId))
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
                }
            )
        // Wave A — pre-staged placeholder destinations. When an A.x screen
        // ships, swap its single line below for the real view.
        case let .membershipDetail(personaId):
            MembershipDetailView(
                viewModel: MembershipDetailViewModel(personaId: personaId),
                onBack: { Task { @MainActor in pop() } },
                onShare: {
                    systemSheet = .share(
                        items: ["Check out this membership on Pantopus — \(InviteLinks.siteURLString)"]
                    )
                },
                onOpenPersona: {
                    Task { @MainActor in path.append(.placeholder(label: "Creator profile")) }
                },
                onUpdatePayment: {
                    Task { @MainActor in path.append(.placeholder(label: "Update payment")) }
                },
                onCancel: {
                    Task { @MainActor in path.append(.placeholder(label: "Membership cancelled")) }
                },
                // Change tier + refund request are real in-screen flows now
                // (tier picker sheet / refund sheet), not placeholder pushes.
                onOpenInbox: { resolvedPersonaId in
                    Task { @MainActor in
                        path.append(
                            .fanInbox(personaId: resolvedPersonaId.isEmpty ? personaId : resolvedPersonaId)
                        )
                    }
                }
            )
        case .professionalProfile:
            ProfessionalProfileView { Task { @MainActor in pop() } }
        case .editPersona:
            // The editor resolves the signed-in user's Beacon itself via
            // GET /api/personas/me, so the route payload is advisory only.
            EditPersonaView(
                onClose: { if !path.isEmpty { path.removeLast() } },
                onViewBeacon: { handle in Task { @MainActor in path.append(.beaconProfile(handle: handle)) } }
            )
        case let .composeBroadcast(personaId):
            ComposeBroadcastView(
                viewModel: .live(personaId: personaId) {
                    if !path.isEmpty { path.removeLast() }
                }
            ) {
                if !path.isEmpty { path.removeLast() }
            }
        case .offers:
            OffersView(
                viewModel: OffersViewModel(
                    onOpenOfferDetail: { dto in
                        guard let gigId = dto.gigId ?? dto.gig?.id else { return }
                        Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                    },
                    onBrowseListings: {
                        Task { @MainActor in path.append(.marketplace) }
                    },
                    onPostTask: {
                        Task { @MainActor in path.append(.composeTask) }
                    }
                )
            )
        case let .gigDetail(gigId):
            GigDetailView(
                viewModel: GigDetailViewModel(gigId: gigId),
                onBack: { Task { @MainActor in pop() } },
                onOpenChat: { destination in
                    Task { @MainActor in
                        path.append(.chatConversation(destination))
                    }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                }
            )
            .id(gigId)
            .pushedPage(gigId)
        case .marketplace:
            MarketplaceView(
                onOpenListing: { listingId in
                    Task { @MainActor in path.append(.listingDetail(listingId: listingId)) }
                },
                onCompose: {
                    Task { @MainActor in path.append(.composeListing) }
                },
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
                        path.append(.chatConversation(InboxConversationDestination(
                            mode: .person(otherUserId: sellerId),
                            displayName: name,
                            initials: Self.initials(from: name),
                            identityKind: nil,
                            verified: false
                        )))
                    }
                },
                onOpenInbox: {
                    // The seller's own "Message" opens their Messages inbox, under this cover.
                    rootTabs?.selected = .messages
                    onClose?()
                },
                onViewOffers: { dto in
                    Task { @MainActor in
                        path.append(.listingOffers(listingId: dto.id, title: dto.title))
                    }
                },
                onEditListing: { dto in
                    Task { @MainActor in
                        path.append(.editListing(listingId: dto.id, jumpToStep: nil))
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
                            path.append(.marketplace)
                        }
                    }
                },
                onOpenChat: { chat in path.append(.chatConversation(chat)) },
                onOpenProfile: { path.append(.publicProfile(userId: $0)) },
                onOpenItem: { path.append(.listingDetail(listingId: $0)) }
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
                        Task { @MainActor in
                            path.append(.publicProfile(userId: buyer.id))
                        }
                    },
                    onMessageBuyer: { offer in
                        guard let chat = ListingOffersViewModel.buyerChat(
                            for: offer, listingId: listingId, listingTitle: titleHint
                        ) else { return }
                        Task { @MainActor in path.append(.chatConversation(chat)) }
                    },
                    onEditPrice: {
                        Task { @MainActor in
                            path.append(.editListing(listingId: listingId, jumpToStep: .price))
                        }
                    }
                ),
                onOpenChat: { chat in path.append(.chatConversation(chat)) }
            )
            .pushedPage(listingId)
        case .composeListing:
            ListingComposeWizardView { listingId in
                path.removeAll { $0 == .composeListing }
                path.append(.listingDetail(listingId: listingId))
            }
        case let .editListing(listingId, jumpToStep):
            ListingComposeWizardView(
                mode: .edit(listingId: listingId, jumpToStep: jumpToStep),
                onListingUpdated: popAfterListingUpdate
            )
        case let .myPosts(initialTab):
            MyPostsView(
                viewModel: MyPostsViewModel(
                    initialTab: initialTab ?? MyPostsTab.active,
                    onOpenPost: { dto in
                        Task { @MainActor in path.append(.pulsePost(postId: dto.id)) }
                    },
                    onCompose: {
                        // No preset purpose: the composer asks what the post is for.
                        Task { @MainActor in path.append(.composePost(intent: PulseIntent.all.rawValue)) }
                    },
                    onEditPost: { dto in
                        Task { @MainActor in path.append(.editPost(postId: dto.id)) }
                    }
                )
            )
        case let .composePost(intent):
            PulseComposeFlowView(
                prefillFeedIntent: PulseIntent(rawValue: intent),
                // No kind asked for (My posts' "New post"): on the words, as every Post while the new Pulse is on.
                opensOnWords: intent == PulseIntent.all.rawValue && PulseReinventedFlags.shared.isOn,
                onCancel: {
                    if !path.isEmpty { path.removeLast() }
                },
                onPosted: { _ in
                    if !path.isEmpty { path.removeLast() }
                }
            )
        case let .editPost(postId):
            PulseComposeFlowView(
                editingPostId: postId,
                onCancel: {
                    if !path.isEmpty { path.removeLast() }
                },
                onPosted: { _ in
                    if !path.isEmpty { path.removeLast() }
                }
            )
        case let .pulsePost(postId):
            PulsePostDetailView(
                postId: postId,
                currentUserId: currentUserId,
                onBack: { Task { @MainActor in pop() } },
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                },
                onEdit: { id in
                    Task { @MainActor in path.append(.editPost(postId: id)) }
                },
                onOpenBusiness: { business in
                    // A "Nearby Providers" row (username) or a business author (id) → `/business/:key`.
                    Task { @MainActor in path.append(.businessProfile(businessId: business)) }
                },
                onOpenSaved: { path.append(.saved(category: "posts")) },
                onOpenPost: { id in path.append(.pulsePost(postId: id)) }
            )
        case let .insights(asked):
            InsightsPage(asked: asked) { pop() }
        case .myBids:
            MyBidsView(
                viewModel: MyBidsViewModel(
                    onOpenBid: { dto in
                        Task { @MainActor in
                            if let gigId = dto.gigId {
                                path.append(.gigDetail(gigId: gigId))
                            }
                        }
                    },
                    onBrowseTasks: {
                        Task { @MainActor in path.append(.gigsFeed) }
                    },
                    onMessageClient: { dto in
                        Task { @MainActor in
                            guard let posterId = dto.gig?.userId else { return }
                            let name = dto.gig?.title ?? "Conversation"
                            path.append(.chatConversation(InboxConversationDestination(
                                mode: .person(otherUserId: posterId),
                                displayName: name,
                                initials: Self.initials(from: name),
                                identityKind: nil,
                                verified: false
                            )))
                        }
                    }
                    // Edit-bid + Leave-review are presented as sheets from
                    // inside the screen (P3.4) — no router wiring needed.
                )
            )
        case .gigsFeed:
            GigsFeedView(
                onOpenGig: { gigId in
                    Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                },
                onCompose: { _ in
                    Task { @MainActor in path.append(.composeTask) }
                },
                onOpenMap: { category in
                    Task { @MainActor in path.append(.tasksMap(categoryKey: category.rawValue)) }
                },
                onOpenSearch: {
                    Task { @MainActor in path.append(.gigSearch) }
                },
                onBack: { Task { @MainActor in pop() } },
                onOpenSupportTrain: { trainId in
                    Task { @MainActor in path.append(.supportTrainDetail(supportTrainId: trainId)) }
                },
                onOpenMyTasks: { Task { @MainActor in path.append(.myTasks) } },
                onOpenMySupportTrains: { Task { @MainActor in path.append(.supportTrains) } }
            )
        case .gigSearch:
            GigSearchView(
                onOpenGig: { gigId in
                    Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
        case let .tasksMap(categoryKey):
            TasksMapView(
                viewModel: TasksMapViewModel(
                    initialCategory: GigsCategory(rawValue: categoryKey) ?? .all
                ),
                onOpenTask: { taskId in
                    Task { @MainActor in path.append(.gigDetail(gigId: taskId)) }
                },
                onCompose: { _ in
                    Task { @MainActor in path.append(.composeTask) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
        case .myTasks:
            MyTasksView(
                viewModel: MyTasksViewModel(
                    onOpenTask: { dto in
                        path.append(.gigDetail(gigId: dto.id))
                    },
                    onOpenBids: { dto in
                        // Gig detail's "Manage bids" sheet renders the
                        // full bid list — the dedicated bids surface
                        // lands with T2.3.
                        path.append(.gigDetail(gigId: dto.id))
                    },
                    onEditTask: { dto in
                        path.append(.editGig(gigId: dto.id))
                    },
                    onMessageWorker: { dto in
                        path.append(.gigDetail(gigId: dto.id))
                    },
                    onLeaveReview: { dto in
                        path.append(.gigDetail(gigId: dto.id))
                    },
                    onPostTask: {
                        path.append(.composeTask)
                    },
                    onRepost: { _ in
                        path.append(.composeTask)
                    },
                    // This stack's composer route takes no category, so a rebook opens it unfilled.
                    onRebook: { _ in
                        path.append(.composeTask)
                    }
                )
            )
        case .composeTask:
            GigComposeWizardView(preselectedCategoryKey: nil) { gigId in
                // Replace the wizard with the gig's detail so Back goes
                // back to My tasks, not the success screen.
                path.removeAll { $0 == .composeTask }
                path.append(.gigDetail(gigId: gigId))
            }
        case let .composeChecklistHire(category, checklist):
            GigComposeWizardView(preselectedCategoryKey: category, checklistLink: checklist) { gigId in
                path.removeAll { route in
                    if case .composeChecklistHire = route { return true }
                    return false
                }
                path.append(.gigDetail(gigId: gigId))
            }
        case let .editGig(gigId):
            PostGigV1View(
                viewModel: PostGigV1ViewModel(editGigId: gigId),
                onClose: { Task { @MainActor in pop() } }
            ) { savedGigId in
                // Replace the editor with the gig's detail so Back goes
                // back to My tasks, not the stale edit form.
                path.removeAll { route in
                    if case .editGig = route { return true }
                    return false
                }
                path.append(.gigDetail(gigId: savedGigId))
            }
        case .connections:
            ConnectionsView(
                viewModel: ConnectionsViewModel(
                    onMessage: { target in
                        Task { @MainActor in
                            path.append(.chatConversation(InboxConversationDestination(
                                mode: .person(otherUserId: target.userId),
                                displayName: target.displayName,
                                initials: target.initials,
                                identityKind: nil,
                                verified: target.verified
                            )))
                        }
                    },
                    // The search of people, as on Android and the website; the contacts are for inviting somebody.
                    onFindPeople: { Task { @MainActor in path.append(.peopleSearch) } },
                    onInvite: { showFindPeople = true },
                    onOpenProfile: { userId in
                        Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                    },
                    onOpenBlockedUsers: { Task { @MainActor in path.append(.blockedUsers) } }
                )
            )
        case .supportTrains:
            SupportTrainsView(
                viewModel: SupportTrainsViewModel(
                    onStartTrain: {
                        Task { @MainActor in path.append(.startSupportTrain) }
                    },
                    // The train's detail, as from Hub: a helper's or a nearby train isn't the
                    // organizer's to review, and organizers reach Review signups from there.
                    onOpenTrain: { trainId in
                        Task { @MainActor in path.append(.supportTrainDetail(supportTrainId: trainId)) }
                    },
                    onSearch: {
                        Task { @MainActor in path.append(.searchSupportTrains) }
                    }
                )
            )
        case let .supportTrainDetail(supportTrainId):
            SupportTrainDetailView(
                viewModel: SupportTrainDetailViewModel(trainId: supportTrainId),
                onBack: { Task { @MainActor in pop() } },
                onOpenManage: { Task { @MainActor in path.append(.manageTrain(trainId: supportTrainId)) } },
                // The You stack shares like Place and Tasks (B14).
                onShare: {
                    systemSheet = .share(items: [SupportTrainShareText.message(trainId: supportTrainId)])
                },
                onEditSignup: { reservation, zone in
                    Task { @MainActor in
                        path.append(.editSignup(supportTrainId: supportTrainId, reservation: reservation, timeZoneId: zone))
                    }
                },
                onMessageHost: { host in
                    Task { @MainActor in path.append(Self.chatRoute(toHost: host)) }
                },
                onOpenChat: { destination in
                    Task { @MainActor in path.append(.chatConversation(destination)) }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                }
            )
        case .searchSupportTrains:
            SupportTrainsSearchView(
                viewModel: SupportTrainsSearchViewModel(
                    onOpenTrain: { trainId in
                        Task { @MainActor in path.append(.supportTrainDetail(supportTrainId: trainId)) }
                    },
                    onCancel: { Task { @MainActor in pop() } }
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
                    Task { @MainActor in
                        if !path.isEmpty { path.removeLast() }
                        path.append(.supportTrainDetail(supportTrainId: trainId))
                    }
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
                        // (`backend/routes/supportTrains.js:3214`), matching
                        // the same route in `HubTabRoot`.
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
                        Task { @MainActor in
                            path.append(.chatConversation(HubTabRoot.chatDestination(toHelper: reservation)))
                        }
                    },
                    onEdit: { reservation in
                        Task { @MainActor in
                            path.append(.editSignup(supportTrainId: supportTrainId, reservation: reservation))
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
                onClose: { Task { @MainActor in pop() } },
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
                            path.append(.supportTrainDetail(supportTrainId: trainId))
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
        case .identityCenter:
            IdentityCenterView(
                onBack: { Task { @MainActor in pop() } },
                onOpenIdentity: { card in
                    Task { @MainActor in
                        switch card.kind {
                        case .professional:
                            // A.5 — "Edit professional profile" from the
                            // Professional identity card.
                            path.append(.professionalProfile)
                        case .local:
                            // The Local profile is what Edit profile edits.
                            showsEditProfile = true
                        case .personal:
                            // The account-level identity lives in Settings.
                            path.append(.settings)
                        case .publicProfile:
                            path.append(.audienceProfile)
                        }
                    }
                },
                onOpenRow: { row in
                    Task { @MainActor in
                        if let route = Self.identityCenterRoute(forRow: row.id) {
                            path.append(route)
                        }
                    }
                }
            )
        case .audienceProfile:
            AudienceProfileView(
                onBack: { Task { @MainActor in pop() } },
                // Followers are membership pseudonyms with no profile of their
                // own; "Your audience" holds the per-member actions.
                onOpenFollower: { _ in
                    Task { @MainActor in path.append(.creatorAudienceMembers) }
                },
                onOpenThread: { _ in
                    Task { @MainActor in path.append(.creatorInbox) }
                },
                onOpenBroadcast: { card, tierSegments in
                    Task { @MainActor in
                        path.append(.broadcastDetail(
                            broadcastId: card.id,
                            card: card,
                            tierSegments: tierSegments
                        ))
                    }
                },
                onOpenSetup: {
                    // This CTA only shows without a Beacon, and payments need
                    // one: open Beacon creation, as web's setup starts there.
                    Task { @MainActor in path.append(.editPersona(personaId: "")) }
                },
                onOpenCreatorInbox: {
                    Task { @MainActor in path.append(.creatorInbox) }
                },
                onComposeBroadcast: { personaId in
                    Task { @MainActor in path.append(.composeBroadcast(personaId: personaId)) }
                },
                onOpenEditPersona: {
                    Task { @MainActor in path.append(.editPersona(personaId: "")) }
                },
                onOpenFollowing: {
                    Task { @MainActor in path.append(.following) }
                },
                onOpenMembers: {
                    Task { @MainActor in path.append(.creatorAudienceMembers) }
                },
                onOpenBeacons: {
                    Task { @MainActor in path.append(.beaconsFeed) }
                }
            )
        case .creatorAudienceMembers:
            YourAudienceView { Task { @MainActor in pop() } }
        case .beaconsFeed:
            BeaconsFeedView(
                // Same wiring as the Hub stack's Beacon Updates.
                onOpenPost: { postId in
                    Task { @MainActor in path.append(.pulsePost(postId: postId)) }
                },
                onCompose: { intent in
                    Task { @MainActor in path.append(.composePost(intent: intent.rawValue)) }
                },
                onDiscover: { Task { @MainActor in path.append(.beaconSearch) } },
                onFollowing: { Task { @MainActor in path.append(.following) } },
                onBack: { Task { @MainActor in pop() } }
            )
        case .following:
            FollowingView(
                viewModel: FollowingViewModel(
                    onBack: { Task { @MainActor in pop() } },
                    onDiscover: { Task { @MainActor in path.append(.beaconSearch) } },
                    onOpenPersona: { handle in
                        Task { @MainActor in path.append(.beaconProfile(handle: handle)) }
                    },
                    onOpenPost: { postId in
                        Task { @MainActor in path.append(.pulsePost(postId: postId)) }
                    }
                )
            )
        case .beaconSearch, .peopleSearch:
            UniversalSearchView(
                viewModel: UniversalSearchViewModel(initialTab: route == .beaconSearch ? .beacons : .all),
                onOpen: { destination in
                    Task { @MainActor in path.append(Self.route(forUniversalSearch: destination)) }
                },
                onBrowseNearbyBusinesses: { Task { @MainActor in path.append(.discoverBusinesses) } },
                onBack: { Task { @MainActor in pop() } }
            )
        case let .beaconProfile(handle):
            BeaconProfileView(
                mode: .visitor(handle: handle),
                onBack: { Task { @MainActor in pop() } },
                onEditPersona: { personaId in
                    Task { @MainActor in path.append(.editPersona(personaId: personaId)) }
                },
                onComposeBroadcast: { personaId in
                    Task { @MainActor in path.append(.composeBroadcast(personaId: personaId)) }
                },
                onOpenLink: { url in UIApplication.shared.open(url) }
            )
        case let .explore(focus):
            ExploreMapView(
                focus: focus,
                onOpenEntity: { entity in
                    Task { @MainActor in
                        switch entity.kind {
                        case .task: path.append(.gigDetail(gigId: entity.id))
                        case .item: path.append(.listingDetail(listingId: entity.id))
                        case .post: path.append(.pulsePost(postId: entity.id))
                        case .spot: path.append(.businessProfile(businessId: entity.id))
                        // `homes` markers are neighborhood addresses, not homes
                        // the viewer owns — the backend has no viewer-facing
                        // detail route for someone else's home, so the tap
                        // selects the pin and the rail card carries the
                        // address + locality. Mirrors HubTabRoot.swift:2499.
                        case .home: break
                        }
                    }
                },
                onBack: { Task { @MainActor in pop() } },
                onOpenSaved: { Task { @MainActor in path.append(.savedPlaces) } }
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
        case .placeArrival:
            PendingPlaceView(
                viewModel: PendingPlaceViewModel(userId: currentUserId ?? ""),
                onDone: { pop() },
                onToday: {
                    pop()
                    if let userId = currentUserId {
                        DeepLinkRouter.shared.handle(path: "/app/today", expectedUserID: userId)
                    }
                },
                onSavedPlaces: { pop() },
                onSetUpHome: { address in path.append(.addHomeAt(address: address)) }
            )
        case let .saved(category):
            SavedView(
                category: category,
                onHandle: { path.append(.findItem(FindItemStart(savedSearchId: $0.itemId))) },
                onOpen: { openSaved($0) }
            )
            .id(category)
        case let .searchTasks(words):
            GigSearchView(
                startsWith: words,
                onOpenGig: { gigId in
                    Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
        case let .searchItems(search):
            MarketplaceView(
                viewModel: MarketplaceViewModel(opensOn: search),
                onOpenListing: { listingId in
                    Task { @MainActor in path.append(.listingDetail(listingId: listingId)) }
                },
                onCompose: { Task { @MainActor in path.append(.composeListing) } },
                onBack: { Task { @MainActor in pop() } }
            )
            .pushedPage(search)
        case let .findItem(start):
            FindItemScreen(start: start) { Task { @MainActor in pop() } }
                .pushedPage(start)
        case .savedPlaces:
            SavedPlacesView(
                viewModel: SavedPlacesViewModel(
                    onBack: { Task { @MainActor in pop() } },
                    onExplore: {
                        Task { @MainActor in
                            if !path.isEmpty { path.removeLast() }
                            path.append(.explore(focus: nil))
                        }
                    },
                    onSavePlace: { Task { @MainActor in path.append(.savePlace) } },
                    onOpenMap: { latitude, longitude, label in
                        Task { @MainActor in
                            if !path.isEmpty { path.removeLast() }
                            path.append(.explore(focus: ExploreMapFocus(
                                latitude: latitude,
                                longitude: longitude,
                                label: label
                            )))
                        }
                    }
                )
            )
        case let .broadcastDetail(broadcastId, card, tierSegments):
            BroadcastDetailView(
                viewModel: BroadcastDetailViewModel(
                    broadcastId: broadcastId,
                    seed: card,
                    tierSegments: tierSegments
                ),
                onBack: { Task { @MainActor in pop() } },
                onOverflow: {},
                onReply: {
                    Task { @MainActor in path.append(.creatorInbox) }
                },
                onBoost: nil,
                onPin: nil
            )
        case .creatorInbox:
            CreatorInboxView(
                onBack: { Task { @MainActor in pop() } },
                onOpenThread: { row in
                    Task { @MainActor in
                        // The row id IS the PersonaDmThread id — persona DMs
                        // carry no counterparty user id to fall back to.
                        let dest = CreatorInboxThreadDestination(
                            personaId: row.personaId,
                            threadId: row.id,
                            displayName: row.displayName.isEmpty ? row.handle : row.displayName,
                            initials: row.initials,
                            verified: row.verifiedLocal,
                            tierName: row.tierName ?? "Free",
                            tierRank: row.tierRank
                        )
                        path.append(.creatorInboxConversation(dest))
                    }
                },
                // "Send a broadcast · Compose" opens the composer; it resolves
                // the Beacon from GET /api/personas/me if the id is still empty.
                onOpenBroadcast: { personaId in
                    Task { @MainActor in path.append(.composeBroadcast(personaId: personaId)) }
                },
                onOpenSettings: {
                    // No native DM-policy editor exists; the Beacon (tiers,
                    // messaging) is set up and managed from the audience profile.
                    Task { @MainActor in path.append(.audienceProfile) }
                }
            )
        case let .creatorInboxConversation(dest):
            PersonaDmThreadView(
                personaId: dest.personaId,
                threadId: dest.threadId
            ) { Task { @MainActor in pop() } }
        case let .fanInbox(personaId):
            FanInboxView(
                personaId: personaId,
                onBack: { Task { @MainActor in pop() } },
                onChangeTier: {
                    Task { @MainActor in
                        pop()
                    }
                }
            )
        case let .chatConversation(dest):
            ChatConversationView(
                viewModel: ChatConversationViewModel(
                    mode: Self.chatMode(for: dest.mode),
                    counterparty: Self.chatCounterparty(for: dest),
                    currentUserId: currentUserId ?? "",
                    initialTopic: dest.initialTopic,
                    asBusinessUserId: dest.asBusinessUserId
                ),
                mode: dest.kind,
                roomPersonUserId: dest.personUserId,
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                },
                onBack: { Task { @MainActor in pop() } }
            )
            .environment(\.closesChatSheet, isTab ? nil : onClose)
        case let .homeBills(homeId):
            BillsListView(
                viewModel: BillsListViewModel(
                    homeId: homeId,
                    onOpenBill: { billId in
                        Task { @MainActor in path.append(.billDetail(homeId: homeId, billId: billId)) }
                    },
                    onAddBill: {
                        Task { @MainActor in path.append(.addBill(homeId: homeId, billId: nil)) }
                    }
                )
            )
        case let .billDetail(homeId, billId):
            BillDetailView(
                homeId: homeId,
                billId: billId,
                onBack: { Task { @MainActor in pop() } },
                onEdit: {
                    Task { @MainActor in path.append(.addBill(homeId: homeId, billId: billId)) }
                }
            )
        case let .addBill(homeId, billId):
            AddBillWizardView(
                homeId: homeId,
                billId: billId,
                onClose: { Task { @MainActor in pop() } },
                onCreated: { newBillId in
                    path.removeAll { route in
                        if case .addBill = route { return true }
                        return false
                    }
                    path.append(.billDetail(homeId: homeId, billId: newBillId))
                },
                onUpdated: {
                    if !path.isEmpty { path.removeLast() }
                }
            )
        case let .propertyDetails(homeId):
            PropertyDetailsView(
                homeId: homeId,
                onBack: { Task { @MainActor in pop() } },
                onRequestCorrection: {
                    Task { @MainActor in path.append(.propertyCorrection(homeId: homeId)) }
                }
            )
        case let .propertyCorrection(homeId):
            PropertyCorrectionView(homeId: homeId) { pop() }
        case let .homePets(homeId):
            PetsListView(homeId: homeId).pushedPage(homeId)
        case let .homeCalendar(homeId):
            HomeCalendarView(
                viewModel: HomeCalendarViewModel(
                    homeId: homeId,
                    onAddEvent: {
                        Task { @MainActor in
                            path.append(.addCalendarEvent(
                                homeId: homeId,
                                eventId: nil,
                                prefilledCategory: nil
                            ))
                        }
                    },
                    onOpenEvent: { eventId in
                        Task { @MainActor in
                            path.append(.calendarEventDetail(homeId: homeId, eventId: eventId))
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
                        path.append(.addCalendarEvent(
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
                            path.append(.emergencyItem(homeId: homeId, emergencyId: dto.id))
                        }
                    },
                    onAdd: {
                        Task { @MainActor in
                            path.append(.addEmergencyInfo(homeId: homeId))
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
                            path.append(.documentDetail(homeId: homeId, documentId: dto.id))
                        }
                    },
                    onUpload: {
                        Task { @MainActor in
                            path.append(.uploadDocument(homeId: homeId))
                        }
                    },
                    onSearch: {
                        Task { @MainActor in
                            path.append(.documentSearch(homeId: homeId))
                        }
                    },
                    onExport: {
                        Task { @MainActor in
                            path.append(.placeholder(label: "Export documents"))
                        }
                    },
                    onDocumentAction: { dto, _ in
                        Task { @MainActor in
                            path.append(.documentDetail(homeId: homeId, documentId: dto.id))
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
                            path.append(.documentDetail(homeId: homeId, documentId: dto.id))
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
                viewModel: PackagesListViewModel(
                    homeId: homeId,
                    currentUserId: currentUserId,
                    onOpenPackage: { packageId in
                        Task { @MainActor in
                            path.append(.packageDetail(homeId: homeId, packageId: packageId))
                        }
                    },
                    onLogPackage: {
                        Task { @MainActor in path.append(.logPackage(homeId: homeId)) }
                    }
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
                        // Replace the log-package destination with the
                        // new package's detail so Back returns to the
                        // Packages list, not the form.
                        path.removeAll { route in
                            if case .logPackage = route { return true }
                            return false
                        }
                        path.append(.packageDetail(homeId: homeId, packageId: packageId))
                    }
                }
            )
        case let .homePolls(homeId):
            PollsListView(
                viewModel: PollsListViewModel(
                    homeId: homeId,
                    onOpenPoll: { pollId in
                        Task { @MainActor in path.append(.pollDetail(homeId: homeId, pollId: pollId)) }
                    },
                    onStartPoll: {
                        Task { @MainActor in path.append(.startPoll(homeId: homeId)) }
                    }
                )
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
                            path.append(.editAccessCode(
                                homeId: targetHomeId,
                                secretId: nil,
                                categoryRaw: category?.rawValue
                            ))
                        case let .editCode(homeId: targetHomeId, secretId: secretId):
                            path.append(.editAccessCode(
                                homeId: targetHomeId,
                                secretId: secretId,
                                categoryRaw: nil
                            ))
                        case let .search(homeId: targetHomeId):
                            path.append(.searchAccessCodes(homeId: targetHomeId))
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
                            path.append(.editAccessCode(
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
        case let .pieceEditor(start):
            ProfilePieceEditor(start: start) { _ in
                if !path.isEmpty { path.removeLast() }
            }
            .pushedPage(start)
        case let .roleEditor(start):
            ProfileRoleEditor(start: start) {
                if !path.isEmpty { path.removeLast() }
            }
        case .shelfEditor:
            ProfileShelfEditor {
                if !path.isEmpty { path.removeLast() }
            }
        case let .doorsEditor(firstName):
            ProfileDoorsEditor(firstName: firstName) {
                if !path.isEmpty { path.removeLast() }
            }
        case .myHomes:
            MyHomesListView(
                viewModel: MyHomesListViewModel(
                    onOpenHome: { homeId in
                        Task { @MainActor in path.append(.homeDashboard(homeId: homeId)) }
                    },
                    onOpenTasks: { homeId in Task { @MainActor in path.append(.homeTasks(homeId: homeId)) } },
                    onAddHome: {
                        Task { @MainActor in path.append(.addHome) }
                    },
                    onFindHome: {
                        Task { @MainActor in path.append(.findHome) }
                    },
                    onUploadOwnershipEvidence: { homeId in
                        Task { @MainActor in path.append(.claimOwnership(homeId: homeId)) }
                    },
                    onVerifyResidency: { homeId in
                        Task { @MainActor in path.append(.residencyStatus(homeId: homeId)) }
                    },
                    onSendResidencyDocument: { homeId in Task { @MainActor in path.append(.verifyResidency(homeId: homeId)) } },
                    onOpenWaitingRoom: { homeId in
                        Task { @MainActor in path.append(.waitingRoom(homeId: homeId)) }
                    }
                )
            )
        case .myListings:
            MyListingsView(
                viewModel: MyListingsViewModel(
                    onOpenListing: { listingId in
                        Task { @MainActor in path.append(.listingDetail(listingId: listingId)) }
                    },
                    onCompose: {
                        Task { @MainActor in path.append(.composeListing) }
                    },
                    onOpenSelling: {
                        Task { @MainActor in path.append(.selling) }
                    }
                )
            )
            .pushedPage("myListings")
        case .selling:
            SellingView(onSell: { path.append(.composeListing) }, onBack: { pop() })
                .pushedPage("selling")
        case .myBusinesses:
            MyBusinessesView(
                viewModel: MyBusinessesViewModel(
                    onOpenBusiness: { businessId in
                        // One front page for a business: Business Mode, as from the side menu.
                        Task { @MainActor in rootTabs?.openBusinessMode(businessId) }
                    },
                    onRegister: {
                        Task { @MainActor in path.append(.createBusiness) }
                    },
                    onClaim: {
                        Task { @MainActor in path.append(.discoverBusinesses) }
                    }
                )
            )
        case .discoverBusinesses:
            if BusinessMapFlags.shared.isOn {
                businessMap()
            } else {
                DiscoverBusinessesView(
                    viewModel: DiscoverBusinessesViewModel { target in
                        Task { @MainActor in
                            switch target {
                            case let .business(businessId, _):
                                path.append(.businessProfile(businessId: businessId))
                            case .setHomeAddress:
                                path.append(.addHome)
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
            }
        case let .claimListing(candidateId):
            CreateBusinessWizardView(
                claimCandidateId: candidateId,
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { businessId in
                    // The wizard goes (the map stays under it), and the claimed business opens in Business Mode.
                    Task { @MainActor in
                        pop()
                        rootTabs?.openBusinessMode(businessId)
                    }
                },
                onOpenDocumentUpload: { businessId in
                    Task { @MainActor in
                        pop()
                        path.append(.businessOwner(businessId: businessId))
                        path.append(.businessLegal(businessId: businessId))
                    }
                }
            )
        case .businessWaitlist, .createBusiness:
            // Waitlist is retired — both routes open the create wizard.
            CreateBusinessWizardView(
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { businessId in
                    // The wizard goes, and the business opens in Business Mode, where its orders, catalog and money are.
                    path.removeAll { route in
                        switch route {
                        case .createBusiness, .businessWaitlist: true
                        default: false
                        }
                    }
                    rootTabs?.openBusinessMode(businessId)
                },
                onOpenDocumentUpload: { businessId in
                    // The draft's dashboard, then its document upload (Legal & verification) over it.
                    path.removeAll { route in
                        switch route {
                        case .createBusiness, .businessWaitlist: true
                        default: false
                        }
                    }
                    path.append(.businessOwner(businessId: businessId))
                    path.append(.businessLegal(businessId: businessId))
                }
            )
        case let .homeDashboard(homeId):
            HomeDashboardView(
                homeId: homeId,
                onBack: { Task { @MainActor in pop() } },
                onClaimOwnership: {
                    Task { @MainActor in path.append(.claimOwnership(homeId: homeId)) }
                },
                onOpenClaimsList: {
                    Task { @MainActor in path.append(.myClaims) }
                },
                onOpenBills: {
                    Task { @MainActor in path.append(.homeBills(homeId: homeId)) }
                },
                onOpenPolls: {
                    Task { @MainActor in path.append(.homePolls(homeId: homeId)) }
                },
                onOpenPlaceholder: { label in
                    Task { @MainActor in path.append(.placeholder(label: label)) }
                },
                onOpenPets: { petHomeId in
                    Task { @MainActor in path.append(.homePets(homeId: petHomeId)) }
                },
                onOpenDocs: { docsHomeId in
                    Task { @MainActor in path.append(.homeDocs(homeId: docsHomeId)) }
                },
                onOpenEmergency: { emergencyHomeId in
                    Task { @MainActor in path.append(.homeEmergency(homeId: emergencyHomeId)) }
                },
                onOpenPackages: { packagesHomeId in
                    Task { @MainActor in path.append(.homePackages(homeId: packagesHomeId)) }
                },
                onOpenAccessCodes: { accessHomeId, homeName in
                    Task { @MainActor in path.append(.accessCodes(homeId: accessHomeId, homeName: homeName)) }
                },
                onOpenGuestPasses: { id in
                    Task { @MainActor in path.append(.guestPasses(homeId: id)) }
                },
                onOpenTasks: { tasksHomeId in
                    Task { @MainActor in path.append(.homeTasks(homeId: tasksHomeId)) }
                },
                onOpenMaintenance: { maintenanceHomeId in
                    Task { @MainActor in path.append(.homeMaintenance(homeId: maintenanceHomeId)) }
                },
                onOpenIssues: { issuesHomeId in
                    Task { @MainActor in path.append(.homeIssues(homeId: issuesHomeId)) }
                },
                onOpenMembers: { membersHomeId in
                    Task { @MainActor in path.append(.homeMembers(homeId: membersHomeId)) }
                },
                onOpenPropertyDetails: { detailsHomeId in
                    Task { @MainActor in path.append(.propertyDetails(homeId: detailsHomeId)) }
                },
                onHireHelp: { categoryKey, checklist in
                    // H1 — "Hire" on a seasonal-checklist item opens the
                    // gig composer on the item's category and links the
                    // posted task back to the item.
                    Task { @MainActor in path.append(.composeChecklistHire(category: categoryKey, checklist: checklist)) }
                },
                onAddTask: { id in
                    Task { @MainActor in path.append(.addHouseholdTask(homeId: id)) }
                },
                onTrackBill: { id in
                    Task { @MainActor in path.append(.addBill(homeId: id)) }
                },
                onTrackPackage: { id in
                    Task { @MainActor in path.append(.logPackage(homeId: id)) }
                },
                onSendMail: { _ in
                    Task { @MainActor in path.append(.ceremonialMail) }
                },
                onOpenOwnership: { id in path.append(.homeOwners(homeId: id)) },
                onOpenRecord: { id in path.append(.homeRecord(homeId: id)) },
                onOpenResidencyStatus: { id in path.append(.residencyStatus(homeId: id)) }
            )
            .pushedPage(homeId)
        case let .homeRecord(homeId):
            HomeRecordView(
                source: .home(homeId: homeId),
                onBack: { pop() },
                onOpenAppLink: { link in openHomeRecordLink(link) }
            )
        case let .homeTasks(homeId):
            HouseholdTasksListView(
                viewModel: HouseholdTasksListViewModel(
                    homeId: homeId,
                    onOpenTask: { taskId in path.append(.householdTaskDetail(homeId: homeId, taskId: taskId)) },
                    onAddTask: { path.append(.addHouseholdTask(homeId: homeId)) }
                ),
                // Still on top with a task open beside it.
                isActive: (besidePlace == nil ? stack.last : path.last) == route
            )
        case let .householdTaskDetail(homeId, taskId):
            HouseholdTaskDetailView(homeId: homeId, taskId: taskId) {
                path.append(.editHouseholdTask(homeId: homeId, taskId: taskId))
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
        case let .editHouseholdTask(homeId, taskId):
            AddHouseholdTaskFormView(
                homeId: homeId,
                taskId: taskId
            ) {
                if !path.isEmpty { path.removeLast() }
            }
        case let .homeMaintenance(homeId):
            MaintenanceListView(
                viewModel: MaintenanceListViewModel(
                    homeId: homeId,
                    onOpenTask: { taskId in
                        Task { @MainActor in
                            path.append(.maintenanceDetail(homeId: homeId, taskId: taskId))
                        }
                    },
                    onAddTask: {
                        Task { @MainActor in path.append(.logMaintenance(homeId: homeId)) }
                    },
                    onOpenIssues: {
                        Task { @MainActor in path.append(.homeIssues(homeId: homeId)) }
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
                        if !path.isEmpty { path.removeLast() }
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
                        path.append(.editMaintenance(homeId: homeId, taskId: taskId))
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
        case let .homeOwners(homeId):
            let currentUserId: String? = {
                if case let .signedIn(user) = auth.state { return user.id }
                return nil
            }()
            OwnersListView(
                homeId: homeId,
                currentUserId: currentUserId,
                onOpenClaimReview: {
                    Task { @MainActor in path.append(.homeClaimReview(homeId: homeId)) }
                },
                onOpenTransfer: {
                    Task { @MainActor in path.append(.transferOwnership(homeId: homeId)) }
                }
            )
            .pushedPage([homeId, currentUserId])
        case let .transferOwnership(homeId):
            let signedInUser: UserDTO? = {
                if case let .signedIn(user) = auth.state { return user }
                return nil
            }()
            TransferOwnershipView(
                viewModel: TransferOwnershipViewModel(
                    homeId: homeId,
                    currentUserId: signedInUser?.id,
                    currentUserName: signedInUser?.displayName ?? MadeUpUsername.chosen(signedInUser?.username)
                )
            ) {
                // Handed over: past the owners' list too, which only owners may open.
                pop()
                if path.last == .homeOwners(homeId: homeId) { pop() }
            }
        case let .homeClaimReview(homeId):
            HomeClaimReviewView(
                homeId: homeId
            ) { Task { @MainActor in pop() } }
        case let .homeMembers(homeId):
            // Guests tab "Add a guest": the guest-pass manager, which lists the new pass on return.
            MembersListView(homeId: homeId) { userId in
                Task { @MainActor in path.append(.publicProfile(userId: userId)) }
            } onAddGuest: {
                Task { @MainActor in path.append(.guestPasses(homeId: homeId)) }
            } onLeaveHome: {
                Task { @MainActor in path.append(.leaveHome(homeId: homeId)) }
            }
        case let .guestPasses(homeId):
            GuestPassesListView(homeId: homeId) {
                Task { @MainActor in path.append(.addGuest(homeId: homeId)) }
            }
        case let .addGuest(homeId):
            AddGuestFormView(
                viewModel: AddGuestFormViewModel(homeId: homeId)
            )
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
                        path.append(.chatConversation(InboxConversationDestination(
                            mode: .person(otherUserId: profile.id),
                            displayName: profile.displayName,
                            initials: Self.initials(from: profile.displayName),
                            identityKind: nil,
                            verified: profile.hasVerifiedResidency
                        )))
                    }
                },
                onOpenGig: { gigId in
                    Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                },
                onOpenProfile: { reviewerId in
                    Task { @MainActor in path.append(.publicProfile(userId: reviewerId)) }
                },
                onOpenPost: { postId in
                    Task { @MainActor in path.append(.pulsePost(postId: postId)) }
                }
            )
        case let .businessMapAt(opening):
            businessMap(opening: opening)
        case let .businessProfile(businessId): businessPage(businessId)
        case let .businessItem(businessId, itemId): businessPage(businessId, at: itemId)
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
                        case .businessProfile?, .businessItem?: break
                        default:
                            path.append(.businessProfile(businessId: businessId))
                        }
                    }
                },
                onClosed: { Task { @MainActor in showMyBusinesses(afterClosing: businessId) } }
            )
        case let .businessPages(businessId):
            BusinessPagesView(
                businessId: businessId,
                onBack: { Task { @MainActor in pop() } },
                onOpenPage: { row in
                    Task { @MainActor in
                        path.append(.businessPageBlocks(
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
        case let .privacyHandshake(personaHandle):
            PrivacyHandshakeWizardView(
                viewModel: PrivacyHandshakeViewModel(
                    personaHandle: personaHandle
                ) { Task { @MainActor in pop() } }
            )

        // MARK: - B1.6 batch-2 routing seam
        // Placeholder destinations. Each screen prompt (B2–B5) swaps the one
        // line below for its real view without editing the route declarations.
        case .stamps:
            StampsView(viewModel: StampsViewModel { Task { @MainActor in pop() } })
        case let .mailTask(taskId):
            // A17.12 — Mail-derived task detail. Source-mail + next-up
            // taps push the originating mail item onto this same stack.
            MailTaskView(
                viewModel: MailTaskViewModel(
                    taskId: taskId,
                    onOpenMail: { mailId in
                        Task { @MainActor in path.append(.mailItemDetail(mailId: mailId)) }
                    },
                    onBack: { Task { @MainActor in pop() } }
                )
            )
        case let .mailTaskList(mailId, mailSubject, mailSender):
            // A17.12 (list) — every mail-linked task, plus the
            // create-from-mail form when the route carries a mail id.
            MailTaskListView(
                viewModel: MailTaskListViewModel(
                    mailId: mailId,
                    mailSubject: mailSubject,
                    mailSender: mailSender,
                    onOpenTask: { taskId in
                        Task { @MainActor in path.append(.mailTask(taskId: taskId)) }
                    },
                    onBack: { Task { @MainActor in pop() } },
                    onPostAsNeighborTask: { sourceMailId in
                        // A17.8 — RN's "Post as Neighbor Task Instead"
                        // (`mailbox/tasks.tsx:236`) always escalates in
                        // post-delivery mode.
                        Task { @MainActor in
                            path.append(.packageGig(mailId: sourceMailId, isPreDelivery: false))
                        }
                    }
                )
            )
        case let .mailTranslation(mailId):
            MailTranslationView(
                mailId: mailId,
                onBack: { if !path.isEmpty { path.removeLast() } },
                onReply: { _ in Task { @MainActor in path.append(.placeholder(label: "Reply in English")) } }
            )
        case let .unboxing(mailId):
            // A17.14 — the capture flow loads the real `MailPackage` row for
            // `mailId` and every action writes to `/api/mailbox/v2/p2`.
            // Without a mail id there is nothing to persist, and the screen
            // says so rather than projecting a fixture.
            let openDrawer: @MainActor () -> Void = {
                Task { @MainActor in path.append(.placeholder(label: "Home drawer")) }
            }
            UnboxingView(
                viewModel: UnboxingViewModel(mailId: mailId, onOpenDrawer: openDrawer)
            ) { Task { @MainActor in pop() } }
        case let .packageGig(mailId, isPreDelivery):
            // A17.8 → "Ask a Neighbor" — posts the package-help gig via
            // `POST /api/mailbox/v2/p2/package/:mailId/gig` and deep-links
            // into the created gig, matching RN `mailbox/gig.tsx`.
            PackageGigView(
                viewModel: PackageGigViewModel(
                    mailId: mailId,
                    isPreDelivery: isPreDelivery,
                    onBack: { Task { @MainActor in pop() } },
                    onOpenGig: { gigId in
                        Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
                    }
                )
            )
        case .earn:
            EarnView(
                onBack: { Task { @MainActor in pop() } },
                onHelp: { path.append(.helpCenter) },
                onCashOut: { path.append(.paymentsSettings) },
                onBrowseTasks: { path.append(.gigsFeed) },
                onReferNeighbor: { path.append(.placeholder(label: "Refer someone")) },
                onOfferService: { path.append(.professionalProfile) },
                onManagePayout: { path.append(.paymentsSettings) },
                onAddBank: { path.append(.paymentsSettings) },
                onOpenTaxDocs: { path.append(.placeholder(label: "Tax documents")) }
            )
        case let .businessOwner(businessId):
            BusinessOwnerView(
                businessId: businessId,
                onBack: { Task { @MainActor in pop() } },
                onEditPage: { Task { @MainActor in path.append(.editBusinessPage(businessId: businessId)) } },
                // Business settings are the page's profile fields, which the
                // page editor edits (web `/app/business/[id]/settings/profile`).
                onOpenSettings: { Task { @MainActor in path.append(.editBusinessPage(businessId: businessId)) } },
                onOpenTeam: { Task { @MainActor in path.append(.businessTeam(businessId: businessId)) } },
                onOpenPages: { Task { @MainActor in path.append(.businessPages(businessId: businessId)) } },
                onOpenPayments: {
                    Task { @MainActor in path.append(.businessPaymentsOwner(businessId: businessId)) }
                },
                onOpenInvoices: {
                    Task { @MainActor in path.append(.businessInvoicesOwner(businessId: businessId)) }
                },
                onOpenLegal: {
                    Task { @MainActor in path.append(.businessLegal(businessId: businessId)) }
                },
                onOpenMoney: {
                    Task { @MainActor in path.append(.businessMoney(businessId: businessId)) }
                },
                onOpenCustomers: {
                    Task { @MainActor in path.append(.businessCustomers(businessId: businessId, filter: "all")) }
                },
                onOpenClaim: { Task { @MainActor in path.append(.claimBusiness(businessId: businessId)) } },
                onOpenFile: { Task { @MainActor in path.append(.businessFile(businessId: businessId)) } },
                onOpenChatRoom: { roomId, name, _ in
                    Task { @MainActor in
                        path.append(.chatConversation(InboxConversationDestination(
                            mode: .room(id: roomId),
                            displayName: name,
                            initials: Self.initials(from: name),
                            identityKind: nil,
                            verified: false,
                            asBusinessUserId: businessId
                        )))
                    }
                },
                onOpenPost: { postId in
                    Task { @MainActor in path.append(.pulsePost(postId: postId)) }
                }
            )
        case let .businessTeam(businessId):
            BusinessTeamView(businessId: businessId) { path.append(.publicProfile(userId: $0)) }
        case let .businessPaymentsOwner(businessId):
            BusinessPaymentsView(businessId: businessId)
        case let .businessInvoicesOwner(businessId):
            BusinessInvoicesView(businessId: businessId) {
                path.append(.businessPaymentsOwner(businessId: businessId))
            }
        case let .businessMoney(businessId):
            BusinessMoneyView(
                businessId: businessId,
                onOpenInvoices: { path.append(.businessInvoicesOwner(businessId: businessId)) },
                onOpenStatement: { path.append(.businessStatement(businessId: businessId)) },
                onOpenCustomers: { path.append(.businessCustomers(businessId: businessId, filter: "all")) },
                onOpenPayouts: { path.append(.businessPaymentsOwner(businessId: businessId)) }
            )
        case let .businessStatement(businessId):
            BusinessStatementView(businessId: businessId)
        case let .businessCustomers(businessId, filter):
            BusinessCustomersView(
                businessId: businessId,
                filter: BusinessCustomerFilter(rawValue: filter) ?? .all,
                onOpenPayouts: { path.append(.businessPaymentsOwner(businessId: businessId)) },
                // Wave F: Message, Send quote and a quote's chat, as the business.
                onOpenChat: { destination in path.append(.chatConversation(destination)) }
            )
        case let .businessLegal(businessId):
            BusinessLegalView(businessId: businessId)
        case let .claimBusiness(businessId):
            CreateBusinessWizardView(
                claimBusinessId: businessId,
                onClose: { Task { @MainActor in pop() } },
                onOpenBusiness: { _ in Task { @MainActor in pop() } },
                onOpenDocumentUpload: { businessId in
                    Task { @MainActor in
                        pop()
                        path.append(.businessLegal(businessId: businessId))
                    }
                }
            )
        case let .businessFile(businessId):
            BusinessFileView(businessId: businessId) { path.append(.editBusinessPage(businessId: businessId)) }
        case .viewAs:
            ViewAsView(
                onBack: { Task { @MainActor in pop() } },
                onManagePrivacy: { Task { @MainActor in path.append(.privacySettings) } },
                onEdit: { showsEditProfile = true }
            )
        case let .waitingRoom(homeId):
            WaitingRoomView(
                viewModel: WaitingRoomViewModel(homeId: homeId, state: .active),
                onBack: { pop() },
                onNav: { nav in handleWaitingRoomNav(nav, homeId: homeId) }
            )
        case let .cancelClaim(homeId):
            CancelClaimView(
                viewModel: CancelClaimViewModel(homeId: homeId),
                onBack: { pop() },
                onCancelled: { pop() }
            )
        case let .verifyLandlord(homeId):
            VerifyLandlordWizardView(
                homeId: homeId,
                onClose: { if !path.isEmpty { path.removeLast() } },
                onOpenDocumentVerification: { resolvedHomeId in
                    if !path.isEmpty { path.removeLast() }
                    path.append(.verifyResidency(homeId: resolvedHomeId))
                },
                onOpenPostcardVerification: { resolvedHomeId in
                    // Replace the wizard with the postcard tracker so
                    // Back returns to the waiting room, not the wizard.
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
        case let .leaveHome(homeId):
            LeaveHomeView(
                viewModel: LeaveHomeViewModel(homeId: homeId),
                onBack: { pop() },
                onLeft: {
                    // Leave old Home screens after acknowledging the original.
                    // Its receipt does not establish current Home access.
                    path.removeAll { route in
                        switch route {
                        case let .leaveHome(id) where id == homeId: true
                        case let .homeMembers(id) where id == homeId: true
                        case let .waitingRoom(id) where id == homeId: true
                        case let .homeDashboard(id) where id == homeId: true
                        default: false
                        }
                    }
                },
                onTransfer: { path.append(.homeOwners(homeId: homeId)) }
            )
        case .ceremonialMail:
            CeremonialMailWizardView(
                onDismiss: { Task { @MainActor in pop() } },
                onOpenMail: { _ in if !path.isEmpty { path.removeLast() } }
            )
        case let .ceremonialMailOpen(mailId):
            CeremonialMailOpenView(
                viewModel: CeremonialMailOpenViewModel(mailId: mailId),
                onBack: { Task { @MainActor in pop() } },
                onWriteBack: { _ in path.append(.ceremonialMail) }
            )
        case .mailRoutingQueue:
            MailRoutingQueueView { Task { @MainActor in pop() } }
        case .mailParty:
            MailPartyView(
                onOpenMail: { mailId in
                    Task { @MainActor in path.append(.mailItemDetail(mailId: mailId)) }
                },
                onClose: { Task { @MainActor in pop() } }
            )
        case let .scheduling(route):
            SchedulingRouter.destination(for: route, owner: .personal) { next in
                if case .inviteeConfirmed = next {
                    // Booked: Done goes back to where it started, never to the form that was just sent.
                    path.removeTail { if case let .scheduling(step) = $0 { step.isBookingStep } else { false } }
                }
                path.append(.scheduling(next))
            }
        #if DEBUG
        case .statusWaiting:
            StatusWaitingView(
                content: .claimSubmitted(homeName: "412 Elm St"),
                onPrimary: { _ in if !path.isEmpty { path.removeLast() } },
                onSecondary: { _ in if !path.isEmpty { path.removeLast() } }
            )
        #endif
        }
    }
}

#Preview {
    YouTabRoot()
        .environment(AuthManager.previewSignedIn)
}

/// The selected Home survives address editing and original-request recovery.
extension YouRoute {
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

/// Personal mail asks who's holding the phone first, as in the Mail tab.
extension YouRoute {
    var isMailScreen: Bool {
        switch self {
        case .mailboxRoot, .mailboxMap, .mailDay, .mailItemDetail, .mailboxSearch, .vacationHold, .mailTask, .mailTaskList,
             .mailTranslation, .unboxing, .packageGig, .communityMail, .ceremonialMail, .ceremonialMailOpen, .mailRoutingQueue,
             .mailSentCard, .mailParty, .stamps, .homeRecords, .earn:
            true
        default:
            false
        }
    }
}

/// First-launch scope (`LaunchFeatures`): the screens of features hidden for
/// the first launch. A screen serving two cut features needs both switched on.
extension YouRoute {
    /// Whether a list may show it beside itself: not a screen that leaves with `dismiss()`, which would take the list.
    fileprivate var opensBesideList: Bool {
        if case .scheduling = self { return false }
        return isAvailableAtLaunch
    }

    var isAvailableAtLaunch: Bool {
        switch self {
        // Launch cut #1 (Beacon): audience, Beacon feeds, broadcasts, memberships.
        case .audienceProfile, .creatorAudienceMembers, .beaconsFeed, .following, .beaconSearch,
             .broadcastDetail, .composeBroadcast, .membershipDetail:
            LaunchFeatures.beacon
        // Launch cuts #1 + #2 (Personas): Beacon profiles, persona DMs, the
        // persona editor and the persona privacy handshake.
        case .beaconProfile, .creatorInbox, .creatorInboxConversation, .fanInbox, .editPersona,
             .privacyHandshake:
            LaunchFeatures.beacon && LaunchFeatures.personas
        // Launch cut #2 (Personas): Identity Center and "View as".
        case .identityCenter, .viewAs:
            LaunchFeatures.personas
        // Launch cuts #2 + #4: the professional (service-provider) profile.
        case .professionalProfile:
            LaunchFeatures.personas && LaunchFeatures.openGigs
        // Launch cut #3 (Marketplace).
        case .myListings, .selling, .listingOffers, .marketplace, .searchItems, .findItem, .listingDetail, .composeListing, .editListing:
            LaunchFeatures.marketplace
        // Launch cut #4 (Open gigs): browse, post, bids and gig offers. A
        // task's own detail (`.gigDetail`) and My tasks stay.
        case .offers, .myBids, .gigsFeed, .gigSearch, .tasksMap, .composeTask, .composeChecklistHire,
             .editGig:
            LaunchFeatures.openGigs
        // Launch cuts #4 + #10: a package's task, opened from its mail.
        case .packageGig:
            LaunchFeatures.openGigs && LaunchFeatures.mailbox
        // Launch cut #5 (Public scheduling); invoices, packages and payouts stay.
        case let .scheduling(route):
            route.isAvailableAtLaunch
        // Launch cut #6 (Business directory).
        case .discoverBusinesses:
            LaunchFeatures.businessDirectory
        // Launch cut #7 (Household extras): bills, pets, calendar, packages, polls.
        case .homeBills, .billDetail, .addBill, .homePets, .homeCalendar, .addCalendarEvent,
             .calendarEventDetail, .homePackages, .packageDetail, .logPackage, .homePolls,
             .pollDetail, .startPoll:
            LaunchFeatures.householdExtras
        // Launch cuts #7 + #10: package unboxing starts from a mail item.
        case .unboxing:
            LaunchFeatures.householdExtras && LaunchFeatures.mailbox
        // Launch cuts #8 + #10 (Mail extras, inside the mailbox): letters, Mail
        // Party, community mail, translations, and Earn (offers and ad earnings).
        case .ceremonialMail, .ceremonialMailOpen, .mailParty, .communityMail, .mailTranslation, .earn:
            LaunchFeatures.mailExtras && LaunchFeatures.mailbox
        // Launch cut #10 (Mailbox): received mail, the vault and records, My
        // mail day, vacation hold, stamps, mail tasks and search.
        case .mailboxRoot, .mailboxMap, .mailboxSearch, .mailItemDetail, .vacationHold, .mailRoutingQueue,
             .mailDay, .stamps, .mailTask, .mailTaskList, .homeRecords, .mailSentCard:
            LaunchFeatures.mailbox
        // Launch cuts #12 + #10: sending a Christmas card.
        case .christmasCards:
            LaunchFeatures.holidayCards && LaunchFeatures.mailbox
        default:
            true
        }
    }
}
