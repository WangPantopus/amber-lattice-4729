//
//  DeepLinkRouter.swift
//  Pantopus
//
//  Tiny deep-link router. Receives a URL and publishes the resolved
//  destination so SwiftUI views (or coordinators) can react.
//

// The routing table is one flat switch on purpose — it has to stay
// diff-able against the Android `when` in `core/routing/DeepLinkRouter.kt`,
// which carries the same `@Suppress("CyclomaticComplexMethod", "LongMethod")`
// for the same reason. Most of the length here is the per-destination docs.
// swiftlint:disable cyclomatic_complexity type_body_length
// swiftlint:disable file_length function_body_length

import Foundation
import Logging

@Observable
@MainActor
final class DeepLinkRouter {
    /// A business owner view's section a link can name (`?tab=` on `/app/businesses/:id/dashboard`).
    enum BusinessOwnerSection: String, Equatable {
        case payments, invoices, legal, money, quotes
        /// "Your business file" (F1): the F2 expiry notice opens it.
        case file
        /// A mail campaign's notice opens Mail & Offers, a new review's the reviews.
        case mail, reviews
        /// The web dashboard's other tabs (2026-12-20, NAV-6): each opens its Business Mode tab and sub-tab, or its
        /// screen over the owner view outside Business Mode.
        case bookings, inbox, catalog, locations, registers, customers, loyalty, insights, team, activity, profile, pages, settings
        /// Its Crew Days: a street that asked for one.
        case crewDays = "crew-days"
    }

    /// Full routing table from `docs/07-frontend-mobile-app.md §9`.
    /// `home` (singular) keeps the legacy "go to Hub" semantics;
    /// `homeDetail` / `homeDashboard` / `homeMemberRequests` are
    /// the typed variants for `/homes/:id/*`.
    enum Destination: Equatable {
        case feed
        case home
        /// `/nearby`: Verified homes nearby in the Place stack while the Pulse
        /// redesign is off (launch cut #11), or the Pulse tab when on.
        /// `/pulse` (and `/app/pulse`) always resolves to `.feed` so it opens
        /// the Pulse feed tab regardless of `LaunchFeatures.pulseRedesign`.
        case pulse
        /// `/plans`: the Plans tab, while the `plans` switch is on.
        case plans
        /// `/moments`: the Moments tab, while the `moments` switch is on.
        case moments
        /// `/moments/:id` — one Moment (the "added a Moment" push). Opens the
        /// Moments tab and plays it; dropped while the `moments` flag is off.
        case moment(id: String)
        case notifications
        case supportTrain(id: String)
        /// `pantopus://support-trains/:id/manage` — A13.13 organizer
        /// surface. Reached from the A10.9 detail dock overflow when
        /// the viewer is the organizer, and from back-of-house
        /// shortcut links. Distinct from `supportTrain(id:)`, which
        /// lands on the participant detail (A10.9).
        case supportTrainManage(id: String)
        case post(id: String)
        case gig(id: String)
        case listing(id: String)
        case homeDetail(id: String)
        case homeDashboard(id: String)
        case homeTask(homeId: String, taskId: String, openDueDateEdit: Bool = false)
        /// `pantopus://homes/:id/tasks`: the household's tasks.
        case homeTasks(homeId: String)
        case homeMemberRequests(id: String)
        /// `pantopus://homes/:id/members` — the Members list on its default tab
        /// (`challenge_window_opened`, `member_moved_out`, and
        /// `dashboard?tab=members` from `home_invite_accepted`).
        case homeMembers(id: String)
        /// `pantopus://homes/:id/owners` — the Owners list (`claim_window_expiring`).
        case homeOwners(id: String)
        /// `pantopus://homes/:id/owners/review-claim` — the owner's claim review
        /// on Ownership for `tab=ownership`, otherwise Residency.
        case homeClaimReview(id: String, residency: Bool = true)
        /// `pantopus://homes/:id/owners/transfer` — A13.4 Transfer Ownership
        /// form. Lands on the populated state; the form owns the Face ID
        /// bottom sheet.
        case homeOwnersTransfer(id: String)
        /// `pantopus://homes/:id/verify-landlord` — opens A12.5 / A12.6.
        case verifyLandlord(id: String)
        /// `pantopus://homes/:id/record` — the Home's record page ("Your
        /// home's record"), the link a notification about the record carries.
        case homeRecord(id: String)
        /// `pantopus://homes/:id/claim-owner` — starts the owner claim for that
        /// Home (the record page's "Verify you own this home").
        case homeClaimOwnership(id: String)
        /// `pantopus://homes/:id/verify-residency` — verify your address at that
        /// Home (the record page's "Verify your address").
        case homeVerifyResidency(id: String)
        /// `pantopus://homes/:id/verify-postcard` — opens the A12.7
        /// sibling status screen directly.
        /// `code` is the card's code from a scanned link's `#c=` fragment (FASTVERIFY), filled into the code field.
        case postcardVerification(id: String, code: String? = nil)
        case conversation(id: String)
        /// `tab` from `?tab=work` (the ask notification opens the asked person's Work).
        case user(id: String, tab: String? = nil)
        /// `pantopus://persona/:handle` or `/@handle` — public Beacon profile.
        case beaconProfile(handle: String)
        /// `pantopus://join/:code` — signup invite code (RN `/join/[code]` alias).
        case joinInvite(code: String)
        /// `pantopus://connections?tab=` — a connection request links
        /// `tab=requests`, which opens the Pending tab.
        case connections(tab: String?)
        /// `pantopus://beacons` — A03.2 Beacon Updates feed (`surface=personas`).
        case beacons
        case discoverHub
        /// `pantopus://businesses/new` — open the A12.10 Create Business
        /// wizard inside the active tab's nav stack.
        case createBusiness
        case invite(token: String, leaseInvitation: Bool = false)
        /// P4.2 — A13.10 Edit Business Page (owner-only).
        /// `pantopus://businesses/:id/page-editor`.
        case editBusinessPage(businessId: String)
        /// Public business profile reached from a share / push.
        /// `pantopus://businesses/:id`.
        case businessProfile(businessId: String)
        /// `/app/discover?view=map&place=<id>&at=<lat>,<lng>` — a listing's card on the business map
        /// (business-discovery-map CONTRACT §6), by the web's own address for it (`lib/doorway.ts`). Where it is may be missing.
        case businessListing(id: String, lat: Double?, lng: Double?)
        /// C4 — `pantopus://b/:username/:slug` (and
        /// `pantopus://business/:username?pageSlug=…`): the public profile
        /// with one named custom page opened. RN redirects the short link to
        /// `/business/:username?pageSlug=slug`; dropping the slug here would
        /// silently land the user on the plain profile.
        case businessPage(businessId: String, pageSlug: String)
        /// `pantopus://auth/reset-password?token=…` — surfaces the hashed
        /// recovery token from the password-reset email. Carries the raw
        /// token; the caller invokes `AuthManager.resetPassword` on submit.
        case resetPassword(token: String)
        /// `pantopus://auth/verify-email?token=…` — surfaces the hashed
        /// Supabase OTP from the verification email. `email` is optional
        /// (the link from the resend / signup flow carries `&email=` so
        /// the screen can render the recipient).
        case verifyEmail(token: String, email: String?)
        /// A14.8 — `pantopus://mailbox/vacation` opens the Vacation
        /// hold screen (scheduling or active variant depending on
        /// server state once the persistence layer lands; today the
        /// view-model seeds the scheduling form).
        case vacationHold
        /// `pantopus://place` — the address dashboard, and the destination
        /// every Place-derived push should carry.
        ///
        /// Both clients auto-land the Home tab on Place, but until now there
        /// was no way to *return* to it: once the user swiped back, Place was
        /// unreachable until relaunch, and every briefing/alert push routed
        /// to `/hub` — the secondary surface.
        ///
        /// `homeId` is optional. Server-sent links always carry it (the
        /// briefing already resolves the home to pick a location), so the
        /// common path opens the dashboard directly. A bare link falls back
        /// to the Home tab, whose landing resolver picks the primary home.
        ///
        /// `slug` opens a group-detail page — one of `today`, `your-home`,
        /// `risk`, `block`, `money`, `civic`, `identity`. An unknown slug
        /// degrades to the dashboard rather than a dead end.
        case place(homeId: String?, slug: String?)
        /// `pantopus://mailbox/mailday` — the A13.16 My Mail Day editor.
        /// Routed via the mailbox stack so Back returns to the mailbox
        /// root.
        case mailDay
        /// `pantopus://wallet` — A10.10 earnings wallet (distinct from
        /// Settings → Payments; this is the earnings-side surface).
        case wallet
        /// `pantopus://settings/payments` — A14.6 Settings → Payments.
        /// Distinct from `pantopus://wallet` (earnings-in surface).
        /// Consumed by the active tab's deep-link router which pushes
        /// `.menu` then forwards into the Payments stack route.
        case paymentsSettings
        /// `/app/profile/settings`, the website's address of Settings, from a notification.
        case accountSettings
        /// `pantopus://settings/security` — Settings → Devices & sessions,
        /// where security notices ("New sign-in on …") send people. Also
        /// reached from `https://pantopus.com/app/settings/security`, the
        /// link those notices carry.
        case securityDevices
        /// `pantopus://settings/notifications` — Settings → Notifications
        /// (quiet hours, briefings, alerts), from a Pantopus AI link button.
        case notificationSettings
        /// `pantopus://settings/memory` — Settings → What Pantopus remembers
        /// (AI assistant phase 3 contract §5.7): a `memory_save` card's done
        /// link, the assistant's link button and the yearly review notice.
        case assistantMemory
        /// `pantopus://settings/memory/learning` (What I can learn from) and `pantopus://settings/memory/:id`, one preference.
        case memoryPage(MemoryPage)
        /// `pantopus://settings/rules` — Settings → What Pantopus does for you
        /// (phase 3 contract §18.5): a rule card's done link and the rule notices.
        case assistantRules
        /// `pantopus://tax-appeal[?home=<id>]` — Tax appeal, also where the payment page for its packet comes back to.
        case taxAppeal(homeId: String?)
        /// `pantopus://assistant` — the Pantopus AI thread (AI assistant
        /// phase 2 contract §8.2). `?nudge=<notificationId>` opens it at the
        /// brief or nudge that notification carried; `&conversation=<id>`,
        /// added from the notification's metadata, names its conversation.
        /// `starter`, `compose` and `surface` (phase 3 contract §8.4) take
        /// fixed keys only, which the app maps to its own words.
        case assistant(nudgeId: String?, conversationId: String?, launch: AIAssistantLaunch? = nil)

        // MARK: - B1.6 batch-2 routing seam

        /// `pantopus://mailbox/stamps` — A17.11 Stamps / postage wallet.
        case stamps
        /// `pantopus://mailbox/tasks/:id` — A17.12 mail-derived task detail.
        case mailTask(taskId: String)
        /// `pantopus://mailbox/translation?id=` — A17.13 auto-translated mail.
        case mailTranslation(mailId: String)
        /// `pantopus://mailbox/unboxing` — A17.14 scan-first capture flow. The
        /// optional `?id=` seeds the originating mail item when present.
        case unboxing(mailId: String?)
        /// `pantopus://mailbox/gig?id=&mode=pre|post` — A17.8 → "Ask a
        /// Neighbor" package-help gig. `id` is the source mail item; `mode`
        /// defaults to post-delivery, matching RN's `gig.tsx` param default.
        case packageGig(mailId: String, isPreDelivery: Bool)
        /// `pantopus://mailbox/earn` — A10.11 Earn dashboard (Wallet sibling).
        case earn
        /// `/app/mailbox/:mailId` — the letter a mail notification points at
        /// (mail_delivered / mail_claimed / mail_escrow_*), opened in the
        /// existing mail item detail.
        case mailItem(mailId: String)
        /// `/app/mailbox/:drawer/offers/:deliveryId`: one local offer, over the Mailbox (a coupon in Saved opens it).
        case mailOffer(deliveryId: String)
        /// `/app/mailbox/sent/:id` — a card the person sent, on its page in
        /// Sent (the holiday_card_claimed / holiday_card_expired notices, and
        /// holiday_card_email_failed for one card whose email didn't go out).
        case mailSentCard(id: String)
        /// `/app/mailbox/cards?design=` — sending a Christmas card, with the
        /// picture a public card page chose (on with Christmas cards).
        case mailCards(design: String?)
        /// `/cards` — "Send a card", every occasion on one sheet; `/cards/:kind` — that card (`birthday`), from the
        /// assistant's buttons. On with Christmas cards. The website's own `/cards` links stay in the browser.
        case cards(slug: String?)
        /// `/mailbox` — the Mail tab (the Mail Day summary notification);
        /// also `/app/mailbox/sent` (holiday_card_email_failed for several
        /// cards), since Sent is a drawer of the Mailbox.
        case mailbox
        /// `/app/place/neighbor-message/:id` — a received neighbor message, in
        /// the existing Place message screen.
        case neighborMessage(messageId: String)
        /// `pantopus://businesses/:id` — A10.7 Business owner view. The public
        /// profile (A10.6) lives at the singular `pantopus://business/:username`.
        case businessOwner(businessId: String)
        /// `/app/businesses/:id/chat/:roomId` — a conversation in the business's
        /// inbox (the `business_message` notice its owner and staff get). Opens
        /// the owner view, then the thread acting as the business; never the
        /// person's own Messages.
        case businessConversation(businessId: String, roomId: String)
        /// `/app/businesses/:id/dashboard?tab=payments|invoices|legal|mail|reviews` — a business's payment, invoice,
        /// verification, mail campaign or review notice. Opens the owner view, then that section, as the web opens
        /// that tab. `opens`, from the owner's letter: a new mailer of that kind over Mail & Offers (`view=new`), or one
        /// catalog item's editor (`item=`).
        case businessOwnerSection(businessId: String, section: BusinessOwnerSection, opens: String? = nil)
        /// `pantopus://identity/preview` — A18.5 "View as" identity preview.
        case viewAs
        /// `/order/:id` (`pantopus://order/:id`, an order notice to its buyer) — a storefront order's pass (Wave D).
        case order(id: String)
        /// `/orders` — "My orders" (Wave D).
        case myOrders
        /// `/activity?tab=active|orders|bookings|receipts|rewards` (the web's address of "Orders, bookings & rewards"),
        /// `/invoices` and `/rewards`: that screen on the segment named (nil: its own first choice). NAV-6, 2026-12-20.
        case activityHub(segment: String?)
        /// `pantopus://business/:id/orders/:orderId`, and `/app/businesses/:id/orders[/:orderId]` (an order notice to
        /// the business's team) — its order queue, at that order (Wave D).
        case businessOrders(businessId: String, orderId: String?)
        /// `pantopus://homes/:id/waiting-room` — A18.4 persistent waiting room.
        case waitingRoom(id: String)
        /// `/homes/:id/owner-notice?claim=<claimId>` (a `home_owner_waiting` notice): someone confirmed they own the
        /// home, for the other people there.
        case homeOwnerNotice(id: String, claimId: String)
        /// `/app/dispatch/:id` (`pantopus://dispatch/:id`): a "What do you need?" request, for the person who asked (its
        /// quotes, status and buttons). Track A dispatch, addendum `ta-core` K/L.
        case dispatch(id: String)
        /// `/app/businesses/:businessId/dispatch/:id` (`pantopus://business/:businessId/dispatch/:id`): a quote request
        /// or a job, for that business's team. Opens the owner view, then the request acting as the business.
        case businessDispatch(businessId: String, dispatchId: String)
        /// `/gigs/:id/bids` and `/gigs/:id/bids/:bidId` (`pantopus://gigs/:id/bids`): the poster's Compare bids, or one bid.
        case gigBids(gigId: String, bidId: String?)
        /// `/gigs/:id/talks/:talkId` (`pantopus://gigs/:id/talks/:talkId`): the terms of a task two people discuss. It opens for
        /// them whatever its switch says.
        case gigTalk(gigId: String, talkId: String)
        /// `/gigs/requests/:id` (`pantopus://gigs/requests/:id`): one more visit, asked of a helper in private. For its two people.
        case visitRequest(id: String)
        /// `/deals/:id` (`pantopus://deals/:id`): what Pantopus does for the person about one task or search.
        case deal(id: String)
        /// A search of the home that this person joined.
        case homeSearch(id: String)
        /// What was completed with Pantopus in a week or a month (`pantopus://taken-care-of/recap`).
        case dealRecap(DealRecapPeriod)
        /// `pantopus://deals/new?role=helper` (web `/app/deals/find-work`): "Find work for me".
        case findWork
        /// `pantopus://deals/new?role=buyer` (web `/app/deals/find-item`): "Find it for me".
        case findItem
        /// `pantopus://deals/new?role=…&repeat=1` and `pantopus://deals/new?role=helper&plan=weekend`.
        case dealStart(DealStart)
        /// `/listings/:id/offers`, `…/offers/:offer`, `…/ask`, `…/ask/:key`, `…/talks/:id`: a part of an item's page.
        case listingPart(id: String, part: ListingPart)
        /// `/tables/:id` (`pantopus://tables/:id`): a table asked for at a café, for the person who asked.
        case table(id: String)
        /// `/business/:businessId/tables` and `…/tables/:id`: a café's table requests, for its team.
        case businessTables(businessId: String, requestId: String?)
        case homeResidency(id: String)
        /// `pantopus://hub-today?deliveryId=&kind=morning|evening` — the Hub
        /// "Today" briefing opened from a Morning/Evening Briefing push. The
        /// notification's metadata carries `briefing_delivery_id` +
        /// `briefing_kind`; with an id the screen resolves that stored
        /// delivery rather than only the live `/api/hub/today` snapshot.
        /// Mirrors RN `resolveNotificationRoute`'s `/hub-today?…` target
        /// (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:18`).
        case hubToday(briefingDeliveryId: String?, kind: String?)
        /// `/app/today` opens the address Today tab, without a briefing detail.
        case todayTab
        /// `pantopus://week` and `/app/today/week`: "Your week" over Today, or Today alone while it is off for the person.
        case yourWeek
        /// `pantopus://away` and `/app/at-home`: "Home while you're away", over Today.
        /// `id`: one of two trips.
        case homeAway(id: String?)
        /// `/app/today/around/:storyId` (a notification, a briefing row) and a public story's
        /// `https://pantopus.com/news/:state/:city/:slug` tapped inside the app: Today's Around you with the story in
        /// the Story Reader. `key` is the story's id, its post's id or its slug (`GET /api/around-you/stories/:key`).
        case todayStory(key: String)
        /// `pantopus://profile?tab=receipt` — the profile tab with the Monthly
        /// Receipt card auto-expanded, the target RN resolves for a
        /// `monthly_receipt` notification
        /// (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:29`).
        case monthlyReceipt
        /// Booking notification links (`backend/services/scheduling/
        /// bookingNotifyService.js`): `/app/profile/schedule/bookings/:id`
        /// and `/app/scheduling/bookings/:id` open the existing host booking
        /// detail for `owner` (`?ot=home|business&oid=` on a Home- or
        /// Business-owned booking, else personal); the endpoint's own
        /// authorization decides what a non-host sees.
        case bookingDetail(bookingId: String, owner: SchedulingOwner)
        /// `/app/scheduling/my-bookings` — the existing customer My bookings list.
        case myBookings
        /// `/app/scheduling/my-packages` — the session packages this person bought.
        case myPackages
        /// Invoice notification links: `/app/invoice/:id` (`invoice_received`,
        /// `invoice_sent`) and the older `/app/invoices/:id`. They open the
        /// existing recipient invoice detail, whose endpoint only returns an
        /// invoice addressed to the signed-in user.
        case invoiceDetail(invoiceId: String)
        /// `/saved?category=` — everything the person saved, on one category (`SavedView`), in the profile cover.
        case saved(category: String?)
        /// `/app/audience/inbox/:membershipId` — a fan's persona DM to the
        /// creator (`persona_dm_received_creator`). Opens the Creator Inbox;
        /// the link names a membership, not a thread.
        case creatorInbox
        /// `/app/audience/membership/:personaId/inbox` — the creator's reply
        /// to a fan (`persona_dm_reply_fan`). Opens that persona's fan inbox.
        case fanInbox(personaId: String)
        /// `/app/persona?tab=followers` — `persona_follow_request` and
        /// `persona_follow`. Opens "Your audience" (requests and members).
        case creatorAudienceMembers
        /// `/plans/:id` — a Nearby Plan (share links, plan pushes). Opens in
        /// the Plans tab's stack; dropped while the `plans` flag is off.
        /// `?invite=` carries an email or text invitation for the plan to open.
        /// `?invite=`: an email or text invitation; `?open=`: the plan's one link for everyone (contract 6.9).
        /// `?spot=`: a spot someone bought for whoever opens the link (one person pays for the group).
        case plan(id: String, invite: String?, open: String? = nil, spot: String? = nil)
        /// `/plans/:id/requests` — the host's requests (H10).
        case planRequests(id: String)
        /// `/plans/:id/guests` — the host's "Who's coming" (Plans for the holidays; the two H1 notices open it).
        case planGuests(id: String)
        /// `/plans/:id/check` — the guest's check at the place (Plans for the holidays B5; the check's notices open it).
        case planCheck(id: String)
        /// `/plans/:id/edit` — the host changes the plan, with what a suggestion filled in (contract 15, section 4).
        case planChange(id: String, ask: PlanChangeAsk)
        /// `/plans/new` — the host composer (H1).
        /// `agreed`: the message a time two people agreed on stands in ("Make it a plan").
        case planNew(agreed: String? = nil)
        /// `/pay/:token`: a business's payment link. `stopsEmails` from its email's "Don't send me payment requests".
        case payLink(token: String, coupon: LinkCoupon? = nil, stopsEmails: Bool = false)
        /// `/pay/b/:username`: a business's counter (its QR).
        case counterPay(username: String, coupon: LinkCoupon? = nil)
        /// `/book/:slug`: a booking page, and `/book/:slug/:service`: one of its services' times.
        case bookPage(slug: String)
        /// `?slot=` is the time to start with, when it is still offered.
        case bookService(
            slug: String, eventTypeSlug: String, coupon: LinkCoupon? = nil,
            time: BookingTime? = nil
        )
        /// `/book/o/:token`: a link made for one booking.
        case bookOnce(token: String)
        /// `/booking/:token`: one booking, for whoever made it.
        case manageBooking(token: String)
        /// `/claim-receipt?t=`: saves what was paid without an account to this one.
        case claimReceipt(token: String)
        /// `/crew-day/:code`: a street's Crew Day invitation. A guest's `/crew-day/visit/:token` stays the web's.
        case crewDayInvitation(code: String, via: CrewDayVia? = nil)
        /// `/app/crew-days/bookings/:id`: a household's own visit, from its notices.
        case crewDayVisit(id: String)
        /// `/app/crew-days`: Your Crew Days; `/app/crew-days/ask`: asking for a day, `?crew=` of one crew.
        case crewDays
        case crewDayAsk(businessId: String?)
        /// `/app/businesses/:id/crew-days/d/:dayId?home=`: a crew's day, at that home.
        case businessCrewDay(businessId: String, dayId: String, homeId: String?)
        case unknown(URL)
    }

    /// A calendar hint cannot also select a time. Only a waitlist opening fixes its length.
    enum BookingTime: Hashable {
        case slot(start: Date, minutes: Int?, hostID: String? = nil)
        case day(String)
    }

    /// The clipped mail coupon a pay or booking link carries (`?coupon=&offer=`), as the web's own "Order" link does.
    struct LinkCoupon: Hashable {
        let redemptionId: String
        let deliveryId: String
    }

    /// How a resolved destination should be handled relative to auth.
    private enum RoutingKind: String {
        /// OAuth callback / `.unknown` — never stash, never park as content.
        case discard
        /// `reset-password` / `verify-email` / `join/:code` — the auth stack
        /// owns these; never persist.
        case authOwned
        /// Content destinations. When signed out, persist for post-login replay.
        case content
    }

    static let shared = DeepLinkRouter()

    /// The most recent pending destination. Consumers read this and then call `consume()`.
    private(set) var pending: Destination?
    /// `pending` was tapped in a chat, where Back from its screen returns (`ChatReturn`).
    private(set) var pendingFromChat = false
    /// Prevent a queued auth-state replay from dispatching an active arrival twice.
    private(set) var activeContentArrival: Destination?

    /// Set when a signed-out deep link should auto-present Sign-in
    /// (auth-owned or deferred content). `PlaceLaunchHost` observes this
    /// and opens the existing Login cover without disrupting the Place funnel.
    private(set) var prefersLoginPresentation = false

    /// Counts links parked for after sign-in, so a screen that is already up
    /// (the Login cover) can re-read what is waiting.
    private(set) var parkedArrivals = 0

    /// The last link that went live for a signed-in account, and whose it was.
    /// The tab that owns a link may consume it before the root sees it; a
    /// one-time look at sign-in (a waiting Christmas card, TABCARD 3) reads
    /// this to let a link that already opened win.
    struct LiveLink: Equatable {
        let account: String
        let destination: Destination
    }

    private(set) var lastLiveLink: LiveLink?

    private let onDiagnostic: @MainActor (String) -> Void

    init(onDiagnostic: @escaping @MainActor (String) -> Void = { category in
        Logger(label: "app.pantopus.ios.DeepLinkRouter").info("deeplink", metadata: [
            "category": .string(category)
        ])
        Observability.shared.track("deeplink.received", properties: ["category": category])
    }) {
        self.onDiagnostic = onDiagnostic
    }

    func handle(url: URL) {
        // Browser OAuth callbacks are owned by ASWebAuthenticationSession /
        // AuthManager — never park them as content destinations.
        if AuthManager.isOAuthCallback(url) || ProfileLinkReturn.matches(url) || PosConnectReturn.matches(url) { return }

        let destination = resolve(url: url)
        // `/b/:username?review=1` (a review reminder): the page opens the review once it has loaded.
        if case let .businessProfile(business) = destination,
           URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "review", value: "1")) == true {
            BusinessReviewAsk.want(business: business)
        }
        // `/b/:username?item=…` and `?bag=1&prefill=…`: the page opens that item, or the bag with those things in it.
        if case let .businessProfile(business) = destination, let link = StorefrontLink(url) {
            StorefrontOpening.want(link, business: business)
        }
        // `…/orders?status=refund_asks`: the shop's orders, at the refunds somebody asked for.
        if case let .businessOrders(business, nil) = destination,
           let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
           query.contains(URLQueryItem(name: "status", value: "refund_asks")) {
            BusinessRefundAsksWanted.shared.businessId = business
        }
        // `?tab=money&payment=<id>`: Money, at that payment.
        if case let .businessOwnerSection(business, .money, payment?) = destination {
            BusinessPaymentWanted.shared.payment = .init(businessId: business.lowercased(), paymentId: payment)
        }
        // URLs and enum-associated values can contain reset tokens, invite
        // secrets, addresses or account identifiers. Diagnostics receive only
        // a fixed category; the original destination stays in the routing flow.
        onDiagnostic(Self.routingKind(of: destination).rawValue)
        pendingFromChat = false
        apply(destination: destination, persistencePath: Self.normalizedPath(for: url))
    }

    /// Receive a raw path-style link from a notification payload (e.g.
    /// `link` on `NotificationDTO`). Routed through the same
    /// resolver as full URL deep links.
    func handle(path: String) {
        let normalized = Self.normalizeIncoming(path)
        guard let url = URL(string: normalized) else { return }
        handle(url: url)
    }

    /// `handle(path:)` for a card or a link tapped in a chat.
    func handleFromChat(path: String) {
        handle(path: path)
        pendingFromChat = pending != nil
    }

    /// A notification action may resume only for its server-selected recipient.
    func handle(path: String, expectedUserID: String) {
        guard let current = Self.signedInUserIDProvider() else {
            let normalized = Self.normalizeIncoming(path)
            guard canResolve(path: normalized) else { return }
            if PendingDeepLinkStore.stash(normalized, expectedUserID: expectedUserID) {
                parkedArrivals += 1
                prefersLoginPresentation = true
            }
            return
        }
        guard current == expectedUserID else { return }
        handle(path: path)
    }

    /// True when `path` resolves to a destination the app can open (not
    /// `.unknown`). Lets list hosts route a link or fall back to their own
    /// placeholder instead of dropping the tap.
    func canResolve(path: String) -> Bool {
        guard let url = URL(string: Self.normalizeIncoming(path)) else { return false }
        let destination = resolve(url: url)
        if case .unknown = destination { return false }
        // First-launch scope: a link into a hidden feature takes the host's fallback.
        return destination.isAvailableAtLaunch
    }

    /// Whether a link on a business's Home opens something: a page this version doesn't know resolves to that same Home.
    func opensBeyondHome(path: String, businessId: String) -> Bool {
        guard canResolve(path: path), let url = URL(string: Self.normalizeIncoming(path)) else { return false }
        if case let .businessOwner(id) = resolve(url: url) { return id.lowercased() != businessId.lowercased() }
        return true
    }

    func consume() -> Destination? {
        defer {
            pending = nil
            pendingFromChat = false
        }
        return pending
    }

    /// Navigation consumes the in-memory link; load or departure finishes it.
    func completePostArrival(id: String) {
        completeArrival(.post(id: id))
    }

    func completeHomeTaskArrival(homeId: String, taskId: String) {
        completeArrival(.homeTask(homeId: homeId, taskId: taskId))
        completeArrival(.homeTask(homeId: homeId, taskId: taskId, openDueDateEdit: true))
    }

    func completeConversationArrival(id: String) {
        completeArrival(.conversation(id: id))
    }

    private func completeArrival(_ destination: Destination) {
        guard let userID = Self.signedInUserIDProvider() else { return }
        PendingDeepLinkStore.completeArrival(userID: userID) { path in
            guard let url = URL(string: path) else { return false }
            return self.resolve(url: url) == destination
        }
        if activeContentArrival == destination { activeContentArrival = nil }
    }

    /// Drop in-memory pending + login prompt (sign-out / invalid).
    func clearPending() {
        pending = nil
        activeContentArrival = nil
        prefersLoginPresentation = false
    }

    func acknowledgeLoginPresentation() {
        prefersLoginPresentation = false
    }

    /// Ask the signed-out front door to open the Sign-in cover on its next
    /// appearance — used by the persistent-login card ("Use a different
    /// account", "Not you? Remove", a refused resume) so the user lands on
    /// the login form with the remembered account / security banner rather
    /// than on the Place funnel. Same flag the deep-link path sets.
    func requestLoginPresentation() {
        prefersLoginPresentation = true
    }

    // MARK: - Classification + persistence (Workstream 1.4)

    private func apply(destination: Destination, persistencePath: String) {
        let userID = Self.signedInUserIDProvider()
        switch Self.routingKind(of: destination) {
        case .discard:
            // Never stash / never treat `.unknown` (or OAuth, already filtered)
            // as a content destination.
            return
        case .authOwned:
            // Auth stack (`LoginView`) owns reset / verify — park in-memory
            // only so the cover can consume; do NOT persist across process death.
            pending = destination
            if userID == nil {
                prefersLoginPresentation = true
            }
        case .content:
            // Product choice (documented): RN allows gig/post/listing/invite/
            // business/user public routes signed-out. Native today only shows
            // PlaceLaunchHost while signed out — there is no signed-out content
            // browser — so we still persist these for post-login replay rather
            // than dropping them. Do NOT treat them as "browse now without login".
            if let userID {
                switch destination {
                case .post, .conversation, .homeTask:
                    activeContentArrival = destination
                    PendingDeepLinkStore.stash(persistencePath, expectedUserID: userID)
                default:
                    activeContentArrival = nil
                    PendingDeepLinkStore.clear()
                }
                prefersLoginPresentation = false
                lastLiveLink = LiveLink(account: userID, destination: destination)
                pending = destination
            } else {
                activeContentArrival = nil
                // A cold-start link can arrive while the stored session is
                // still hydrating. Bind it to that stored account so a
                // server-ended session keeps it for the same account's
                // re-sign-in; a different account or an explicit sign-out
                // still clears it (`PendingDeepLinkStore`). An emailed
                // invitation is nobody's yet: it may be for a new account.
                let isInvitation = ParkedInvitation.link(in: persistencePath) != nil
                PendingDeepLinkStore.stash(persistencePath, expectedUserID: isInvitation ? nil : Self.hydratingUserIDProvider())
                parkedArrivals += 1
                pending = nil
                prefersLoginPresentation = true
            }
        }
    }

    /// One account-state read controls both dispatch and continuation ownership.
    private static let defaultSignedInUserIDProvider: @MainActor () -> String? = {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    private static var signedInUserIDProvider: @MainActor () -> String? = defaultSignedInUserIDProvider

    /// The stored account while the session is still hydrating (`.unknown`,
    /// cold start); `nil` once the auth state is known.
    private static let defaultHydratingUserIDProvider: @MainActor () -> String? = {
        guard case .unknown = AuthManager.shared.state else { return nil }
        return AuthManager.shared.store.get(SecureStoreKey.userId)
    }

    private static var hydratingUserIDProvider: @MainActor () -> String? = defaultHydratingUserIDProvider

    /// Override the session check. Pass `nil` to restore the `AuthManager` read.
    /// A bound check models a known auth state, so it has no hydrating account.
    static func bindSignedInUserIDProvider(_ provider: (@MainActor () -> String?)?) {
        signedInUserIDProvider = provider ?? defaultSignedInUserIDProvider
        hydratingUserIDProvider = provider == nil ? defaultHydratingUserIDProvider : { nil }
    }

    private static func routingKind(of destination: Destination) -> RoutingKind {
        switch destination {
        case .unknown:
            .discard
        case .resetPassword, .verifyEmail:
            .authOwned
        case .joinInvite:
            // RN sends a signed-out `/join/:code` straight to the register
            // form with the code pre-filled — it never parks the link for
            // post-login replay, because the code is only meaningful while
            // the account is still being created
            // (`pantopus/frontend/apps/mobile/src/app/_layout.tsx:76`,
            // `src/app/join/[code].tsx:20`). Classifying it auth-owned keeps
            // it in memory so `LoginView` can push Sign-up with the code,
            // while a signed-in viewer still gets the token-accept sheet.
            .authOwned
        default:
            .content
        }
    }

    /// Morning/Evening Briefing and Monthly Receipt pushes ship no `link` —
    /// the briefing carries `{ type, route: "/hub/today", briefingKind,
    /// briefingDeliveryId }` (`backend/routes/internalBriefing.js:239`), and
    /// the receipt push is typed only. Compose the same paths RN's
    /// `resolveNotificationRoute` produces
    /// (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:18`)
    /// so the tap resolves the specific stored briefing / expands the card.
    ///
    /// `nonisolated` + `[AnyHashable: Any]` in, `String?` out — the caller
    /// (`AppDelegate`) never smuggles the non-Sendable payload across actors.
    nonisolated static func pushFallbackPath(userInfo: [AnyHashable: Any]) -> String? {
        let type = (userInfo["type"] as? String ?? "").lowercased()
        if type == "monthly_receipt" { return "/profile?tab=receipt" }
        let briefingTypes: Set<String> = ["daily_briefing", "morning_briefing", "evening_briefing"]
        guard briefingTypes.contains(type) else { return nil }
        let rawKind = type == "evening_briefing"
            ? "evening"
            : ((userInfo["briefingKind"] as? String)
                ?? (userInfo["briefing_kind"] as? String)
                ?? "").lowercased()
        let kind = rawKind == "evening" ? "evening" : "morning"
        let deliveryId = (userInfo["briefingDeliveryId"] as? String)
            ?? (userInfo["briefing_delivery_id"] as? String)
        guard let deliveryId, !deliveryId.isEmpty else { return "/hub-today?kind=\(kind)" }
        let encoded = deliveryId.addingPercentEncoding(
            withAllowedCharacters: .urlQueryAllowed
        ) ?? deliveryId
        return "/hub-today?kind=\(kind)&deliveryId=\(encoded)"
    }

    /// The types a brief or nudge arrives as (phase 2 contract §3.2).
    nonisolated static let assistantNotificationTypes: Set<String> = ["assistant_brief", "assistant_nudge"]

    /// A brief's or nudge's push or row opens the assistant at its message:
    /// `/assistant?nudge=<id>`, plus the conversation its metadata names. A
    /// brief with no action cards links to Today (`pantopus://today`, Today's
    /// long brief, 2026-12-04) and opens the Today tab. Nil for every other type.
    nonisolated static func assistantPath(
        type: String?,
        notificationId: String?,
        conversationId: String?,
        link: String? = nil
    ) -> String? {
        let type = type?.lowercased() ?? ""
        guard assistantNotificationTypes.contains(type) else { return nil }
        if type == "assistant_brief", let link, opensToday(link) { return "/today" }
        guard let notificationId, UUID(uuidString: notificationId) != nil else { return nil }
        var path = "/assistant?nudge=\(notificationId.lowercased())"
        if let conversationId, UUID(uuidString: conversationId) != nil {
            path += "&conversation=\(conversationId.lowercased())"
        }
        return path
    }

    /// `pantopus://today`, `/today` or `/app/today`: the Today tab itself.
    private nonisolated static func opensToday(_ link: String) -> Bool {
        var path = link.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        for prefix in ["pantopus://", "/app/", "/"] where path.hasPrefix(prefix) {
            path = String(path.dropFirst(prefix.count))
            break
        }
        if path.hasSuffix("/") { path.removeLast() }
        return path == "today"
    }

    static func normalizeIncoming(_ path: String) -> String {
        if path.hasPrefix("pantopus://") || path.hasPrefix("http") {
            return path
        }
        if path.hasPrefix("/") {
            return "pantopus://" + String(path.dropFirst())
        }
        return "pantopus://" + path
    }

    private static func normalizedPath(for url: URL) -> String {
        // Prefer a stable pantopus:// form for custom-scheme and https links
        // so replay goes through the same resolver. Mirrors Android
        // `DeepLinkRouter.Paths.normalized`: pure string surgery on the raw
        // URL. Rebuilding the path from `url.pathComponents` would
        // percent-DECODE every segment, so an encoded `%2F` inside an
        // identifier would come back as a real separator and an encoded space
        // would make the replayed string unparseable.
        let raw = url.absoluteString
        guard let schemeRange = raw.range(of: "://") else { return normalizeIncoming(raw) }
        let scheme = raw[raw.startIndex..<schemeRange.lowerBound].lowercased()
        guard scheme == "http" || scheme == "https" else { return raw }
        let rest = raw[schemeRange.upperBound...]
        guard let slash = rest.firstIndex(of: "/") else { return "pantopus://" }
        return "pantopus://" + String(rest[rest.index(after: slash)...])
    }

    // MARK: - URL parsing

    /// Accepts `pantopus://…`, `https://pantopus.com/…` and
    /// `https://pantopus.app/…`. Resolution is host-agnostic — only the path
    /// segments matter — so this needed no change when `pantopus.com` became
    /// the claimed associated domain; the entitlement and the AASA carry that.
    func resolve(url: URL) -> Destination {
        let rawSegments = routeSegments(for: url)
        let segments = rawSegments.first == "app" ? Array(rawSegments.dropFirst()) : rawSegments
        let firstSegment = segments.first ?? ""
        if firstSegment.hasPrefix("@"), firstSegment.count > 1 {
            return .beaconProfile(handle: String(firstSegment.dropFirst()))
        }
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let tabQuery = queryValue("tab", in: comps)
        // B1.6 — `?id=` seeds the translation / unboxing mailbox sub-screens.
        let idQuery = idValue("id", in: comps)
        let tokenQuery = queryValue("token", in: comps)
            ?? queryValue("token_hash", in: comps)
            ?? fragmentParam(url.fragment, name: "token")
            ?? fragmentParam(url.fragment, name: "token_hash")
        let emailQuery = queryValue("email", in: comps)
            ?? fragmentParam(url.fragment, name: "email")

        switch firstSegment {
        case "feed":
            // `/app/feed/post/:id`: the web's own address of a post.
            if segments.count == 3, segments[1] == "post" { return .post(id: segments[2]) }
            if let postId = idValue("post", in: comps), !postId.isEmpty { return .post(id: postId) }
            return queryValue("surface", in: comps) == "personas" ? .beacons : .feed
        case "home":
            return .home
        case "pulse":
            guard segments.count == 1 else { return .unknown(url) }
            return .feed
        case "nearby":
            guard segments.count == 1 else { return .unknown(url) }
            return .pulse
        case "moments", "moment":
            // `/moments` (the tab) and `/moments/:id` (that Moment in the viewer).
            guard let id = segments.dropFirst().first, !id.isEmpty else { return .moments }
            return .moment(id: id)
        case "plan-link":
            // `/plan-link/:id?open=` or `?spot=` (the web's address for the open link and a buyer's link): the plan.
            guard let id = segments.dropFirst().first, !id.isEmpty, segments.count == 2 else { return .unknown(url) }
            let open = planToken("open", in: comps)
            let spot = planToken("spot", in: comps)
            guard open != nil || spot != nil else { return .unknown(url) }
            return .plan(id: id, invite: nil, open: open, spot: open == nil ? spot : nil)
        case "plans", "plan":
            // `/plans` (the tab), `/plans/new`, `/plans/:id`, `/plans/:id/requests`.
            guard let id = segments.dropFirst().first, !id.isEmpty else { return .plans }
            if id == "new" { return .planNew(agreed: queryValue("agreed", in: comps)) }
            if segments.dropFirst(2).first == "requests" { return .planRequests(id: id) }
            if segments.dropFirst(2).first == "guests" { return .planGuests(id: id) }
            if segments.dropFirst(2).first == "check" { return .planCheck(id: id) }
            if segments.dropFirst(2).first == "edit" { return .planChange(id: id, ask: PlanChangeAsk(comps)) }
            // `?open=`: the plan's one link for everyone (Plans for the holidays, contract 6.9), from the browser
            // page's "Open app" (`pantopus:///plans/<id>?open=`) or `https://…/plans/<id>?open=`: claimed for this
            // account. Signed out it waits through sign-in like any plan link.
            return .plan(
                id: id,
                invite: planToken("invite", in: comps),
                open: planToken("open", in: comps),
                spot: planToken("spot", in: comps)
            )
        case "cards" where LaunchFeatures.mailbox && LaunchFeatures.holidayCards && segments.count <= 2:
            // Not the website's own links, tapped in a chat: one can carry its sender's words and invite
            // (`?card=&ref=`), for its page alone.
            if url.scheme == "http" || url.scheme == "https" { return .unknown(url) }
            return .cards(slug: segments.dropFirst().first)
        case "notifications":
            return .notifications
        case "saved":
            // `/saved?category=tasks`: everything the person saved, on one kind of it (the web's own address).
            return .saved(category: queryValue("category", in: comps))
        case "support-trains", "support_train":
            guard let id = segments.dropFirst().first else { return .unknown(url) }
            // `/support-trains/:id/manage` → A13.13 organizer surface.
            if segments.dropFirst(2).first == "manage" {
                return .supportTrainManage(id: id)
            }
            return .supportTrain(id: id)
        case "activities":
            // Stored Support Train notices used the API-style activities prefix.
            guard segments.count == 3, segments[1] == "support-trains",
                  UUID(uuidString: segments[2]) != nil else { return .unknown(url) }
            return .supportTrain(id: segments[2])
        case "post", "posts", "broadcast", "broadcasts":
            // `/broadcast/:id` aliases Pulse/persona post detail (RN parity).
            if let id = segments.dropFirst().first { return .post(id: id) }
            return .unknown(url)
        case "gig", "gigs":
            if LaunchFeatures.openGigs, segments.count >= 3, segments[1] == "requests", UUID(uuidString: segments[2]) != nil {
                return .visitRequest(id: segments[2].lowercased())
            }
            if LaunchFeatures.openGigs, segments.count >= 3, segments[2] == "bids" {
                return .gigBids(gigId: segments[1], bidId: segments.count > 3 ? segments[3] : nil)
            }
            if LaunchFeatures.openGigs, segments.count > 3, segments[2] == "talks", UUID(uuidString: segments[3]) != nil {
                return .gigTalk(gigId: segments[1], talkId: segments[3].lowercased())
            }
            if let id = segments.dropFirst().first { return .gig(id: id) }
            return .unknown(url)
        case "listing", "listings":
            if segments.count > 2, UUID(uuidString: segments[1]) != nil, let part = ListingPart(Array(segments.dropFirst(2))) {
                return .listingPart(id: segments[1].lowercased(), part: part)
            }
            if let id = segments.dropFirst().first { return .listing(id: id) }
            return .unknown(url)
        case "marketplace":
            // The web listing path `/marketplace/:listingId` (address_revealed).
            if let id = segments.dropFirst().first, UUID(uuidString: id) != nil { return .listing(id: id) }
            return .unknown(url)
        case "audience":
            // Persona DM notifications: `/audience/inbox/:membershipId` and
            // `/audience/membership/:personaId/inbox`.
            let rest = Array(segments.dropFirst())
            if rest.count == 2, rest[0] == "inbox" { return .creatorInbox }
            if rest.count == 3, rest[0] == "membership", rest[2] == "inbox" { return .fanInbox(personaId: rest[1]) }
            return .unknown(url)
        case "homes":
            return homeDestination(url: url, segments: segments, tabQuery: tabQuery)
        case "landlord":
            // `/app/landlord/properties/:homeId?tab=requests` (tenant_request).
            // The apps have no landlord requests screen, so the tap opens the
            // Home instead of doing nothing.
            guard segments.count >= 3, segments[1] == "properties" else { return .unknown(url) }
            return .homeDetail(id: segments[2])
        case "businesses":
            return businessesDestination(url: url, segments: segments)
        case "dispatch":
            guard segments.count == 2, UUID(uuidString: segments[1]) != nil else { return .unknown(url) }
            return .dispatch(id: segments[1].lowercased())
        case "deals":
            guard segments.count == 2 else { return .unknown(url) }
            if ["new", "find-work"].contains(segments[1]) {
                if let start = DealStart(
                    role: queryValue("role", in: comps),
                    repeats: queryValue("repeat", in: comps) == "1",
                    plan: queryValue("plan", in: comps)
                ) { return .dealStart(start) }
                // A seller's begins at the item: a form for one of those isn't a search for work.
                if queryValue("role", in: comps) == "buyer" { return .findItem }
                return ["helper", nil].contains(queryValue("role", in: comps)) ? .findWork : .unknown(url)
            }
            guard UUID(uuidString: segments[1]) != nil else { return .unknown(url) }
            return .deal(id: segments[1].lowercased())
        case "taken-care-of":
            guard segments == ["taken-care-of", "recap"] else { return .unknown(url) }
            let period = queryValue("period", in: comps) == "week" ? "week" : "month"
            return .dealRecap(DealRecapPeriod(period: period, day: queryValue("of", in: comps)))
        case "home-searches":
            guard segments.count == 2, UUID(uuidString: segments[1]) != nil else { return .unknown(url) }
            return .homeSearch(id: segments[1].lowercased())
        case "tables":
            guard segments.count == 2, UUID(uuidString: segments[1]) != nil else { return .unknown(url) }
            return .table(id: segments[1].lowercased())
        case "order", "orders":
            // A guest's receipt (`/order/<43-character token>`) is the web's page: only an order's id opens here.
            guard let id = segments.dropFirst().first else { return segments == ["orders"] ? .myOrders : .unknown(url) }
            guard segments.count == 2, UUID(uuidString: id) != nil else { return .unknown(url) }
            return .order(id: id.lowercased())
        case "business":
            // Singular `business/:username` is the A10.6 public profile.
            // `?pageSlug=` is RN's redirect target for `/b/:username/:slug`.
            guard let id = segments.dropFirst().first else { return .unknown(url) }
            if let orders = businessOrdersDestination(segments) { return orders }
            if let request = businessDispatchDestination(segments) { return request }
            if let slug = idValue("pageSlug", in: comps), !slug.isEmpty {
                return .businessPage(businessId: id, pageSlug: slug)
            }
            return .businessProfile(businessId: id)
        case "identity":
            // `pantopus://identity/preview` — A18.5 "View as" preview.
            if segments.dropFirst().first == "preview" { return .viewAs }
            return .unknown(url)
        case "chat", "message", "messages", "conversation":
            if let id = segments.dropFirst().first { return .conversation(id: id) }
            return .unknown(url)
        case "user", "users", "u":
            // Short profile URL `pantopus://u/:username` shares the user surface.
            if let id = segments.dropFirst().first { return .user(id: id, tab: tabQuery) }
            return .unknown(url)
        case "b":
            // Public business short link `pantopus://b/:username` and its
            // named-page variant `pantopus://b/:username/:slug`. RN redirects
            // the latter to `/business/:username?pageSlug=slug`, so the slug
            // has to survive the parse (C4).
            let businessSegments = Array(segments.dropFirst())
            guard let id = businessSegments.first else { return .unknown(url) }
            if let slug = businessSegments.dropFirst().first, !slug.isEmpty {
                return .businessPage(businessId: id, pageSlug: slug)
            }
            return .businessProfile(businessId: id)
        case "persona":
            // `pantopus://persona/:handle` is the public Beacon profile — the
            // same destination Android resolves and the `/@handle` alias above.
            if let handle = segments.dropFirst().first { return .beaconProfile(handle: handle) }
            // `/app/persona?tab=followers` — follow and follow-request notifications.
            if tabQuery?.lowercased() == "followers" { return .creatorAudienceMembers }
            return .unknown(url)
        case "join":
            // RN `/join/:code` → register-with-invite. Root presents the same
            // token-accept surface it uses for `.invite`.
            if let code = segments.dropFirst().first, !code.isEmpty { return .joinInvite(code: code) }
            return .unknown(url)
        case "week" where segments.count == 1 && url.scheme != "http" && url.scheme != "https":
            return .yourWeek
        case "away" where segments.count == 1 && url.scheme != "http" && url.scheme != "https":
            return .homeAway(id: idQuery)
        case "at-home" where segments.count == 1 && rawSegments.first == "app":
            return .homeAway(id: idQuery)
        case "today":
            if segments.count == 1 { return .todayTab }
            if segments.count == 2, segments[1] == "week" { return .yourWeek }
            // `/app/today/around/:storyId`: the story in Around you's reader.
            if segments.count == 3, segments[1] == "around", !segments[2].isEmpty { return .todayStory(key: segments[2]) }
            return .unknown(url)
        case "hub" where rawSegments.first == "app" || (url.scheme != "http" && url.scheme != "https"):
            // The Hub left the apps. Its web addresses open what replaced it:
            // `/app/hub` Your Place (as on the web), `/app/hub/today` the Today tab.
            // `pantopus.com/hub` can be a person's own address (`ProfileWebLink`).
            if segments.count == 1 { return .place(homeId: nil, slug: nil) }
            return segments.count == 2 && segments[1] == "today" ? .todayTab : .unknown(url)
        case "news":
            // A public story, `/news/:state/:city/:slug` (`statewide` for a state's own stories): opened in the reader.
            guard segments.count == 4, !segments[3].isEmpty else { return .unknown(url) }
            return .todayStory(key: segments[3])
        case "hub-today", "hub_today":
            // `?deliveryId=` + `?kind=` ride the Morning/Evening Briefing push.
            return .hubToday(
                briefingDeliveryId: queryValue("deliveryId", in: comps)
                    ?? queryValue("briefing_delivery_id", in: comps),
                kind: queryValue("kind", in: comps)
                    ?? queryValue("briefing_kind", in: comps)
            )
        case "profile":
            // `?tab=receipt` is the monthly-receipt push; `schedule/bookings/:id`
            // is the booking lifecycle notification link; `settings` is the
            // website's address of Settings. A bare
            // `pantopus://profile` falls through to `.unknown`.
            if tabQuery?.lowercased() == "receipt" { return .monthlyReceipt }
            if segments.count == 2, segments[1] == "settings" { return .accountSettings }
            if segments.count == 4, segments[1] == "schedule", segments[2] == "bookings",
               UUID(uuidString: segments[3]) != nil {
                return .bookingDetail(bookingId: segments[3].lowercased(), owner: .personal)
            }
            return .unknown(url)
        case "scheduling":
            // Host booking links; a Home- or Business-owned booking names its
            // owner with `?ot=home|business&oid=<id>`.
            if segments.count == 2, segments[1] == "my-bookings" { return .myBookings }
            if segments.count == 2, segments[1] == "my-packages" { return .myPackages }
            if segments.count == 3, segments[1] == "bookings", UUID(uuidString: segments[2]) != nil,
               let owner = bookingOwner(type: queryValue("ot", in: comps), id: queryValue("oid", in: comps)) {
                return .bookingDetail(bookingId: segments[2].lowercased(), owner: owner)
            }
            return .unknown(url)
        case "claim-receipt":
            guard segments.count == 1, let token = queryValue("t", in: comps), !token.isEmpty else { return .unknown(url) }
            return .claimReceipt(token: token)
        case "pay", "book", "booking":
            return checkoutDestination(segments, comps: comps) ?? .unknown(url)
        case "crew-day", "crew-days":
            return crewDayDestination(segments, crew: idValue("crew", in: comps), via: .inLink(comps?.queryItems)) ?? .unknown(url)
        case "connections":
            return .connections(tab: tabQuery)
        case "beacons", "beacon-updates", "beacon_updates":
            return .beacons
        case "discover-hub", "discover_hub", "discoverhub":
            return .discoverHub
        case "discover":
            // Only a listing's card opens here; the page's other forms stay the web's.
            guard segments.count == 1, let id = idValue("place", in: comps), !id.isEmpty else { return .unknown(url) }
            let point = mapPoint(in: comps)
            return .businessListing(id: id, lat: point?.lat, lng: point?.lng)
        case "place":
            return placeDestination(url: url, segments: segments, idQuery: idQuery, comps: comps)
        case "mailbox":
            return mailboxDestination(url: url, segments: segments, idQuery: idQuery)
        case "wallet":
            return .wallet
        case "invoice", "invoices":
            if segments.count == 2, UUID(uuidString: segments[1]) != nil {
                return .invoiceDetail(invoiceId: segments[1].lowercased())
            }
            // The list (`/app/invoices`, the to-pay list among its tabs): "Orders, bookings & rewards", on Active, or on
            // what its `view=` names (web's mapping, legacy-links W1a).
            if segments == ["invoices"] {
                return .activityHub(segment: Self.hubSegment(tab: "active", view: queryValue("view", in: comps)))
            }
            return .unknown(url)
        case "activity":
            guard segments.count == 1 else { return .unknown(url) }
            return .activityHub(segment: Self.hubSegment(tab: tabQuery, view: queryValue("view", in: comps)))
        case "rewards":
            guard segments.count == 1 else { return .unknown(url) }
            return .activityHub(segment: "rewards")
        case "invite":
            // Business share links carry the token in the query; "seat" is
            // the invitation kind, not the token itself.
            if segments.dropFirst().first == "seat" {
                guard segments.count == 2, let token = tokenQuery, !token.isEmpty else { return .unknown(url) }
                return .invite(token: token)
            }
            if segments.dropFirst().first == "lease" {
                guard segments.count == 3, let token = segments.last,
                      token.range(of: "^[a-fA-F0-9]{64}$", options: .regularExpression) != nil else { return .unknown(url) }
                return .invite(token: token, leaseInvitation: true)
            }
            if let token = segments.dropFirst().first, !token.isEmpty {
                return .invite(token: token)
            }
            return .unknown(url)
        case "auth":
            return authDestination(url: url, segments: segments, token: tokenQuery, email: emailQuery)
        case "reset-password", "reset_password":
            // Tolerate the bare `/reset-password?token=…` shape that the
            // backend's older recovery template emits (no `/auth/` prefix).
            return resetPasswordDestination(url: url, token: tokenQuery)
        case "verify-email", "verify_email":
            return verifyEmailDestination(url: url, token: tokenQuery, email: emailQuery)
        case "assistant":
            guard segments.count == 1 else { return .unknown(url) }
            // An id that isn't a uuid opens the thread where it is.
            let uuid: (String?) -> String? = { raw in
                raw.flatMap { UUID(uuidString: $0) != nil ? $0.lowercased() : nil }
            }
            return .assistant(
                nudgeId: uuid(queryValue("nudge", in: comps)),
                conversationId: uuid(queryValue("conversation", in: comps)),
                launch: AIAssistantLaunch.fromLink(
                    starter: queryValue("starter", in: comps),
                    compose: queryValue("compose", in: comps),
                    surface: queryValue("surface", in: comps)
                )
            )
        case "tax-appeal":
            // The website's address by that name is its own free check: only the app's own link opens here.
            guard url.scheme?.lowercased() == "pantopus" else { return .unknown(url) }
            return .taxAppeal(homeId: queryValue("home", in: comps).flatMap { UUID(uuidString: $0) == nil ? nil : $0 })
        case "settings":
            // `pantopus://settings/payments` — A14.6,
            // `pantopus://settings/security` — Devices & sessions,
            // `pantopus://settings/notifications` — Notifications,
            // `pantopus://settings/memory` — What Pantopus remembers, and
            // `pantopus://settings/rules` — What Pantopus does for you. Other
            // settings sub-routes aren't deep-linkable yet; the bare host
            // `pantopus://settings` falls through to `.unknown`.
            if segments.dropFirst().first == "payments" {
                return .paymentsSettings
            }
            if segments.dropFirst().first == "security" {
                return .securityDevices
            }
            if segments.dropFirst().first == "notifications", segments.count == 2 {
                return .notificationSettings
            }
            if segments.dropFirst().first == "memory", segments.count == 2 {
                return .assistantMemory
            }
            if segments.dropFirst().first == "memory", segments.count == 3, let page = MemoryPage(link: segments[2]) {
                return .memoryPage(page)
            }
            if segments.dropFirst().first == "rules", segments.count == 2 {
                return .assistantRules
            }
            return .unknown(url)
        default:
            return .unknown(url)
        }
    }

    /// Server notification links are web paths. The `new_follower` and
    /// `connection_accepted` links are the web's canonical profile URL
    /// `/<username>`, which has no native route (unknown paths are
    /// deliberately discarded); rewrite just those types to the native short
    /// profile form `/u/<username>`.
    nonisolated static func notificationPath(type: String?, link: String?, opens: String? = nil) -> String? {
        // Plans for the holidays: a notice about the host's guests (`opens: whos_coming`: a guest answered, one waits
        // for the host's yes, guests wait after a move to a home) opens "Who's coming" over its plan.
        let aboutGuests = opens == "whos_coming" || type == "plan_guest_answered" || type == "plan_guest_waiting"
        if aboutGuests, let link, link.hasPrefix("/plans/"), !link.contains("?"), link.split(separator: "/").count == 2 {
            return link + "/guests"
        }
        // B5: a check's notices (`opens: check`: the check sent, a refund of it) open the check over its plan.
        if opens == "check", let link, link.hasPrefix("/plans/"), !link.contains("?"), link.split(separator: "/").count == 2 {
            return link + "/check"
        }
        guard type == "new_follower" || type == "connection_accepted", let link else { return link }
        let trimmed = link.hasPrefix("/") ? String(link.dropFirst()) : link
        let segments = trimmed.split(separator: "/", omittingEmptySubsequences: true)
        guard segments.count == 1, !trimmed.contains("?"), !trimmed.hasPrefix("@") else { return link }
        return "/u/" + trimmed
    }

    private func routeSegments(for url: URL) -> [String] {
        var segments = url.pathComponents.filter { $0 != "/" }
        if url.scheme != "http", url.scheme != "https",
           let host = Self.customSchemeAuthority(for: url), !host.isEmpty {
            segments.insert(host, at: 0)
        }
        // A link's ids go into API paths, decoded: one carrying `/` (`%2F`),
        // a `.` or `..` segment, a control character, an escape still left
        // after decoding (`%252F`) or an overlong id would send the request
        // to another route, so the link resolves to nothing.
        guard segments.allSatisfy(Self.isSafeSegment) else { return [] }
        return segments
    }

    /// Whether `value`, once in an API path, stays one segment of its route.
    /// Ids are read decoded once; one that still holds an escape (`%2F`,
    /// `%2E`) could become `/`, `.` or `..` when decoded again, so it is
    /// refused. A lone `%` starts no escape and stays.
    private nonisolated static func isSafeSegment(_ value: String) -> Bool {
        value.count <= 128 && value != "." && value != ".."
            && !value.contains("/") && !value.contains("\\")
            && value.range(of: "%[0-9A-Fa-f]{2}", options: .regularExpression) == nil
            && !value.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) }
    }

    /// A Plans token as it rides in `?invite=`, `?open=` or `?spot=`: 43
    /// base64url characters (32 random bytes, `planInvites.js`), as Android's
    /// `isInviteToken` reads it. Anything else is no token.
    private func planToken(_ name: String, in components: URLComponents?) -> String? {
        guard let value = queryValue(name, in: components), value.utf8.count == 43 else { return nil }
        return value.unicodeScalars.allSatisfy { Self.base64URLCharacters.contains($0) } ? value : nil
    }

    private nonisolated static let base64URLCharacters = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    )

    /// A query value that names an id (`?id=`, `?post=`, `?pageSlug=`), when it is one.
    private func idValue(_ name: String, in components: URLComponents?) -> String? {
        queryValue(name, in: components).flatMap { Self.isSafeSegment($0) ? $0 : nil }
    }

    /// The authority of a custom-scheme link, read off the raw string.
    /// `URL(string: "pantopus://@mariak")` treats `@` as the userinfo
    /// delimiter and reports `host == "mariak"`, which silently drops the
    /// marker the `/@handle` Beacon alias depends on. Android parses the raw
    /// string, so mirror that here and keep both platforms on one answer.
    private static func customSchemeAuthority(for url: URL) -> String? {
        let raw = url.absoluteString
        guard let schemeRange = raw.range(of: "://") else { return url.host }
        let authority = raw[schemeRange.upperBound...].prefix {
            $0 != "/" && $0 != "?" && $0 != "#"
        }
        return authority.isEmpty ? url.host : String(authority)
    }

    private func queryValue(_ name: String, in components: URLComponents?) -> String? {
        components?.queryItems?.first { $0.name == name }?.value
    }

    /// `?at=<lat>,<lng>`, when both are there and on the globe.
    private func mapPoint(in components: URLComponents?) -> (lat: Double, lng: Double)? {
        let parts = (queryValue("at", in: components) ?? "").split(separator: ",").map { Double($0) }
        guard parts.count == 2, let lat = parts[0], (-90...90).contains(lat),
              let lng = parts[1], (-180...180).contains(lng) else { return nil }
        return (lat, lng)
    }

    /// The owner a host booking link names: no `ot` is the personal pillar;
    /// `home` / `business` need a UUID `oid`. Anything else stays unrouted.
    private func bookingOwner(type: String?, id: String?) -> SchedulingOwner? {
        guard let type else { return .personal }
        guard let id, UUID(uuidString: id) != nil else { return nil }
        switch type {
        case "home": return .home(homeId: id.lowercased())
        case "business": return .business(id: id.lowercased())
        default: return nil
        }
    }

    private func homeDestination(url: URL, segments: [String], tabQuery: String?) -> Destination {
        guard let id = segments.dropFirst().first else { return .unknown(url) }
        let trailing = Array(segments.dropFirst(2))
        if trailing == ["tasks"], UUID(uuidString: id) != nil { return .homeTasks(homeId: id.lowercased()) }
        if trailing.first == "tasks" {
            guard trailing.count == 2, UUID(uuidString: id) != nil,
                  let taskId = trailing.last, UUID(uuidString: taskId) != nil else { return .unknown(url) }
            return .homeTask(
                homeId: id.lowercased(),
                taskId: taskId.lowercased(),
                openDueDateEdit: URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
                    .contains { $0.name == "edit" && $0.value == "due_date" } == true
            )
        }
        if trailing.first == "residency" {
            guard trailing.count == 1, UUID(uuidString: id) != nil else { return .unknown(url) }
            return .homeResidency(id: id.lowercased())
        }
        if trailing.first == "dashboard" {
            // `?tab=members` names the Members section.
            return tabQuery == "members" ? .homeMembers(id: id) : .homeDashboard(id: id)
        }
        if trailing.first == "members" {
            return tabQuery == "requests" ? .homeMemberRequests(id: id) : .homeMembers(id: id)
        }
        if trailing.first == "owners" {
            switch trailing.dropFirst().first {
            case "transfer": return .homeOwnersTransfer(id: id)
            case "review-claim": return .homeClaimReview(id: id, residency: tabQuery != "ownership")
            case nil: return .homeOwners(id: id)
            default: break
            }
        }
        // Ownership pushes link the web's evidence page; the app opens the claim's
        // Waiting Room, which offers both upload and verify-by-mail.
        if trailing.first == "claim-owner", trailing.dropFirst().first == "evidence" {
            return .waitingRoom(id: id)
        }
        // The home record page and its two steps (claim ownership, verify the address).
        if trailing == ["record"] { return .homeRecord(id: id) }
        if trailing == ["claim-owner"] { return .homeClaimOwnership(id: id) }
        if trailing == ["verify-residency"] || trailing == ["verify_residency"] {
            return .homeVerifyResidency(id: id)
        }
        if trailing.first == "verify-landlord" || trailing.first == "verify_landlord" {
            return .verifyLandlord(id: id)
        }
        if trailing.first == "verify-postcard" || trailing.first == "verify_postcard" {
            // The card's QR link carries its code in the fragment, which never reaches a server.
            return .postcardVerification(id: id, code: PostcardLinkCode.sanitized(fragmentParam(url.fragment, name: "c")))
        }
        // B1.6 — `pantopus://homes/:id/waiting-room` opens the A18.4 room.
        if trailing.first == "waiting-room" || trailing.first == "waiting_room" {
            return .waitingRoom(id: id)
        }
        if trailing == ["owner-notice"], UUID(uuidString: id) != nil,
           let claim = queryValue("claim", in: URLComponents(url: url, resolvingAgainstBaseURL: false)),
           UUID(uuidString: claim) != nil {
            return .homeOwnerNotice(id: id.lowercased(), claimId: claim.lowercased())
        }
        return .homeDetail(id: id)
    }

    /// Plural `businesses/*` is the owner-side surface family.
    /// `…/new` opens the Create Business wizard, `…/:id/page-editor` opens
    /// A13.10 (owner-only), `…/:id/chat/:roomId` opens a thread of the
    /// business inbox, and `…/:id` opens the A10.7 Business owner view.
    /// The singular `business/:username` (A10.6 public profile) is handled
    /// separately in `resolve`.
    private func businessesDestination(url: URL, segments: [String]) -> Destination {
        guard let id = segments.dropFirst().first else { return .unknown(url) }
        if id == "new" {
            return .createBusiness
        }
        let trailing = Array(segments.dropFirst(2))
        if let orders = businessOrdersDestination(segments) { return orders }
        if let request = businessDispatchDestination(segments) { return request }
        if let day = businessCrewDayDestination(url: url, segments: segments) { return day }
        if trailing == ["crew-days"] { return .businessOwnerSection(businessId: id, section: .crewDays) }
        // `…/crew-days/:groupId`: the homes that ask for a price together. Each is a row of the business's Quotes here.
        if trailing.count == 2, trailing[0] == "crew-days", UUID(uuidString: trailing[1]) != nil {
            return .businessOwnerSection(businessId: id, section: .quotes)
        }
        if trailing.first == "page-editor" || trailing.first == "page_editor" {
            return .editBusinessPage(businessId: id)
        }
        if trailing.first == "chat", trailing.count == 2, let roomId = trailing.last,
           UUID(uuidString: roomId) != nil {
            return .businessConversation(businessId: id, roomId: roomId.lowercased())
        }
        // The business file notice (F2) may name the file as a path: `/app/businesses/:id/file`.
        if trailing == ["file"] {
            return .businessOwnerSection(businessId: id, section: .file)
        }
        // The server's notices (a payment, an invoice, a campaign, a review) name the dashboard tab they're about.
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        // `?tab=orders` (`&order=<id>`): the order queue, at that order (NAV-6, 2026-12-20).
        let tabValue = query?.first { $0.name == "tab" }?.value?.lowercased()
        if trailing.isEmpty || trailing == ["dashboard"], tabValue == "orders" {
            let order = query?.first { $0.name == "order" }?.value
            return .businessOrders(businessId: id, orderId: order.flatMap { UUID(uuidString: $0) == nil ? nil : $0.lowercased() })
        }
        if trailing.isEmpty || trailing == ["dashboard"],
           let tab = query?.first(where: { $0.name == "tab" })?.value,
           let section = BusinessOwnerSection(rawValue: tab.lowercased()) {
            return .businessOwnerSection(businessId: id, section: section, opens: businessOpens(section, query: query ?? []))
        }
        return .businessOwner(businessId: id)
    }

    /// What a business link opens over its section, or nil for the section alone.
    private func businessOpens(_ section: BusinessOwnerSection, query: [URLQueryItem]) -> String? {
        let value = { (name: String) in query.first { $0.name == name }?.value?.lowercased() }
        switch section {
        case .mail: return value("view") == "new" ? (value("format") == "customer_note" ? "customer_note" : "coupon") : nil
        case .catalog: return value("item").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
        case .money: return value("payment").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
        default: return nil
        }
    }

    /// The hub's segment for the old list's `view=` (web's W1a): upcoming → Active, receipts → Receipts, all and quotes →
    /// the whole list as it was ("everything": Receipts on its "All" filter); without one, the `tab` named.
    static func hubSegment(tab: String?, view: String?) -> String? {
        switch view?.lowercased() {
        case "upcoming": "active"
        case "receipts": "receipts"
        case "all", "quotes": "everything"
        default: tab
        }
    }

    /// `…/:businessId/orders` and `…/:businessId/orders/:orderId`.
    private func businessOrdersDestination(_ segments: [String]) -> Destination? {
        guard segments.count >= 3, segments[2] == "orders", UUID(uuidString: segments[1]) != nil else { return nil }
        guard segments.count > 3 else { return .businessOrders(businessId: segments[1].lowercased(), orderId: nil) }
        guard segments.count == 4, UUID(uuidString: segments[3]) != nil else { return nil }
        return .businessOrders(businessId: segments[1].lowercased(), orderId: segments[3].lowercased())
    }

    /// `…/:businessId/dispatch/:dispatchId`: a quote request or a job, for the business's team (Track A dispatch); and its
    /// table requests.
    private func businessDispatchDestination(_ segments: [String]) -> Destination? {
        if segments.count == 3 || segments.count == 4, segments[2] == "tables", UUID(uuidString: segments[1]) != nil {
            // `…/tables` and `…/tables/:id`: the tables people asked a café for.
            let request = segments.dropFirst(3).first
            guard request == nil || request.flatMap(UUID.init(uuidString:)) != nil else { return nil }
            return .businessTables(businessId: segments[1].lowercased(), requestId: request?.lowercased())
        }
        guard segments.count == 4, segments[2] == "dispatch",
              UUID(uuidString: segments[1]) != nil, UUID(uuidString: segments[3]) != nil else { return nil }
        return .businessDispatch(businessId: segments[1].lowercased(), dispatchId: segments[3].lowercased())
    }

    /// Crew Day's own addresses. A share code is eight characters with no look-alikes (`crewDay/rules.js`), so
    /// `/crew-day/visit/<token>`, a guest's private page, never opens here.
    private func crewDayDestination(_ segments: [String], crew: String?, via: CrewDayVia?) -> Destination? {
        let rest = Array(segments.dropFirst())
        if segments.first == "crew-day" {
            guard rest.count == 1, rest[0].range(of: "^[a-hjkmnp-z2-9]{8}$", options: .regularExpression) != nil else { return nil }
            return .crewDayInvitation(code: rest[0], via: via)
        }
        if rest.isEmpty { return .crewDays }
        if rest == ["ask"] { return .crewDayAsk(businessId: crew.flatMap { UUID(uuidString: $0) == nil ? nil : $0.lowercased() }) }
        guard rest.count == 2, rest[0] == "bookings", UUID(uuidString: rest[1]) != nil else { return nil }
        return .crewDayVisit(id: rest[1].lowercased())
    }

    /// `…/:businessId/crew-days/d/:dayId?home=`: a crew's day, for its team.
    private func businessCrewDayDestination(url: URL, segments: [String]) -> Destination? {
        guard segments.count == 5, segments[2] == "crew-days", segments[3] == "d",
              UUID(uuidString: segments[1]) != nil, UUID(uuidString: segments[4]) != nil else { return nil }
        let home = idValue("home", in: URLComponents(url: url, resolvingAgainstBaseURL: false))
        return .businessCrewDay(
            businessId: segments[1].lowercased(),
            dayId: segments[4].lowercased(),
            homeId: home.flatMap { UUID(uuidString: $0) == nil ? nil : $0.lowercased() }
        )
    }

    /// A waitlist notice offers one start and one length. Never substitute a legacy
    /// slot or silently discard a provider, discount or conflicting time.
    private func opening(_ items: [URLQueryItem]) -> BookingTime? {
        let starts = items.filter { $0.name == "opening" }
        let lengths = items.filter { $0.name == "minutes" }
        let hosts = items.filter { $0.name == "host" }
        // A named opening is only valid with the one service, start and length it offered.
        let hostID: String?
        if hosts.isEmpty {
            hostID = nil
        } else {
            guard items.count == 3, hosts.count == 1, let raw = hosts.first?.value,
                  let host = UUID(uuidString: raw), host.uuidString.lowercased() == raw.lowercased() else { return nil }
            hostID = host.uuidString.lowercased()
        }
        let otherTerms = ["slot", "preferredDay", "coupon", "offer", "source", "start", "end", "duration", "payment_intent"]
        guard !items.contains(where: { otherTerms.contains($0.name) }),
              starts.count == 1, let start = starts.first?.value,
              start.wholeMatch(of: #/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z$/#) != nil,
              let date = StorefrontTime.date(start),
              lengths.count == 1, let raw = lengths.first?.value,
              raw.wholeMatch(of: #/^[0-9]{1,4}$/#) != nil, let minutes = Int(raw), (5...1440).contains(minutes) else { return nil }
        let format = ISO8601DateFormatter()
        if start.contains(".") { format.formatOptions = [.withInternetDateTime, .withFractionalSeconds] }
        guard format.string(from: date) == start else { return nil }
        return .slot(start: date, minutes: minutes, hostID: hostID)
    }

    /// A Crew Day comparison can point at a calendar day. Keep it in the business's
    /// calendar, without interpreting it as a time in the phone's time zone.
    private func bookingTime(_ items: [URLQueryItem], allowDay: Bool) -> BookingTime? {
        if let slot = items.first(where: { $0.name == "slot" }) {
            return StorefrontTime.date(slot.value).map { .slot(start: $0, minutes: nil) }
        }
        let days = items.filter { $0.name == "preferredDay" }
        guard allowDay, days.count == 1, let day = days.first?.value,
              day.wholeMatch(of: #/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/#) != nil else { return nil }
        return .day(day)
    }

    /// Paying a business and booking with one: the web's `/pay/*`, `/book/*` and `/booking/*` pages.
    private func checkoutDestination(_ segments: [String], comps: URLComponents?) -> Destination? {
        let rest = segments.dropFirst().filter { !$0.isEmpty }
        // Back from the payer's bank: the page that started the payment finishes it, in the browser.
        guard let first = rest.first, queryValue("payment_intent", in: comps) == nil else { return nil }
        let second = rest.dropFirst().first
        var coupon: LinkCoupon?
        if let redemption = queryValue("coupon", in: comps).flatMap(UUID.init(uuidString:)),
           let offer = queryValue("offer", in: comps).flatMap(UUID.init(uuidString:)) {
            coupon = LinkCoupon(redemptionId: redemption.uuidString.lowercased(), deliveryId: offer.uuidString.lowercased())
        }
        switch segments.first {
        case "pay":
            if first == "b" { return second.map { .counterPay(username: $0, coupon: coupon) } }
            return .payLink(token: first, coupon: coupon, stopsEmails: queryValue("stop_emails", in: comps) == "1")
        case "book":
            let items = comps?.queryItems ?? []
            if items.contains(where: { $0.name == "opening" || $0.name == "minutes" || $0.name == "host" }) {
                guard rest.count == 2, first != "o", let second, second != "embed",
                      let offer = opening(items) else { return nil }
                return .bookService(slug: first, eventTypeSlug: second, time: offer)
            }
            if first == "o" { return second.map { .bookOnce(token: $0) } }
            // `/book/:slug/embed` is the same page, drawn inside someone's own site.
            guard let second, second != "embed" else { return .bookPage(slug: first) }
            // `/book/:slug/packages/:id`: buying a package has no screen here yet, so it stays on the web.
            if second == "packages", rest.count > 2 { return nil }
            return .bookService(
                slug: first,
                eventTypeSlug: second,
                coupon: coupon,
                time: bookingTime(items, allowDay: rest.count == 2)
            )
        case "booking":
            guard comps?.queryItems?.contains(where: { $0.name == "host" }) != true else { return nil }
            return .manageBooking(token: first)
        default:
            return nil
        }
    }

    /// The group-detail slugs the Place stack understands (mirrors
    /// `PlaceDetailGroup.slug`). Kept in the router so link parsing never
    /// depends on feature code; an unrecognised slug degrades to the dashboard.
    private static let placeDetailSlugs: Set<String> =
        ["today", "your-home", "risk", "block", "money", "civic", "identity"]

    /// `pantopus://place`                       → dashboard (home resolved client-side)
    /// `pantopus://place?id=<homeId>`           → that home's dashboard
    /// `pantopus://place/<homeId>`              → same
    /// `pantopus://place/<homeId>/<slug>`       → a group-detail page
    /// `pantopus://place?id=<homeId>&section=<slug>`
    private func placeDestination(
        url: URL,
        segments: [String],
        idQuery: String?,
        comps: URLComponents?
    ) -> Destination {
        // `place/neighbor-message/:id` is a received message, not a Home id.
        if segments.dropFirst().first == "neighbor-message" {
            guard segments.count == 3, let id = segments.last, UUID(uuidString: id) != nil else { return .unknown(url) }
            return .neighborMessage(messageId: id)
        }
        let pathHomeId = segments.dropFirst().first.flatMap { $0.isEmpty ? nil : $0 }
        let homeId = pathHomeId ?? idQuery.flatMap { $0.isEmpty ? nil : $0 }

        let pathSlug = segments.dropFirst(2).first.flatMap { $0.isEmpty ? nil : $0 }
        let rawSlug = pathSlug ?? queryValue("section", in: comps)
        let slug = rawSlug.flatMap { Self.placeDetailSlugs.contains($0) ? $0 : nil }

        return .place(homeId: homeId, slug: slug)
    }

    private func mailboxDestination(url: URL, segments: [String], idQuery: String?) -> Destination {
        // `pantopus://mailbox/vacation` opens A14.8; `pantopus://mailbox/mailday`
        // opens the A13.16 My Mail Day editor. B1.6 adds the batch-2 mailbox
        // sub-screens (stamps / tasks / translation / unboxing / earn). A bare
        // `mailbox` opens the Mail tab and `mailbox/:mailId` (the server's mail
        // notification link) the letter. Other mailbox paths fall through to
        // `.unknown` until they have routes.
        guard let sub = segments.dropFirst().first else { return .mailbox }
        switch sub {
        case "vacation": return .vacationHold
        case "mailday": return .mailDay
        case "stamps": return .stamps
        case "earn": return .earn
        case "unboxing": return .unboxing(mailId: idQuery)
        case "gig": return packageGigDestination(url: url, idQuery: idQuery)
        case "translation": return .mailTranslation(mailId: idQuery ?? "")
        case "tasks": return mailTaskDestination(url: url, segments: segments)
        case "sent":
            // A sent card's page; Sent itself is a drawer of the Mailbox.
            guard segments.count == 3, UUID(uuidString: segments[2]) != nil else { return .mailbox }
            return .mailSentCard(id: segments[2])
        // Sending a Christmas card: a public card page's "Send this card" and
        // the Christmas card ads, carried through an install by the page's
        // store button. On with Christmas cards; `card_table` isn't needed.
        case "cards" where LaunchFeatures.mailbox && LaunchFeatures.holidayCards && segments.count == 2:
            return .mailCards(design: idValue("design", in: URLComponents(url: url, resolvingAgainstBaseURL: false)))
        default:
            // The web's drawers: an offer is the same one whichever it was opened from.
            if segments.count == 4, ["personal", "home", "business", "earn"].contains(sub), segments[2] == "offers",
               UUID(uuidString: segments[3]) != nil {
                return .mailOffer(deliveryId: segments[3])
            }
            guard segments.count == 2, UUID(uuidString: sub) != nil else { return .unknown(url) }
            return .mailItem(mailId: sub)
        }
    }

    /// `pantopus://mailbox/gig?id=&mode=pre|post` — A17.8 "Ask a Neighbor".
    /// Without a source mail id the package-gig form has nothing to pre-fill,
    /// so the link falls through to `.unknown`.
    private func packageGigDestination(url: URL, idQuery: String?) -> Destination {
        guard let mailId = idQuery, !mailId.isEmpty else { return .unknown(url) }
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let mode = queryValue("mode", in: comps)?.lowercased()
        return .packageGig(mailId: mailId, isPreDelivery: mode == "pre")
    }

    /// `pantopus://mailbox/tasks/:id` — A17.12 mail-derived task detail. The
    /// task id rides as the third path segment.
    private func mailTaskDestination(url: URL, segments: [String]) -> Destination {
        guard let taskId = segments.dropFirst(2).first, !taskId.isEmpty else { return .unknown(url) }
        return .mailTask(taskId: taskId)
    }

    private func authDestination(
        url: URL,
        segments: [String],
        token: String?,
        email: String?
    ) -> Destination {
        switch segments.dropFirst().first ?? "" {
        case "callback":
            // OAuth return — swallowed by `handle(url:)` / PantopusApp.
            .unknown(url)
        case "reset-password", "reset_password":
            resetPasswordDestination(url: url, token: token)
        case "verify-email", "verify_email":
            verifyEmailDestination(url: url, token: token, email: email)
        default:
            .unknown(url)
        }
    }

    private func resetPasswordDestination(url: URL, token: String?) -> Destination {
        guard let token, !token.isEmpty else { return .unknown(url) }
        return .resetPassword(token: token)
    }

    private func verifyEmailDestination(url: URL, token: String?, email: String?) -> Destination {
        guard let token, !token.isEmpty else { return .unknown(url) }
        return .verifyEmail(token: token, email: email)
    }

    /// Pulls a single key out of a `#` fragment of the form `key=v&k2=v2`.
    /// Supabase auth-callback links sometimes ship the access_token /
    /// token_hash / email in the fragment instead of the query string.
    private func fragmentParam(_ fragment: String?, name: String) -> String? {
        guard let fragment, !fragment.isEmpty else { return nil }
        for pair in fragment.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1)
            if parts.count == 2, parts[0] == Substring(name) {
                return String(parts[1])
            }
        }
        return nil
    }
}

// MARK: - First-launch scope

extension DeepLinkRouter.Destination {
    /// False when the destination opens a feature hidden for the first
    /// launch (`LaunchFeatures`). Resolution above stays unchanged; the
    /// consumers (`RootTabView`, the tab roots) drop such a link and the
    /// app stays where it is. A destination serving two cut features needs
    /// both switched on.
    var isAvailableAtLaunch: Bool {
        switch self {
        // Launch cut #1 (Beacon): Beacon Updates and "Your audience".
        case .beacons, .creatorAudienceMembers:
            LaunchFeatures.beacon
        // Launch cuts #1 + #2 (Personas): Beacon/persona profiles and the
        // persona DM inboxes.
        case .beaconProfile, .creatorInbox, .fanInbox:
            LaunchFeatures.beacon && LaunchFeatures.personas
        // Launch cut #2 (Personas): "View as".
        case .viewAs:
            LaunchFeatures.personas
        // A card that is held keeps its page, for its two people alone: they can still confirm it or cancel it.
        case .listingPart(_, .handover(.some)):
            true
        // Launch cut #3 (Marketplace).
        case .listing, .listingPart, .findItem, .homeSearch:
            LaunchFeatures.marketplace
        // Launch cut #4 (Open gigs): `/gigs/new` is the public composer. A
        // task's own detail stays (the lifecycle of a task you are part of).
        case let .gig(id):
            id != "new" || LaunchFeatures.openGigs
        case .gigBids, .gigTalk, .visitRequest, .findWork:
            LaunchFeatures.openGigs
        case let .dealStart(start):
            start.isAboutItems ? LaunchFeatures.marketplace : LaunchFeatures.openGigs
        // One about a task needs the first, one about an item the second.
        case .deal:
            LaunchFeatures.openGigs || LaunchFeatures.marketplace
        // Launch cut #5 (Public scheduling).
        case .bookingDetail, .myBookings, .myPackages, .bookPage, .bookService, .bookOnce, .manageBooking:
            LaunchFeatures.publicScheduling
        // Launch cuts #6 + #4 + #3: the Discover hub rails businesses, open
        // tasks and listings, so it needs all three switched on.
        case .discoverHub:
            LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace
        // Launch cut #7 (Household extras): package unboxing.
        case .unboxing:
            LaunchFeatures.householdExtras
        // Launch cut #8 (Mail extras): letter translations and Earn.
        case .mailTranslation, .earn:
            LaunchFeatures.mailExtras
        default:
            true
        }
    }

    /// A link into the mailbox: received mail, My mail day, vacation hold,
    /// stamps, mail tasks and the mail extras. While Mailbox is off for
    /// launch (`LaunchFeatures.mailbox`) these links and mail pushes land on
    /// the Place stack's "not in the app yet" placeholder instead of being
    /// dropped, and notification lists skip them.
    var opensMailbox: Bool {
        switch self {
        case .vacationHold, .mailDay, .stamps, .mailTask, .mailTranslation, .unboxing, .packageGig, .earn,
             .mailbox, .mailItem, .mailOffer, .mailSentCard, .mailCards:
            true
        default:
            false
        }
    }
}

extension DeepLinkRouter {
    /// First-launch scope: false when a notification or push of `type`
    /// linking to `link` belongs to a feature hidden for the first launch —
    /// its type is a cut family (bids / counters / gig offers, listings,
    /// personas, bookings) or its link opens a hidden destination. Lists
    /// skip such rows. Mirrors Android `DeepLinkRouter.isLaunchAvailable(type, link)`.
    func isLaunchAvailable(notificationType type: String?, link: String?) -> Bool {
        let key = type?.lowercased() ?? ""
        let typeAvailable: Bool = if key.hasPrefix("bid_") || key.hasPrefix("counter_") || key.hasPrefix("gig_offer")
            || key == "first_bid_received" {
            LaunchFeatures.openGigs
        } else if key.hasPrefix("listing") {
            LaunchFeatures.marketplace
        } else if key == "persona" || key.hasPrefix("persona_") {
            // Not `personal*`: those are in-scope personal-context notices.
            LaunchFeatures.beacon && LaunchFeatures.personas
        } else if key.hasPrefix("booking_") {
            LaunchFeatures.publicScheduling
        } else if key.hasPrefix("mail_") || key.hasPrefix("home_mail") {
            // Mailbox: new mail, Mail Day, the mail summary and letters.
            LaunchFeatures.mailbox
        } else {
            true
        }
        guard typeAvailable else { return false }
        guard let path = Self.notificationPath(type: type, link: link), !path.isEmpty,
              let url = URL(string: Self.normalizeIncoming(path)),
              !AuthManager.isOAuthCallback(url) else { return true }
        let destination = resolve(url: url)
        if destination.opensMailbox, !LaunchFeatures.mailbox { return false }
        return destination.isAvailableAtLaunch
    }
}
