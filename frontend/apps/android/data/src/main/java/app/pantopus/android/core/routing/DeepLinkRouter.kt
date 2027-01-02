@file:Suppress("PackageNaming")

package app.pantopus.android.core.routing

import android.net.Uri
import app.pantopus.android.core.LaunchFeature
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.crewday.CrewDayVia
import app.pantopus.android.data.auth.OAuthSessionStore
import app.pantopus.android.data.pulse.ReinventedPoint
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.net.URLDecoder

/**
 * Mirrors iOS `Core/Routing/DeepLinkRouter.swift`. The host activity
 * pushes Uri instances in via [handle]; observers collect [pending]
 * and call [consume] when they've routed it.
 *
 * The router accepts `pantopus://…`, `https://pantopus.com/…` and
 * `https://pantopus.app/…`. Resolution is host-agnostic — only the path
 * segments matter — so this needed no change when `pantopus.com` became the
 * verified App Links host; the manifest and assetlinks.json carry that.
 *
 * Full routing table from `docs/07-frontend-mobile-app.md §9`.
 * `Home` (singular) keeps the legacy "go to Hub" semantics; the typed
 * `HomeDetail` / `HomeDashboard` / `HomeMemberRequests` variants
 * cover `/homes/:id/[*]`.
 *
 * Workstream 1.4 — when signed out, content destinations are persisted
 * via [PendingDeepLinkStore] for one-shot post-login replay. OAuth
 * callback, auth reset/verify, and [Destination.Unknown] are never stashed.
 */
// Arrival completion shares this router's account binding and path resolver, and it reads every link shape the
// apps accept, so it stays one large object.
@Suppress("TooManyFunctions", "LargeClass")
object DeepLinkRouter {
    private const val BUSINESS_CONVERSATION_SEGMENTS = 4

    /** The owner-view sections a business link's `?tab=` can name ([Destination.BusinessOwner.section]). */
    private val BUSINESS_OWNER_SECTIONS =
        setOf(
            "payments", "invoices", "legal", "file", "insights", "customers", "mail-offers", "money", "statement", "quotes",
            "catalog", "team", "reviews", "locations", "bookings", "inbox", "pages", "activity",
            "orders", "loyalty", "registers", "crew-days",
        )

    /** A Crew Day's share code (backend/services/crewDay/rules.js, `SHARE_CODE_PATTERN`). */
    private val CREW_DAY_CODE = Regex("[a-hjkmnp-z2-9]{8}")

    /** `businesses/:id/crew-days/d/:dayId`: where the day's id is. */
    private const val CREW_DAY_ID_AT = 4

    /** Other names a link uses for those: the web's tab keys and paths. */
    private val BUSINESS_SECTION_ALIASES = mapOf("mail" to "mail-offers", "mail_offers" to "mail-offers", "settings" to "profile")

    /**
     * How a resolved destination should be handled relative to auth.
     */
    private enum class RoutingKind {
        /** OAuth callback / Unknown — never stash, never park as content. */
        Discard,

        /** Reset / verify / join-invite — auth stack owns these; never persist. */
        AuthOwned,

        /** Content. When signed out, persist for post-login replay. */
        Content,
    }

    /**
     * The group-detail slugs the Place stack understands (mirrors
     * `PlaceDetailGroup.slug`). Kept here so link parsing never depends on
     * UI code; an unrecognised slug degrades to the dashboard.
     */
    private val PLACE_DETAIL_SLUGS =
        setOf("today", "your-home", "risk", "block", "money", "civic", "identity")

    /** `/news/<state>/<city>/<slug>`: a public story page's path has four parts. */
    private const val NEWS_STORY_SEGMENTS = 4

    /** A mail or message id in a notification link (a UUID). */
    private val MAIL_UUID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

    /** An assistant's bag (base64url, at most 1,200 characters), and the name of where a link was found. */
    private val PREFILL = Regex("^[A-Za-z0-9_-]{1,1200}$")
    private val SOURCE = Regex("^[a-z_]{1,40}$")
    private val CENTS = Regex("^[0-9]{1,7}$")

    /** `source=assistant`: a link of Pantopus's own suggestion to order something. */
    const val SUGGESTED = "assistant"

    /** A payment link's token, as the server makes them. */
    private val PAY_LINK_TOKEN = Regex("^[A-Za-z0-9_-]{32,128}$")

    /** Where `business/:id/orders/:orderId` carries the order's id. */
    private const val BUSINESS_ORDER_ID_AT = 3

    /** A POS sign-in's one-time ticket, as the server makes them. */
    private val POS_TICKET = Regex("^[A-Za-z0-9._~-]{8,128}$")

    /** A mailed postcard code as the card's link carries it (`#c=`): 6 to 8 letters and digits. */
    private val POSTCARD_CODE = Regex("^[A-Za-z0-9]{6,8}$")

    sealed interface Destination {
        data object Feed : Destination

        data object Home : Destination

        data object Nearby : Destination

        data object Notifications : Destination

        /** `pantopus://connections?tab=` — a connection request links `tab=requests`, which opens Pending. */
        data class Connections(val tab: String? = null) : Destination

        /** `pantopus://beacons` — A03.2 Beacon Updates feed (`surface=personas`). */
        data object Beacons : Destination

        data object DiscoverHub : Destination

        /** `pantopus://wallet` — A10.10 earnings wallet (distinct from
         *  Settings → Payments; this is the earnings-side surface). */
        data object Wallet : Destination

        data class SupportTrain(val id: String) : Destination

        /**
         * `pantopus://support-trains/:id/manage` — A13.13 organizer
         * surface. Reached from the A10.9 detail screen's dock
         * overflow when the viewer is the organizer, and from
         * back-of-house shortcut links. Distinct from [SupportTrain],
         * which lands on the participant detail (A10.9).
         */
        data class SupportTrainManage(val id: String) : Destination

        data class Post(val id: String) : Destination

        /**
         * An Around you story in the Story Reader (`CONTRACT.md` §3.6): `/app/today/around/<story id>` (notifications,
         * the briefings' "Top local briefs", `pantopus:///app/today/around/<id>`) and a public story page
         * `https://pantopus.com/news/<state>/<city>/<slug>` tapped in the app ([key]: an id or a slug).
         */
        data class AroundStory(val key: String) : Destination

        data class Gig(val id: String) : Destination

        data class Listing(val id: String) : Destination

        data class HomeDetail(val id: String) : Destination

        data class HomeDashboard(val id: String) : Destination

        data class HomeTask(val homeId: String, val taskId: String, val openDueDateEdit: Boolean = false) : Destination

        data class HomeMemberRequests(val id: String) : Destination

        /**
         * `pantopus://homes/:id/members` — the Members list on its default
         * tab (`challenge_window_opened`, `member_moved_out`, and
         * `dashboard?tab=members` from `home_invite_accepted`).
         */
        data class HomeMembers(val id: String) : Destination

        /** `pantopus://homes/:id/owners` — the Owners list (`claim_window_expiring`). */
        data class HomeOwners(val id: String) : Destination

        /**
         * `pantopus://homes/:id/owners/review-claim` — the owner's claim
         * review on Ownership for `tab=ownership`, otherwise Residency.
         */
        data class HomeClaimReview(val id: String, val residency: Boolean = true) : Destination

        /**
         * `pantopus://homes/:id/owners/transfer` — A13.4 Transfer
         * Ownership form. Lands on the populated state; the form owns
         * its own biometric bottom sheet.
         */
        data class HomeOwnersTransfer(val id: String) : Destination

        /**
         * `pantopus://homes/:id/verify-landlord` — opens the A12.5 /
         * A12.6 wizard.
         */
        data class VerifyLandlord(val id: String) : Destination

        /** `pantopus://homes/:id/record` — the Home's record page ("Your home's record"). */
        data class HomeRecord(val id: String) : Destination

        /** `pantopus://homes/:id/claim-owner` — the claim-ownership wizard for this Home (the home record's button). */
        data class ClaimOwnership(val id: String) : Destination

        /** `pantopus://homes/:id/verify-residency` — the address-verification wizard for this Home. */
        data class VerifyResidency(val id: String) : Destination

        /**
         * `pantopus://homes/:id/verify-postcard` — opens the A12.7
         * sibling status screen directly. [code] is the mailed code a scanned card carries in the link's fragment
         * (`#c=K7M4Q2`, FASTVERIFY), filled into the code field; it never goes to a server in the link or to a log.
         */
        data class PostcardVerification(val id: String, val code: String? = null) : Destination {
            override fun toString(): String = "PostcardVerification(id=$id, code=${if (code == null) "none" else "hidden"})"
        }

        data class HomeResidency(val id: String) : Destination

        /**
         * `pantopus://chat/:roomId[?name=…]` — chat thread. `name` is an
         * optional display name for the header; chat push taps carry the
         * sender name there (appended by `NotificationDispatcher`).
         */
        data class Conversation(val id: String, val name: String? = null) : Destination

        /** `tab` from `?tab=work` (e.g. an ask notification opens the asked person's Work tab). */
        data class User(val id: String, val tab: String? = null) : Destination

        /** `pantopus://persona/:handle` or `/@handle` — public Beacon profile. */
        data class BeaconProfile(val handle: String) : Destination

        /** `pantopus://join/:code` — signup invite code (RN `/join/[code]` alias). */
        data class JoinInvite(val code: String) : Destination

        data class Invite(val token: String, val leaseInvitation: Boolean = false) : Destination

        /**
         * `pantopus://auth/reset-password?token=…` — hashed recovery
         * token from the password-reset email. The caller invokes
         * `AuthRepository.resetPassword` on submit.
         */
        data class ResetPassword(val token: String) : Destination

        /**
         * `pantopus://auth/verify-email?token=…&email=…` — hashed Supabase
         * OTP from the verification email. `email` is optional but the
         * link from the resend / signup flow carries it so the surface
         * can render the recipient.
         */
        data class VerifyEmail(val token: String, val email: String?) : Destination

        /**
         * `pantopus://place` — the address dashboard, and the destination
         * every Place-derived push should carry.
         *
         * Both clients auto-land the Home tab on Place, but until now
         * there was no way to *return* to it: once the user swiped back,
         * Place was unreachable until the app relaunched, and every
         * briefing/alert push routed to `/hub` — the secondary surface.
         *
         * [homeId] is optional. Server-sent links always carry it (the
         * briefing already resolves the home to pick a location), so the
         * common path navigates straight to the dashboard. A bare link
         * falls back to the Home tab, whose existing landing resolver
         * picks the user's primary home.
         *
         * [slug] opens a group-detail page directly — one of `today`,
         * `your-home`, `risk`, `block`, `money`, `civic`, `identity`.
         * An unknown slug degrades to the dashboard rather than a dead end.
         */
        data class Place(val homeId: String? = null, val slug: String? = null) : Destination

        /**
         * `pantopus://mailbox/mailday` — the A13.16 My Mail Day editor.
         * Routed via the mailbox stack so Back returns to the mailbox
         * root.
         */
        data object MailDay : Destination

        /**
         * `pantopus://businesses/new` — open the A12.10 Create Business
         * wizard inside the active tab's nav stack.
         */
        data object CreateBusiness : Destination

        /**
         * `pantopus://settings/payments` — A14.6 Settings → Payments
         * (payments-out · Stripe setup · payout routing). Distinct
         * from `pantopus://wallet` (earnings-in). Consumed by the
         * active tab's deep-link router which pushes Settings then
         * forwards into the Payments route.
         */
        data object PaymentsSettings : Destination

        /** `/app/profile/settings`, the website's address of Settings, from a notification. */
        data object AccountSettings : Destination

        /**
         * `pantopus://settings/security` — Settings → Devices & sessions,
         * where security notices ("New sign-in on …") send people. Also
         * reached from `https://pantopus.com/app/settings/security`, the
         * link those notices carry.
         */
        data object SecurityDevices : Destination

        /**
         * `pantopus://settings/notifications` — Settings → Notifications, where the assistant's
         * "Open notification settings" button goes (AI assistant phase 1 link catalog).
         */
        data object NotificationSettings : Destination

        /**
         * `pantopus://settings/memory` — Settings → What Pantopus remembers: a Remember card's Open, the assistant's
         * link and the yearly review notification (AI assistant phase 3 contract §5.7, §12.3).
         */
        data object MemorySettings : Destination

        /** `pantopus://settings/memory/learning`: what Pantopus may learn from (`deal_learning`). */
        data object MemoryLearning : Destination

        /** `pantopus://settings/memory/{id}`: one remembered preference. */
        data class MemoryPreference(val id: String) : Destination

        /**
         * `pantopus://settings/rules` — Settings → What Pantopus does for you: a rule card's Open, the assistant's link
         * and a rule's pause or end notification (AI assistant phase 3 contract §18.5, §12.3).
         */
        data object RulesSettings : Destination

        /** `pantopus://week` and the web's `/app/today/week`: Your week (`your_week`), over Today. */
        data object YourWeek : Destination

        /** `pantopus://tax-appeal[?home=<id>]`: Tax appeal, for a home of theirs or (null) their default one. */
        data class TaxAppeal(val homeId: String? = null) : Destination

        /** Compare bids on a task of theirs (`gig_scope`); off, the task's own page. */
        data class GigBids(val id: String) : Destination

        /** One bid on it. */
        data class GigBid(val id: String, val bidId: String) : Destination

        /** Offers for discussion between two people about it. Whatever the switches say, the server decides who may read it. */
        data class GigTalk(val id: String, val talkId: String) : Destination

        /** `/gigs/requests/:id`: one more visit, asked of a helper in private. */
        data class VisitRequest(val id: String) : Destination

        /** What Pantopus does for them: on one task, while it looks for work or for an item, or with a sale's offers (`deal_agent`). */
        data class Deal(val id: String) : Destination

        /** A search somebody at home shared, for whoever joined it (`deal_household`). */
        data class HomeSearch(val id: String) : Destination

        /** A seller's offers on an item (`deal_items`), or one of them. */
        data class ListingOffers(val id: String, val offerId: String? = null) : Destination

        /** What people want to know about a seller's item; [key] names the question that comes first. */
        data class ListingQuestions(val id: String, val key: String? = null) : Destination

        /** Offers for discussion between two people about an item. */
        data class ListingTalk(val id: String, val talkId: String) : Destination

        /** An item whose buyer's card is held, for its two people alone: they can still cancel it while the Marketplace is hidden. */
        data class ListingHandover(val id: String, val offerId: String) : Destination

        /** "Find it for me". */
        data object FindItem : Destination

        /** "Find work for me". */
        data object FindWork : Destination

        /** `pantopus://deals/new?role=helper&plan=weekend`: "Plan my weekend" (`deal_learning`). */
        data object PlanWeekend : Destination

        /** `pantopus://deals/new?role=…&repeat=1`: the sheet for a `buyer`, a `helper` or a `poster`, with "Repeat this" on. */
        data class RepeatThis(val role: String) : Destination

        /** "Let Pantopus handle it", over a task of theirs. */
        data class HandleIt(val gigId: String) : Destination

        /** "Sell with Pantopus", for a listing of theirs. */
        data class SellWith(val listingId: String) : Destination

        /** `pantopus://taken-care-of/recap`: what was completed in a week or a month; [of] is any day in it. */
        data class DealRecap(val period: String? = null, val of: String? = null) : Destination

        /** `pantopus://away` — home while the person is away (`home_while_away`). */
        data class HomeWhileAway(
            val tripId: String? = null,
        ) : Destination {
            /** Which trip is nobody's business but the person's own. */
            override fun toString(): String = "HomeWhileAway"
        }

        /** `pantopus://tables/:id` — a table asked for at a café (`table_requests`). */
        data class Table(val requestId: String) : Destination

        /** `pantopus://business/:id/tables[/:requestId]` — the same, for the café's team; null: its list. */
        data class BusinessTables(val businessId: String, val requestId: String?) : Destination

        /**
         * A14.8 — `pantopus://mailbox/vacation` opens the Vacation hold
         * screen (scheduling or active variant depending on server state
         * once the persistence layer lands).
         */
        data object VacationHold : Destination

        // ---- B1.6 batch-2 routing seam --------------------------------------
        // Pre-registered for the batch-2 screens (B2–B5). Each resolves to the
        // NotYetAvailableView placeholder today; the screen prompts swap in
        // their real destinations without editing the route files.

        /** `pantopus://mailbox/stamps` — A17.11 Stamps / postage wallet. */
        data object Stamps : Destination

        /** `pantopus://mailbox/tasks/:id` — A17.12 mail-derived task detail. */
        data class MailTask(val taskId: String) : Destination

        /** `pantopus://mailbox/translation?id=` — A17.13 auto-translated mail. */
        data class MailTranslation(val mailId: String) : Destination

        /**
         * `pantopus://mailbox/unboxing` — A17.14 scan-first capture flow. The
         * optional `?id=` seeds the originating mail item when present.
         */
        data class Unboxing(val mailId: String?) : Destination

        /** `pantopus://mailbox/earn` — A10.11 Earn dashboard (Wallet sibling). */
        data object Earn : Destination

        /**
         * `/app/mailbox/:mailId` — the letter a mail notification points at
         * (mail_delivered / mail_claimed / mail_escrow_*), opened in the
         * existing mail item detail.
         */
        data class MailItem(val mailId: String) : Destination

        /**
         * `/app/mailbox/sent/:id` — a card the person sent, on its page over
         * Sent (the holiday_card_claimed / holiday_card_expired notices, and
         * holiday_card_email_failed for one card). Mirrors iOS `mailSentCard`.
         */
        data class MailSentCard(val id: String) : Destination

        /**
         * `/app/mailbox/cards?design=` — the steps of sending a card, with that picture chosen (on with Christmas cards).
         */
        data class SendCard(val design: String?) : Destination

        /**
         * `/cards` — "Send a card", every occasion on one sheet; `/cards/:kind` — that card (`birthday`), from the assistant's
         * buttons (on with Christmas cards). The website's own `/cards` links stay in the browser.
         */
        data class Cards(val slug: String?) : Destination

        /**
         * `/mailbox` — the Mail tab (the Mail Day summary notification); also
         * `/app/mailbox/sent` (holiday_card_email_failed for several cards),
         * since Sent is a drawer of the Mailbox. Mirrors iOS `mailbox`.
         */
        data object Mailbox : Destination

        /** `/app/mailbox/home` — the Mail tab on the Home drawer, where the household's Local Offers and coupons are. */
        data object HomeMail : Destination

        /** `/app/place/neighbor-message/:id` — a received neighbor message. */
        data class NeighborMessage(val messageId: String) : Destination

        /**
         * `pantopus://businesses/:id` — A10.7 Business owner view. The public
         * profile (A10.6) is the singular `pantopus://business/:username`,
         * routed to [BusinessProfile].
         */
        data class BusinessOwner(
            val businessId: String,
            /**
             * One of [BUSINESS_OWNER_SECTIONS], from `/app/businesses/:id/dashboard?tab=` (a payment, invoice, campaign or
             * review notice) or `/app/businesses/:id/<section>`: it opens over the owner view, as the web opens that tab.
             * Mirrors iOS `businessOwnerSection`.
             */
            val section: String? = null,
            /**
             * From the owner's letter: a new mailer of that kind over Mail & Offers (`view=new`), or one catalog item's
             * editor (`item=`).
             */
            val opens: String? = null,
        ) : Destination

        /**
         * `/app/businesses/:id/chat/:roomId` — a conversation in the business's
         * inbox (the `business_message` notice its owner and staff get). Opens
         * the owner view, then the thread acting as the business; never the
         * person's own Messages. Mirrors iOS `businessConversation`.
         */
        data class BusinessConversation(val businessId: String, val roomId: String) : Destination

        /**
         * `pantopus://business/:username` — A10.6 public business profile
         * (singular path). Mirrors iOS `businessProfile`.
         */
        data class BusinessProfile(
            val businessId: String,
            /** `?review=1`, from "How was your visit?" (Wave C): the review sheet comes up over the page. */
            val review: Boolean = false,
            /** `?item=`: one thing it sells, opened on its page (Wave D). */
            val itemId: String? = null,
            /** `?order=1`: its page with the bag open. */
            val openBag: Boolean = false,
            /** `?offer_delivery_id=`: a mail coupon to put on the bag. */
            val offerDeliveryId: String? = null,
            /** `?prefill=`: things an assistant put in a bag, read against the page's own items (Wave 1). */
            val prefill: String? = null,
            /** `?pickup_at=`: the pickup window that came with them. */
            val pickupAt: String? = null,
            /** `?source=`: where the link was found, for the business's own counts and the order's way in. */
            val source: String? = null,
            /** Pantopus suggested ordering here (`source=assistant`): the shop's place it was for, and the price it said. */
            val placeId: String? = null,
            val seenCents: Int? = null,
        ) : Destination {
            val isSuggested: Boolean get() = source == SUGGESTED
        }

        /**
         * `/app/discover?view=map&place=<id>&at=<lat>,<lng>` — a listing's card on the business map
         * (business-discovery-map CONTRACT 6), by the web's own address for it (`lib/doorway.ts`). Where it is may be missing.
         */
        data class BusinessListing(val listingId: String, val point: ReinventedPoint? = null) : Destination

        /** `pantopus://order/:orderId`, `/order/:orderId` — a pickup order's pass, for its buyer (Wave D). */
        data class Order(val orderId: String) : Destination

        /** `pantopus://orders` — the person's pickup orders (Wave D). */
        data object MyOrders : Destination

        /**
         * "Orders, bookings & rewards" (nav simplification spec 2.4): the web's `/app/activity?tab=…` and its old
         * `/app/rewards` and bare `/app/invoices`, opened on [segment] (`active`, `orders`, `bookings`, `receipts`,
         * `rewards`); null lets the screen pick.
         */
        data class ActivityHub(val segment: String? = null) : Destination {
            companion object {
                /** "Every row": Orders & receipts with all its filters (the hub's "All activity"). */
                const val ALL = "all"
            }
        }

        /** `pantopus://business/:id/orders/:orderId` — an order in the business's queue, for its team (Wave D). */
        data class BusinessOrder(val businessId: String, val orderId: String) : Destination

        /**
         * A "What do you need?" request (Track A 2A): `/app/dispatch/:id` (the requester's, or with `?business_id=` a
         * business's) and `/app/businesses/:businessId/dispatch/:id` (a quote request or a job, for the business's team).
         * The server serializes it for whoever asks: its quotes side by side, the request to quote, or the job.
         */
        data class Dispatch(val dispatchId: String, val businessId: String? = null) : Destination

        /**
         * `/crew-day/:code[?via=]`: one street invitation, and who passed the link on, when it is a way the server knows.
         * `/crew-day/visit/:token` is a guest's private link, and stays the web's.
         */
        data class CrewDayInvitation(val code: String, val via: String? = null) : Destination

        /** `/app/crew-days/bookings/:id`: one of the person's own Crew Day visits. */
        data class CrewDayVisit(val bookingId: String) : Destination

        /** `/app/crew-days`: Your Crew Days. */
        data object MyCrewDays : Destination

        /** `/app/crew-days/ask`: asking a crew ([crewId]), or any, for a day. */
        data class AskForCrewDay(val crewId: String? = null) : Destination

        /** `/app/businesses/:id/crew-days/d/:dayId?home=:bookingId`: a day for its crew, and one of its homes over it. */
        data class CrewDayBoard(val businessId: String, val dayId: String, val homeId: String? = null) : Destination

        /** `/app/businesses/:id/crew-days/:groupId`: an old group day from Dispatch, for its crew. */
        data class DispatchCrewDay(val businessId: String, val groupId: String) : Destination

        /**
         * `pantopus://pos-connected?business_id=&provider=&result=&ticket=&code=` — Square's or Shopify's page came back
         * (Wave D). The ticket works once, only for the person who began it, and never goes to a log. Any page can open
         * such a link, so its `message` is not read: the app has its own words for each `code`.
         */
        data class PosConnected(
            val businessId: String,
            val provider: String,
            val connected: Boolean,
            val ticket: String?,
            val code: String?,
        ) : Destination {
            override fun toString(): String = "PosConnected(provider=$provider, connected=$connected)"
        }

        /**
         * C4 — `pantopus://b/:username/:slug` (and
         * `pantopus://business/:username?pageSlug=…`): the public profile with
         * one named custom page opened. RN redirects the short link to
         * `/business/:username?pageSlug=slug`; dropping the slug here would
         * silently land the user on the plain profile. Mirrors iOS
         * `businessPage`.
         */
        data class BusinessPage(val businessId: String, val pageSlug: String) : Destination

        /**
         * `pantopus://businesses/:id/page-editor` — A13.10 Edit Business Page
         * (owner-only). Mirrors iOS `editBusinessPage`.
         */
        data class EditBusinessPage(val businessId: String) : Destination

        /** `/pay/b/:username` — paying a business at its counter; a mail offer's coupon comes along. */
        data class PayCounter(val username: String, val coupon: String? = null, val offer: String? = null) : Destination

        /** `/pay/:token` — a business's payment link. The token opens the payment, so it never goes to a log. */
        data class PayLink(val token: String, val coupon: String? = null, val offer: String? = null) : Destination {
            override fun toString(): String = "PayLink(token=hidden)"
        }

        /** `/claim-receipt?t=` — saves what was paid without an account to the signed-in one. Kept through sign-in. */
        data class ClaimReceipt(val token: String) : Destination {
            override fun toString(): String = "ClaimReceipt(token=hidden)"
        }

        /** `/book/:slug` and `/book/:slug/:service` — a booking page, or straight to one service's times. */
        data class BookPage(
            val slug: String,
            val service: String? = null,
            /** `?slot=`: the start of a time to have picked already (Wave 1). */
            val slot: String? = null,
            val minutes: Int? = null,
            /** Calendar hint only. The picker checks the business's time zone. */
            val preferredDay: String? = null,
            /** Public service host from a named opening, never a team account ID. */
            val openingHost: String? = null,
        ) : Destination

        /** `/book/o/:token` — a booking link made for one person. */
        data class BookOneOff(val token: String) : Destination {
            override fun toString(): String = "BookOneOff(token=hidden)"
        }

        /** `/booking/:token` — a booking's own page, for whoever holds its link. */
        data class ManageBooking(val token: String) : Destination {
            override fun toString(): String = "ManageBooking(token=hidden)"
        }

        /** `pantopus://identity/preview` — A18.5 "View as" identity preview. */
        data object ViewAs : Destination

        /** `pantopus://homes/:id/waiting-room` — A18.4 persistent waiting room. */
        data class WaitingRoom(val homeId: String) : Destination

        /** `/homes/:id/owner-notice?claim=…` — someone confirmed they own this home (`home_owner_waiting`). */
        data class OwnerNotice(val homeId: String, val claimId: String) : Destination

        /** `/app/today` selects the address Today root. */
        data object TodayTab : Destination

        /**
         * `pantopus://hub-today?deliveryId=&kind=morning|evening` — the Hub
         * "Today" briefing opened from a Morning/Evening Briefing push. The
         * notification's metadata carries `briefing_delivery_id` +
         * `briefing_kind`; with an id the screen resolves that stored delivery
         * rather than only the live `/api/hub/today` snapshot. Mirrors RN
         * `resolveNotificationRoute`'s `/hub-today?…` target
         * (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:18`).
         */
        data class HubToday(
            val briefingDeliveryId: String?,
            val kind: String?,
        ) : Destination

        /**
         * `pantopus://profile?tab=receipt` — the profile tab with the Monthly
         * Receipt card auto-expanded, the target RN resolves for a
         * `monthly_receipt` notification
         * (`pantopus/frontend/apps/mobile/src/utils/notificationRouting.ts:29`).
         */
        data object MonthlyReceipt : Destination

        /**
         * Booking notification links (`backend/services/scheduling/bookingNotifyService.js`):
         * `/app/profile/schedule/bookings/:id` and `/app/scheduling/bookings/:id` open the
         * existing host booking detail for the owner a Home- or Business-owned booking names
         * with `?ot=home|business&oid=` ([ownerKind]/[ownerId]; null is personal); the
         * endpoint's own authorization decides what a non-host sees.
         */
        data class BookingDetail(
            val bookingId: String,
            val ownerKind: String? = null,
            val ownerId: String? = null,
        ) : Destination

        /** `/app/scheduling/my-bookings` — the existing customer My bookings list. */
        data object MyBookings : Destination

        /** `/app/scheduling/my-packages` — the session packages this person bought. */
        data object MyPackages : Destination

        /**
         * Invoice notification links: `/app/invoice/:id` (`invoice_received`, `invoice_sent`)
         * and the older `/app/invoices/:id`. They open the existing recipient invoice detail,
         * whose endpoint only returns an invoice addressed to the signed-in user.
         */
        data class InvoiceDetail(val invoiceId: String) : Destination

        /**
         * `/app/audience/inbox/:membershipId` — a fan's persona DM to the
         * creator (`persona_dm_received_creator`). Opens the Creator Inbox; the
         * link names a membership, not a thread.
         */
        data object CreatorInbox : Destination

        /**
         * `/app/audience/membership/:personaId/inbox` — the creator's reply to a
         * fan (`persona_dm_reply_fan`). Opens that persona's fan inbox.
         */
        data class FanInbox(val personaId: String) : Destination

        /**
         * `/app/persona?tab=followers` — `persona_follow_request` and
         * `persona_follow`. Opens "Your audience" (requests and members).
         */
        data object CreatorAudienceMembers : Destination

        /**
         * Nearby Plans: `/plans/:id` opens the plan (J1 to J8, or H9 for its host). Behind the `plans` flag.
         * `?invite=` carries an email or text invitation for the plan to open ([invite]); `?open=` the plan's one link
         * for everyone (Plans for the holidays, contract 6.9), which the person answers as themselves ([open]).
         */
        data class Plan(val id: String, val invite: String? = null, val open: String? = null, val spot: String? = null) : Destination

        /** Nearby Plans: `/plans/:id/requests` opens the host's requests (H10). */
        data class PlanRequests(val id: String) : Destination

        /** Plans for the holidays: `/plans/:id/guests` opens the host's Who's coming (A5), from its two notices. */
        data class PlanGuests(val id: String) : Destination

        /** `/plans/:id/check` (business track B5): the guest's check, C1. */
        data class PlanCheck(val id: String) : Destination

        /** Nearby Plans: `/plans/new` opens the host flow (H1). */
        data object NewPlan : Destination

        /** `/plans/new?agreed=`: the host flow, filled from a time two people agreed on in their chat. */
        data class NewPlanAgreed(
            val messageId: String,
        ) : Destination

        /** `/saved?category=`: everything the person saved, on one kind of it (null: all of it). */
        data class Saved(
            val category: String?,
        ) : Destination

        /** `/plans` opens the Plans tab (Pulse build S3). Behind the `plans` flag. */
        data object PlansTab : Destination

        /**
         * Moments: `/moments` (and `/app/moments`) selects the Moments tab. Behind the `moments` flag; dropped while off.
         */
        data object Moments : Destination

        /**
         * Moments: `/moments/:id` (and `/moment/:id`, the push about a connection's new Moment, contract v3) plays that
         * Moment over the Moments tab. Behind the `moments` flag; dropped while it is off.
         */
        data class Moment(val id: String) : Destination

        /**
         * `pantopus://assistant` opens the assistant thread; `?nudge=<notificationId>` opens it at that brief's or
         * nudge's message (AI assistant phase 2 contract §8.2), and `&conversation=<id>` names the conversation it was
         * added to. Each is null without one, or when it isn't a UUID.
         *
         * The launcher shortcuts add fixed keys only, never anyone's words (phase 3 contract §8.4): `starter`
         * (`catch_up_nearby`: its question is sent), `compose` (`start_plan`, `remind_household`: its words wait in the
         * composer) and `surface` (`plans`, `today`: the thread is about that screen). An unknown key is left out.
         */
        data class Assistant(
            val nudgeId: String? = null,
            val conversationId: String? = null,
            val starter: String? = null,
            val compose: String? = null,
            val surface: String? = null,
        ) : Destination

        data class Unknown(val uri: String) : Destination
    }

    private val _pending = MutableStateFlow<Destination?>(null)
    val pending: StateFlow<Destination?> = _pending.asStateFlow()

    /**
     * True while [pending] came into the app from outside (a link, a push, or one kept through sign-in), not from a tap
     * inside it: a personal one leaves Business Mode first (nav simplification, lead ruling 2026-12-20).
     */
    @Volatile
    var pendingFromOutside: Boolean = false
        private set

    /** True while [pending] was tapped in a chat: its screen opens over the chat, so Back returns there. */
    @Volatile
    var pendingFromChat: Boolean = false
        private set

    /** True while [pending] was tapped on a page Back must return to (Needs you, Taken care of): no tab is changed for it. */
    @Volatile
    var pendingOverPage: Boolean = false
        private set

    /**
     * Set when a signed-out deep link should auto-present Sign-in
     * (auth-owned or deferred content). The signed-out Place launch host
     * observes this and opens the existing auth cover without disrupting
     * the Place funnel.
     */
    private val _prefersLoginPresentation = MutableStateFlow(false)
    val prefersLoginPresentation: StateFlow<Boolean> = _prefersLoginPresentation.asStateFlow()

    /** Counts links parked for after sign-in, so a screen already up (the login form) can re-read what waits. */
    private val _parkedArrivals = MutableStateFlow(0)
    val parkedArrivals: StateFlow<Int> = _parkedArrivals.asStateFlow()

    /**
     * Bound once from [app.pantopus.android.data.auth.AuthRepository] so
     * the object router can classify without Hilt.
     */
    @Volatile
    private var signedInUserIdProvider: () -> String? = { null }

    fun bindSignedInUserIdProvider(provider: () -> String?) {
        signedInUserIdProvider = provider
    }

    /** Nearby Plans' server flag for the signed-in person, bound once from `PlansFeature`. */
    @Volatile
    private var plansEnabledProvider: () -> Boolean = { false }

    fun bindPlansEnabledProvider(provider: () -> Boolean) {
        plansEnabledProvider = provider
    }

    /** The `plans` answer a Plans link acts on, bound once from `PlansFeature` (see [plansAnswer]). */
    @Volatile
    private var plansAnswerProvider: suspend () -> Boolean = { plansEnabledProvider() }

    fun bindPlansAnswerProvider(provider: suspend () -> Boolean) {
        plansAnswerProvider = provider
    }

    /**
     * Whether a Plans link may open now: [plansEnabled], or the server's answer while this device has none kept for
     * the signed-in person (their first sign-in here). Without the wait, a neighbor's plan link that arrives with a
     * new person's first sign-in meets the default "off" and is dropped.
     */
    suspend fun plansAnswer(): Boolean = plansAnswerProvider()

    /** Moments' server flag for the signed-in person, bound once from `MomentsFeature`. */
    @Volatile
    private var momentsEnabledProvider: () -> Boolean = { false }

    fun bindMomentsEnabledProvider(provider: () -> Boolean) {
        momentsEnabledProvider = provider
    }

    /** The `moments` answer a Moment link acts on, bound once from `MomentsFeature` (see [momentsAnswer]). */
    @Volatile
    private var momentsAnswerProvider: suspend () -> Boolean = { momentsEnabledProvider() }

    fun bindMomentsAnswerProvider(provider: suspend () -> Boolean) {
        momentsAnswerProvider = provider
    }

    /** True while Moments is on for the signed-in person. */
    fun momentsEnabled(): Boolean = momentsEnabledProvider()

    /** Whether a Moment link may open now, waiting for the server's answer on a first sign-in here (as [plansAnswer]). */
    suspend fun momentsAnswer(): Boolean = momentsAnswerProvider()

    /**
     * `/plans/:id` with its tokens: an email or text invitation (`invite`), the plan's one link (`open`), or, from the web
     * page's "Open app" (web #4367), a spot someone bought for whoever opens it (`spot`, read as on `/plan-link/:id`, so
     * the page offers the free "I'm in" and never the paid "Join" for it).
     */
    private fun planLink(
        id: String,
        queryPart: String,
    ): Destination.Plan {
        val invite = Paths.queryParam(queryPart, "invite")?.takeIf(Paths::isInviteToken)
        val open = Paths.queryParam(queryPart, "open")?.takeIf(Paths::isInviteToken)
        val spot = Paths.queryParam(queryPart, "spot")?.takeIf(Paths::isInviteToken)
        return Destination.Plan(id, invite = invite, open = open, spot = spot.takeIf { invite == null && open == null })
    }

    /**
     * A pantopus.com address of a plan's one link for everyone (`/plan-link/:id?open=`, `/plans/:id?open=`, contract 6.9):
     * it opens in the app only for someone signed in, who answers it as themselves; signed out it's the web's page,
     * where a guest answers without an account. A `pantopus://` arrival, where the person chose the app, is kept through
     * sign-in instead, as plan links are.
     *
     * A scanned postcard's link (`/app/homes/:id/verify-postcard#c=…`, FASTVERIFY) is the same: signed in, the app opens
     * the code screen with the code filled in; signed out, the web's page asks "Did you ask for this card?" (and offers
     * "This wasn't me"), and the code is never kept on the phone for after sign-in.
     *
     * A public Around you story page (`/news/<state>/<city>/<slug>`, `CONTRACT.md` §3.6) too: signed in, the Story Reader;
     * signed out, the web's public page, which needs no account, instead of the app's sign-in.
     */
    fun opensOnlySignedIn(uri: Uri): Boolean {
        if (!uri.scheme.equals("https", ignoreCase = true)) return false
        return when (val destination = resolve(uri)) {
            is Destination.Plan -> (destination.open ?: destination.spot) != null
            is Destination.PostcardVerification -> destination.code != null
            is Destination.AroundStory -> uri.pathSegments.firstOrNull() == "news"
            // A door hanger's invitation needs no account: signed out, the web's page answers a question or a price.
            is Destination.CrewDayInvitation -> true
            // Signed out, the web takes a payment or a booking without an account.
            else -> isPaymentOrBookingPage(destination)
        }
    }

    /** A page for paying a business or booking one, which the web serves to anyone. */
    private fun isPaymentOrBookingPage(destination: Destination): Boolean =
        destination is Destination.PayCounter || destination is Destination.PayLink || isBookingPage(destination)

    private fun isBookingPage(destination: Destination): Boolean =
        destination is Destination.BookPage || destination is Destination.BookOneOff || destination is Destination.ManageBooking

    /** This build has no screen for [destination], so the web's page serves it: an unknown page, or booking while it is cut. */
    internal fun opensOnWeb(destination: Destination): Boolean =
        destination is Destination.Unknown || (isBookingPage(destination) && !LaunchFeatures.publicScheduling)

    /**
     * A Plans notice whose metadata says `opens: whos_coming` (Plans for the holidays: a guest is in, wants to come, or
     * waits after a move to a home) opens the host's Who's coming, in the notifications list as from its push.
     */
    fun whosComingPath(metadata: Any?): String? {
        val fields = metadata as? Map<*, *> ?: return null
        val planId = (fields["plan_id"] as? String)?.takeIf(String::isNotBlank) ?: return null
        return when (fields["opens"]) {
            "whos_coming" -> "/plans/$planId/guests"
            // Business track B5: a check's notice opens the check (C1).
            "check" -> "/plans/$planId/check"
            else -> null
        }
    }

    /**
     * While the server has the Marketplace closed, a notice about a card that is held for an item goes out as a payment's,
     * to the wallet. It opens what it is about, in the notifications list as from its push.
     */
    fun heldItemPath(
        type: String?,
        link: String?,
        metadata: Any?,
    ): String? {
        if (type != "payment" || link != "/app/wallet") return null
        val fields = metadata as? Map<*, *>
        val (listing, offer) = listOf("listingId", "offerId").map { (fields?.get(it) as? String)?.takeIf(MAIL_UUID::matches) }
        return if (listing != null && offer != null) "/listings/$listing/handover/$offer" else null
    }

    /** True when [destination] is a Plans page. Those open only while the `plans` flag is on. */
    fun isPlansDestination(destination: Destination): Boolean =
        destination is Destination.Plan || destination is Destination.PlanRequests || destination is Destination.PlanGuests ||
            destination is Destination.PlanCheck || destination is Destination.NewPlanAgreed ||
            destination == Destination.NewPlan || destination == Destination.PlansTab

    /** True while Nearby Plans is on for the signed-in person. */
    fun plansEnabled(): Boolean = plansEnabledProvider()

    fun handle(uri: Uri) {
        // Browser OAuth callbacks belong to the in-flight sign-in attempt:
        // `MainActivity.forwardDeepLink` hands them to `OAuthSessionStore`
        // and never reaches here. Guarded anyway so they are never parked as
        // content destinations. Mirrors iOS `DeepLinkRouter.handle(url:)`,
        // which calls the same `AuthManager.isOAuthCallback` predicate.
        if (OAuthSessionStore.isOAuthCallback(uri)) return
        apply(
            destination = resolve(uri),
            persistencePath = Paths.normalized(uri.toString()),
            fromOutside = true,
        )
    }

    /** Bind an action arrival to the server-selected recipient through auth hydration. */
    fun handle(
        path: String,
        expectedUserId: String,
    ) {
        val current = signedInUserIdProvider()
        if (current == null) {
            val normalized = Paths.normalizeIncoming(path)
            if (resolveString(normalized) is Destination.Unknown) return
            val persisted = Paths.normalized(normalized)
            PendingDeepLinkStore.runOffMainIfNeeded {
                if (PendingDeepLinkStore.stash(persisted, expectedUserId)) {
                    _parkedArrivals.value += 1
                    _prefersLoginPresentation.value = true
                }
            }
            return
        }
        if (current == expectedUserId) handleArrival(path)
    }

    /** Receive a payload path through the same resolver as full URL links. */
    fun handle(path: String) = arrive(path, fromOutside = false)

    /** [handle] for a card or a link tapped in a chat: Back from its screen returns to the chat. */
    fun handleFromChat(path: String) = arrive(path, fromOutside = false, fromChat = true)

    /** [handle] for something listed on a page: it opens over that page, a chat too, so Back returns there. */
    fun handleOver(path: String) = arrive(path, fromOutside = false, overPage = true)

    /** Whether [url], a link in a message, is Pantopus's own page of a thing a chat has a card of. */
    fun hasChatCard(url: String): Boolean {
        val page = OWN_PAGE.matchEntire(url) ?: return false
        val destination = resolveString(page.value)
        return isLaunchAvailable(destination) &&
            when (destination) {
                is Destination.Plan, is Destination.Moment, is Destination.Post, is Destination.AroundStory,
                is Destination.BusinessProfile, is Destination.BusinessPage, is Destination.User, is Destination.BeaconProfile,
                is Destination.SupportTrain, is Destination.Gig, is Destination.Listing, is Destination.Order,
                is Destination.BusinessOrder, is Destination.BookingDetail, Destination.MyBookings,
                is Destination.HomeDetail, is Destination.HomeDashboard,
                -> true
                else -> false
            }
    }

    private val OWN_PAGE = Regex("""https://((www|staging)\.)?pantopus\.(com|app)/.*""", RegexOption.IGNORE_CASE)

    /** [handle] for a path that came from outside the app: a push's link, or a link kept through sign-in. */
    fun handleArrival(path: String) = arrive(path, fromOutside = true)

    private fun arrive(
        path: String,
        fromOutside: Boolean,
        fromChat: Boolean = false,
        overPage: Boolean = false,
    ) {
        val normalized = Paths.normalizeIncoming(path)
        if (Paths.isOAuthCallback(normalized)) return
        apply(
            destination = resolveString(normalized),
            persistencePath = Paths.normalized(normalized),
            fromOutside = fromOutside,
            fromChat = fromChat,
            overPage = overPage,
        )
    }

    /** The task id when [path] (a notification link) opens a gig; screens that host the list push it themselves. */
    fun gigIdForLink(path: String): String? {
        val normalized = Paths.normalizeIncoming(path)
        if (Paths.isOAuthCallback(normalized)) return null
        return (resolveString(normalized) as? Destination.Gig)?.id
    }

    /**
     * True when [path] resolves to a destination the app can open (not
     * [Destination.Unknown]). Lets list hosts route a link or fall back to
     * their own placeholder instead of dropping the tap.
     */
    fun canRoute(path: String): Boolean {
        val normalized = Paths.normalizeIncoming(path)
        return !Paths.isOAuthCallback(normalized) && resolveString(normalized) !is Destination.Unknown
    }

    /** [canRoute], and every feature its screen belongs to is in this build. */
    fun opensInApp(path: String): Boolean {
        val normalized = Paths.normalizeIncoming(path)
        return canRoute(path) && isLaunchAvailable(resolveString(normalized))
    }

    /** Whether a link on a business's Home opens something: a page this version doesn't know resolves to that same Home. */
    fun opensBeyondHome(
        path: String,
        businessId: String,
    ): Boolean {
        if (!opensInApp(path)) return false
        val page = resolveString(Paths.normalizeIncoming(path)) as? Destination.BusinessOwner ?: return true
        return page.section != null || !page.businessId.equals(businessId, ignoreCase = true)
    }

    /** Whether [path] is a page of the deal agent's, whatever this build or the person has switched on. */
    fun isDeal(path: String): Boolean =
        when (resolveString(Paths.normalizeIncoming(path))) {
            is Destination.Deal, is Destination.DealRecap, Destination.FindWork, Destination.FindItem,
            is Destination.HandleIt, is Destination.SellWith,
            is Destination.GigBids, is Destination.GigBid, is Destination.GigTalk,
            is Destination.ListingOffers, is Destination.ListingQuestions, is Destination.ListingTalk,
            -> true
            else -> false
        }

    private val dealFeature: Set<LaunchFeature>
        get() = setOf(if (LaunchFeatures.openGigs) LaunchFeature.OPEN_GIGS else LaunchFeature.MARKETPLACE)

    /** The task or the listing a sheet is for, by its id alone. */
    private fun about(queryPart: String): String? = Paths.queryParam(queryPart, "about")?.takeIf { MAIL_UUID.matches(it) }

    /** A listing, or what stands under it: `/offers`, `/offers/:offer`, `/ask`, `/ask/:key`, `/talks/:talk`, `/handover/:offer`. */
    private fun aboutListing(
        id: String,
        segments: List<String>,
    ): Destination {
        val rest = segments.drop(2).filter { it.isNotBlank() }
        val which = rest.getOrNull(1)
        if (rest.size == 2 && rest.first() == "handover" && which != null) return Destination.ListingHandover(id, which)
        if (!LaunchFeatures.marketplace || rest.size > 2) return Destination.Listing(id)
        return when (rest.firstOrNull()) {
            "offers" -> Destination.ListingOffers(id, which)
            "ask" -> Destination.ListingQuestions(id, which)
            "talks" -> if (which == null) Destination.Listing(id) else Destination.ListingTalk(id, which)
            else -> Destination.Listing(id)
        }
    }

    // ---- Launch cut (2026-09-27) --------------------------------------------
    // Features hidden for the first launch (core/LaunchFeatures.kt). The
    // resolver stays pure; consumers ask these before they route.

    /** A sheet for new instructions, by whose they are; with `repeat` or `plan` the one for that. */
    private fun newDeal(
        raw: String,
        query: String,
    ): Destination {
        val role = Paths.queryParam(query, "role")
        val repeats = Paths.queryParam(query, "repeat") == "1"
        return when {
            role == "helper" && Paths.queryParam(query, "plan") == "weekend" -> Destination.PlanWeekend
            repeats && role in setOf("buyer", "helper", "poster") -> Destination.RepeatThis(role.orEmpty())
            role == "helper" -> Destination.FindWork
            role == "buyer" -> Destination.FindItem
            // Over something of theirs that is up already.
            role == "poster" -> about(query)?.let(Destination::HandleIt) ?: Destination.Unknown(raw)
            role == "seller" -> about(query)?.let(Destination::SellWith) ?: Destination.Unknown(raw)
            else -> Destination.Unknown(raw)
        }
    }

    /** What Pantopus remembers, what it may learn from, or one preference; anything else leads to the list. */
    private fun memoryPage(page: String?): Destination =
        when {
            page == "learning" -> Destination.MemoryLearning
            page != null && MAIL_UUID.matches(page) -> Destination.MemoryPreference(page)
            else -> Destination.MemorySettings
        }

    /** The cut features [destination] opens (all must be on); empty when it is in scope. */
    fun launchFeaturesFor(destination: Destination): Set<LaunchFeature> =
        when (destination) {
            Destination.Beacons, Destination.CreatorAudienceMembers -> setOf(LaunchFeature.BEACON)
            // Beacon pages and persona DMs are both Beacon (#1) and persona (#2) surfaces.
            is Destination.BeaconProfile, Destination.CreatorInbox, is Destination.FanInbox ->
                setOf(LaunchFeature.BEACON, LaunchFeature.PERSONAS)
            Destination.ViewAs -> setOf(LaunchFeature.PERSONAS)
            is Destination.Listing, is Destination.ListingOffers, is Destination.ListingQuestions, is Destination.ListingTalk,
            Destination.FindItem, is Destination.SellWith,
            -> setOf(LaunchFeature.MARKETPLACE)
            // `/gigs/new` is the public composer; a gig's detail stays for the task lifecycle.
            is Destination.Gig -> if (destination.id == "new") setOf(LaunchFeature.OPEN_GIGS) else emptySet()
            is Destination.GigBids, is Destination.GigBid, is Destination.GigTalk, Destination.FindWork, Destination.PlanWeekend,
            is Destination.HandleIt, is Destination.VisitRequest,
            ->
                setOf(LaunchFeature.OPEN_GIGS)
            // About a task or about an item: one of the two is enough, and its page says which it is.
            is Destination.Deal, is Destination.DealRecap, is Destination.RepeatThis -> dealFeature
            // The Discover hub (#6) is a rail of open tasks (#4), listings (#3) and posts.
            Destination.DiscoverHub ->
                setOf(LaunchFeature.BUSINESS_DIRECTORY, LaunchFeature.OPEN_GIGS, LaunchFeature.MARKETPLACE)
            is Destination.BookingDetail, Destination.MyBookings, Destination.MyPackages,
            is Destination.BookPage, is Destination.BookOneOff, is Destination.ManageBooking,
            -> setOf(LaunchFeature.PUBLIC_SCHEDULING)
            // Every mailbox page is the Mailbox (#10); some are also a cut of their own.
            is Destination.MailTranslation, Destination.Earn -> setOf(LaunchFeature.MAIL_EXTRAS, LaunchFeature.MAILBOX)
            // Package unboxing is package tracking (#7), as on web.
            is Destination.Unboxing -> setOf(LaunchFeature.HOUSEHOLD_EXTRAS, LaunchFeature.MAILBOX)
            Destination.Mailbox, Destination.HomeMail, is Destination.MailItem, Destination.MailDay, Destination.VacationHold,
            Destination.Stamps,
            is Destination.MailTask, is Destination.MailSentCard, is Destination.SendCard, is Destination.Cards,
            -> setOf(LaunchFeature.MAILBOX)
            // A mailbox page the app has no route for (`/app/mailbox/vault`) is still the Mailbox.
            is Destination.Unknown -> if (isMailboxLink(destination.uri)) setOf(LaunchFeature.MAILBOX) else emptySet()
            else -> emptySet()
        }

    /** True when [raw] opens a mailbox page (`pantopus://mailbox/…`, `https://…/app/mailbox/…`). */
    private fun isMailboxLink(raw: String): Boolean {
        val schemeEnd = raw.indexOf("://")
        val rest = if (schemeEnd >= 0) raw.substring(schemeEnd + 3) else raw
        val parts = rest.substringBefore('?').substringBefore('#').split('/').filter { it.isNotBlank() }
        val web = schemeEnd >= 0 && raw.substring(0, schemeEnd).let { it == "http" || it == "https" }
        val segments = if (web) parts.drop(1) else parts
        return (if (segments.firstOrNull() == "app") segments.drop(1) else segments).firstOrNull() == "mailbox"
    }

    /** False when [destination] opens a feature hidden for the first launch. */
    fun isLaunchAvailable(destination: Destination): Boolean = launchFeaturesFor(destination).all(LaunchFeatures::isEnabled)

    /**
     * Notification types only a cut feature produces, beyond the prefix
     * families below. Mirrors the backend's `LAUNCH_NOTIFICATION_TYPE_FEATURES`
     * (`backend/utils/featureFlags.js`), which already drops them server-side.
     */
    private val LAUNCH_CUT_NOTIFICATION_TYPES: Map<String, Set<LaunchFeature>> =
        mapOf(
            "first_bid_received" to setOf(LaunchFeature.OPEN_GIGS),
            "gig_question" to setOf(LaunchFeature.OPEN_GIGS),
            "gig_question_answered" to setOf(LaunchFeature.OPEN_GIGS),
            "gig_saved_search_match" to setOf(LaunchFeature.OPEN_GIGS),
            "urgent_gig_nearby" to setOf(LaunchFeature.OPEN_GIGS),
            "urgent_task_nearby" to setOf(LaunchFeature.OPEN_GIGS),
            "no_bid_gig_nudge" to setOf(LaunchFeature.OPEN_GIGS),
            "saved_search_match" to setOf(LaunchFeature.MARKETPLACE),
            "address_revealed" to setOf(LaunchFeature.MARKETPLACE),
            "transaction_review_prompt" to setOf(LaunchFeature.MARKETPLACE),
            "bill_reminder" to setOf(LaunchFeature.HOUSEHOLD_EXTRAS),
            "mail_escrow_expired" to setOf(LaunchFeature.MAIL_EXTRAS),
            "mail_escrow_claimed" to setOf(LaunchFeature.MAIL_EXTRAS),
            "mail_claimed" to setOf(LaunchFeature.MAIL_EXTRAS),
            // Someone not on Pantopus joined and has the sender's Christmas card, its 90 days ended, or its email didn't
            // go out after every try (one card's page, or the Mailbox for several).
            "holiday_card_claimed" to setOf(LaunchFeature.MAILBOX, LaunchFeature.HOLIDAY_CARDS),
            "holiday_card_expired" to setOf(LaunchFeature.MAILBOX, LaunchFeature.HOLIDAY_CARDS),
            "holiday_card_email_failed" to setOf(LaunchFeature.MAILBOX, LaunchFeature.HOLIDAY_CARDS),
            // A travelling card reached another town (server switch card_travel): it opens the person's own Sent card.
            "holiday_card_travelled" to setOf(LaunchFeature.MAILBOX, LaunchFeature.HOLIDAY_CARDS),
        )

    /**
     * False when a notification or push of [type] linking to [link] belongs to a
     * feature hidden for the first launch: its link opens one, or its type is a
     * cut family (bids / counters / gig offers, listings, personas, bookings) or
     * a cut-only type the backend lists.
     */
    fun isLaunchAvailable(
        type: String?,
        link: String?,
    ): Boolean {
        val key = type?.lowercase().orEmpty()
        val typeFeatures =
            when {
                key.startsWith("bid_") || key.startsWith("counter_") || key.startsWith("gig_offer") ->
                    setOf(LaunchFeature.OPEN_GIGS)
                key.startsWith("listing") -> setOf(LaunchFeature.MARKETPLACE)
                // Not `personal*`: those are in-scope personal-context notices.
                key == "persona" || key.startsWith("persona_") -> setOf(LaunchFeature.BEACON, LaunchFeature.PERSONAS)
                key.startsWith("booking_") -> setOf(LaunchFeature.PUBLIC_SCHEDULING)
                else -> LAUNCH_CUT_NOTIFICATION_TYPES[key].orEmpty()
            } + mailboxNotificationFeatures(key)
        // Nearby Plans' notifications show only while the `plans` flag is on for this person, and a connection's new
        // Moment only while `moments` is.
        val plansOff = key.startsWith("plan_") && !plansEnabled()
        val momentsOff = key == MOMENT_NEW_TYPE && !momentsEnabled()
        if (plansOff || momentsOff || !typeFeatures.all(LaunchFeatures::isEnabled)) return false
        val path = notificationPath(type, link)?.takeIf { it.isNotBlank() } ?: return true
        val normalized = Paths.normalizeIncoming(path)
        return Paths.isOAuthCallback(normalized) || isLinkAvailable(resolveString(normalized))
    }

    /** [isLaunchAvailable], and for a Plans page also the `plans` flag, for a Moment the `moments` flag. */
    private fun isLinkAvailable(destination: Destination): Boolean =
        (!isPlansDestination(destination) || plansEnabled()) &&
            ((destination !is Destination.Moment && destination != Destination.Moments) || momentsEnabled()) &&
            isLaunchAvailable(destination)

    /** The push about a connection's new Moment (contract v3, "Push and its switch"). */
    const val MOMENT_NEW_TYPE = "moment_new"

    /** Mail notifications (`mail_new`, `mail_summary`, `home_mail_removed` …) come from the Mailbox (#10). */
    private fun mailboxNotificationFeatures(key: String): Set<LaunchFeature> =
        if (key == "mail" || MAILBOX_NOTIFICATION_PREFIXES.any(key::startsWith)) setOf(LaunchFeature.MAILBOX) else emptySet()

    private val MAILBOX_NOTIFICATION_PREFIXES = listOf("mail_", "mailbox", "home_mail")

    fun consume(): Destination? {
        val current = _pending.value
        _pending.value = null
        pendingFromOutside = false
        pendingFromChat = false
        pendingOverPage = false
        return current
    }

    /** Navigation consumed the link; finish it only after load or departure. */
    fun completeArrival(destination: Destination) {
        if (!retainsArrival(destination)) return
        val userId = signedInUserIdProvider() ?: return
        PendingDeepLinkStore.runOffMainIfNeeded {
            PendingDeepLinkStore.completeArrival(userId) {
                val stored = resolveString(it)
                when (destination) {
                    is Destination.Conversation -> stored is Destination.Conversation && stored.id == destination.id
                    is Destination.HomeTask ->
                        stored is Destination.HomeTask && stored.homeId == destination.homeId && stored.taskId == destination.taskId
                    else -> stored == destination
                }
            }
        }
    }

    /** Drop in-memory pending + login prompt (sign-out / invalid). */
    fun clearPending() {
        _pending.value = null
        pendingFromOutside = false
        pendingFromChat = false
        pendingOverPage = false
        _prefersLoginPresentation.value = false
    }

    fun requestLoginPresentation() {
        _prefersLoginPresentation.value = true
    }

    fun acknowledgeLoginPresentation() {
        _prefersLoginPresentation.value = false
    }

    private fun apply(
        destination: Destination,
        persistencePath: String,
        fromOutside: Boolean,
        fromChat: Boolean = false,
        overPage: Boolean = false,
    ) {
        val userId = signedInUserIdProvider()
        when (routingKind(destination)) {
            RoutingKind.Discard -> {
                // Never stash / never treat Unknown (or OAuth, already filtered)
                // as a content destination.
            }
            RoutingKind.AuthOwned -> {
                // Auth stack ([AuthNavHost]) owns reset / verify — park
                // in-memory only; do NOT persist across process death.
                pendingFromOutside = fromOutside
                pendingFromChat = fromChat
                pendingOverPage = overPage
                _pending.value = destination
                if (userId == null) {
                    _prefersLoginPresentation.value = true
                }
            }
            RoutingKind.Content -> {
                // Product choice (documented): RN allows gig/post/listing/
                // invite/business/user public routes signed-out. Native today
                // only shows PlaceLaunchHost while signed out — there is no
                // signed-out content browser — so we still persist these for
                // post-login replay rather than dropping them.
                if (userId != null) {
                    _prefersLoginPresentation.value = false
                    pendingFromOutside = fromOutside
                    pendingFromChat = fromChat
                    pendingOverPage = overPage
                    _pending.value = destination
                    PendingDeepLinkStore.runOffMainIfNeeded {
                        if (retainsArrival(destination)) {
                            PendingDeepLinkStore.stash(persistencePath, expectedUserId = userId)
                        } else {
                            PendingDeepLinkStore.clear()
                        }
                    }
                } else {
                    _pending.value = null
                    PendingDeepLinkStore.runOffMainIfNeeded {
                        PendingDeepLinkStore.stash(persistencePath)
                        _parkedArrivals.value += 1
                        _prefersLoginPresentation.value = true
                    }
                }
            }
        }
    }

    private fun routingKind(destination: Destination): RoutingKind =
        when (destination) {
            is Destination.Unknown -> RoutingKind.Discard
            is Destination.ResetPassword, is Destination.VerifyEmail -> RoutingKind.AuthOwned
            // RN sends a signed-out `/join/:code` straight to the register
            // form with the code pre-filled — it never parks the link for
            // post-login replay, because the code only matters while the
            // account is still being created
            // (`pantopus/frontend/apps/mobile/src/app/_layout.tsx:76`,
            // `src/app/join/[code].tsx:20`). Auth-owned keeps it in memory so
            // [app.pantopus.android.ui.screens.auth.AuthNavHost] can push
            // Sign-up with the code, while a signed-in viewer still gets the
            // token-accept surface from `RootTabScreen`.
            is Destination.JoinInvite -> RoutingKind.AuthOwned
            // Its ticket is for the person signed in now, and is never kept on the phone.
            is Destination.PosConnected -> if (signedInUserIdProvider() == null) RoutingKind.Discard else RoutingKind.Content
            else -> RoutingKind.Content
        }

    /** `/app/mailbox/home` is the Home drawer; `/app/mailbox/home/:mailId` a letter in it. */
    private fun mailDrawer(segments: List<String>): Destination? {
        val letter = segments.getOrNull(2) ?: return Destination.HomeMail
        return Destination.MailItem(letter).takeIf { segments.size == 3 && MAIL_UUID.matches(letter) }
    }

    /**
     * `/pay/b/:username` or `/pay/:token`, with a mail offer's coupon when one came along. A payment email's "Don't send me
     * payment requests" (`stop_emails`) is the web's, which does it.
     */
    private fun payPage(
        segments: List<String>,
        query: String,
    ): Destination? {
        if (Paths.queryParam(query, "stop_emails") != null) return null
        val coupon = Paths.queryParam(query, "coupon")?.takeIf(MAIL_UUID::matches)
        val offer = Paths.queryParam(query, "offer")?.takeIf(MAIL_UUID::matches)
        return when {
            segments.size == 3 && segments[1] == "b" -> Destination.PayCounter(segments[2], coupon, offer)
            segments.size == 2 && PAY_LINK_TOKEN.matches(segments[1]) -> Destination.PayLink(segments[1], coupon, offer)
            else -> null
        }
    }

    /** `/book/:slug[/:service]`, `/book/o/:token` or `/booking/:token`. One carrying a coupon is the web's, which takes it off. */
    private fun bookingPage(
        segments: List<String>,
        query: String,
    ): Destination? {
        val fields =
            runCatching {
                query.split('&').groupBy(
                    { URLDecoder.decode(it.substringBefore('='), "UTF-8") },
                    { URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") },
                )
            }.getOrNull() ?: return null
        if ("opening" in fields || "minutes" in fields || "host" in fields) return waitlistOpening(segments, fields)
        return when {
            Paths.queryParam(query, "coupon") != null -> null
            segments[0] == "booking" -> segments.getOrNull(1)?.takeIf { segments.size == 2 }?.let(Destination::ManageBooking)
            segments.size == 3 && segments[1] == "o" -> Destination.BookOneOff(segments[2])
            segments.size == 2 -> Destination.BookPage(segments[1])
            segments.size == 3 ->
                Destination.BookPage(
                    segments[1],
                    service = segments[2],
                    slot = Paths.queryParam(query, "slot")?.let(::instantText),
                    preferredDay =
                        fields["preferredDay"]?.singleOrNull()?.takeIf {
                            "slot" !in fields && it.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
                        },
                )
            else -> null
        }
    }

    /** Preserve one start and length together. Conflicting terms cannot select an ordinary slot. */
    private fun waitlistOpening(
        segments: List<String>,
        fields: Map<String, List<String>>,
    ): Destination? {
        val servicePage = segments.size == 3 && segments[0] == "book" && segments[1] != "o"
        val otherTerms = listOf("preferredDay", "slot", "coupon", "offer", "source", "start", "end", "duration", "payment_intent")
        if (!servicePage || segments[2] == "embed" || otherTerms.any { it in fields }) return null
        val utc = Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z""")
        val start = fields["opening"]?.singleOrNull()?.takeIf(utc::matches)?.let(::instantText)
        val length = fields["minutes"]?.singleOrNull()?.takeIf { it.matches(Regex("[0-9]{1,4}")) }
        val minutes = length?.toInt()?.takeIf { it in 5..1440 }
        val host = fields["host"]?.singleOrNull()?.takeIf(MAIL_UUID::matches)?.lowercase()
        val invalidHost = "host" in fields && (host == null || fields.size != 3)
        if (start == null || minutes == null || invalidHost) return null
        return Destination.BookPage(segments[1], service = segments[2], slot = start, minutes = minutes, openingHost = host)
    }

    /** A time in a link ("2026-12-20T18:00:00Z", its colons escaped or not), as one spelling; null when it isn't one. */
    private fun instantText(raw: String): String? =
        runCatching {
            val time = java.net.URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8")
            java.time.OffsetDateTime.parse(time).toInstant().toString()
        }.getOrNull()

    /** The owner view, on the section the path ([trailing]) or `?tab=` names. */
    private fun businessSection(
        id: String,
        trailing: String?,
        query: String,
    ): Destination {
        val named = (if (trailing == null || trailing == "dashboard") Paths.queryParam(query, "tab") else trailing)?.lowercase()
        val section = named?.let { BUSINESS_SECTION_ALIASES[it] ?: it }
        if (section == "profile") return Destination.EditBusinessPage(id)
        // `?tab=orders&order=<id>`: the order queue, at that order, as on iOS.
        val order = if (section == "orders") Paths.queryParam(query, "order")?.takeIf(MAIL_UUID::matches) else null
        if (order != null) return Destination.BusinessOrder(id.lowercase(), order.lowercase())
        return Destination.BusinessOwner(id, section?.takeIf { it in BUSINESS_OWNER_SECTIONS }, businessOpens(section, query))
    }

    /** What a business link opens over its section; null for the section alone. */
    private fun businessOpens(
        section: String?,
        query: String,
    ): String? =
        when (section) {
            "mail-offers" ->
                "coupon".takeIf { Paths.queryParam(query, "view") == "new" }
                    ?.let { if (Paths.queryParam(query, "format") == "customer_note") "customer_note" else it }
            "catalog" -> Paths.queryParam(query, "item")?.takeIf { runCatching { java.util.UUID.fromString(it) }.isSuccess }
            "money" -> Paths.queryParam(query, "payment")?.takeIf(MAIL_UUID::matches)?.lowercase()
            else -> null
        }

    /** One order, table or dispatch request of a business, by its id; null for any other page of it. */
    private fun businessThing(
        segments: List<String>,
        query: String,
    ): Destination? =
        businessOrder(segments, query) ?: businessTables(segments) ?: businessDispatch(segments) ?: businessCrewDay(segments, query)
            ?: businessOldCrewDay(segments)

    /** `business(es)/:id/crew-days/d/:dayId[?home=:bookingId]`; null for any other page of a business. */
    private fun businessCrewDay(
        segments: List<String>,
        query: String,
    ): Destination? {
        val businessId = segments.getOrNull(1)?.takeIf(MAIL_UUID::matches)
        val dayId = segments.getOrNull(CREW_DAY_ID_AT)?.takeIf(MAIL_UUID::matches)
        val isDay = segments.size == CREW_DAY_ID_AT + 1 && segments[2] == "crew-days" && segments[CREW_DAY_ID_AT - 1] == "d"
        if (!isDay || businessId == null || dayId == null) return null
        val homeId = Paths.queryParam(query, "home")?.takeIf(MAIL_UUID::matches)?.lowercase()
        return Destination.CrewDayBoard(businessId.lowercase(), dayId.lowercase(), homeId)
    }

    /** `business(es)/:id/crew-days/:groupId`; null for any other page of a business. */
    private fun businessOldCrewDay(segments: List<String>): Destination? {
        if (segments.size != CREW_DAY_ID_AT || segments[2] != "crew-days") return null
        val businessId = segments[1].takeIf(MAIL_UUID::matches) ?: return null
        val groupId = segments[CREW_DAY_ID_AT - 1].takeIf(MAIL_UUID::matches) ?: return null
        return Destination.DispatchCrewDay(businessId.lowercase(), groupId.lowercase())
    }

    /** `/crew-days`, `/crew-days/bookings/:id` and `/crew-days/ask[?crew=:id]`; null for any other. */
    private fun crewDays(
        segments: List<String>,
        query: String,
    ): Destination? {
        val id = segments.getOrNull(2)?.takeIf(MAIL_UUID::matches)?.lowercase()
        return when {
            segments.size == 1 -> Destination.MyCrewDays
            segments.size == 2 && segments[1] == "ask" ->
                Destination.AskForCrewDay(Paths.queryParam(query, "crew")?.takeIf(MAIL_UUID::matches)?.lowercase())
            segments.size == 3 && segments[1] == "bookings" -> id?.let(Destination::CrewDayVisit)
            else -> null
        }
    }

    /** `business(es)/:id/tables[/:requestId]`; null for any other page of a business. */
    private fun businessTables(segments: List<String>): Destination? {
        val businessId = segments.getOrNull(1)?.takeIf(MAIL_UUID::matches) ?: return null
        if (segments.getOrNull(2) != "tables" || segments.size > BUSINESS_ORDER_ID_AT + 1) return null
        val requestId = segments.getOrNull(BUSINESS_ORDER_ID_AT)?.takeIf(MAIL_UUID::matches)?.lowercase()
        return Destination.BusinessTables(businessId.lowercase(), requestId)
    }

    /** `business(es)/:id/orders/:orderId`; null for any other page of a business. */
    private fun businessOrder(
        segments: List<String>,
        query: String,
    ): Destination? {
        val businessId = segments.getOrNull(1)?.takeIf(MAIL_UUID::matches)
        // `…/orders?status=refund_asks`: the orders whose refund was asked for, in an order's place.
        val asks = Paths.queryParam(query, "status")?.takeIf { it == "refund_asks" && segments.size == BUSINESS_ORDER_ID_AT }
        if (asks != null && businessId != null && segments[2] == "orders") return Destination.BusinessOrder(businessId.lowercase(), asks)
        val orderId = segments.getOrNull(BUSINESS_ORDER_ID_AT)?.takeIf(MAIL_UUID::matches)
        val isOrder = segments.size == BUSINESS_ORDER_ID_AT + 1 && segments[2] == "orders"
        return if (isOrder && businessId != null && orderId != null) {
            Destination.BusinessOrder(businessId.lowercase(), orderId.lowercase())
        } else {
            null
        }
    }

    /** `business(es)/:id/dispatch/:dispatchId` (Track A 2A); null for any other page of a business. */
    private fun businessDispatch(segments: List<String>): Destination? {
        val businessId = segments.getOrNull(1)?.takeIf(MAIL_UUID::matches)
        val dispatchId = segments.getOrNull(BUSINESS_ORDER_ID_AT)?.takeIf(MAIL_UUID::matches)
        val isDispatch = segments.size == BUSINESS_ORDER_ID_AT + 1 && segments[2] == "dispatch"
        return if (isDispatch && businessId != null && dispatchId != null) {
            Destination.Dispatch(dispatchId.lowercase(), businessId.lowercase())
        } else {
            null
        }
    }

    /** A listing's card, from `?place=<id>&at=<lat>,<lng>`; null without an id. */
    private fun businessListing(query: String): Destination? {
        val id = Paths.queryParam(query, "place")?.takeIf { it.isNotBlank() && Paths.isSafeSegment(it) } ?: return null
        // A link cut short can end inside a "%2C": then it only says which listing.
        val at = URLDecoder.decode(Paths.queryParam(query, "at")?.takeIf(Paths::isSafeSegment).orEmpty(), "UTF-8").split(",")
        return Destination.BusinessListing(URLDecoder.decode(id, "UTF-8"), ReinventedPoint.from(at.first(), at.getOrNull(1)))
    }

    private fun posConnected(query: String): Destination? {
        val businessId = Paths.queryParam(query, "business_id")?.takeIf(MAIL_UUID::matches) ?: return null
        val provider = Paths.queryParam(query, "provider")?.takeIf { it == "square" || it == "shopify" } ?: return null
        return Destination.PosConnected(
            businessId = businessId.lowercase(),
            provider = provider,
            connected = Paths.queryParam(query, "result") == "connected",
            ticket = Paths.queryParam(query, "ticket")?.takeIf(POS_TICKET::matches),
            code = Paths.queryParam(query, "code")?.takeIf(Paths::isSafeSegment),
        )
    }

    private fun retainsArrival(destination: Destination): Boolean =
        destination is Destination.Post || destination is Destination.Conversation || destination is Destination.HomeTask

    internal fun resolve(uri: Uri): Destination = resolveString(uri.toString())

    /**
     * Pure-string resolver — works on JVM unit tests without
     * Robolectric (`android.net.Uri` is a stub there).
     */
    @Suppress("CyclomaticComplexMethod", "ReturnCount", "LongMethod")
    internal fun resolveString(raw: String): Destination {
        if (raw.isBlank()) return Destination.Unknown(raw)
        val schemeEnd = raw.indexOf("://")
        val scheme: String
        val rest: String
        if (schemeEnd >= 0) {
            scheme = raw.substring(0, schemeEnd)
            rest = raw.substring(schemeEnd + 3)
        } else {
            scheme = ""
            rest = raw
        }
        // Split off the query / fragment so the segment match below sees
        // just the path components.
        val pathPart = rest.substringBefore('?').substringBefore('#')
        val queryPart =
            rest.substringAfter('?', missingDelimiterValue = "")
                .substringBefore('#')
        // Back from the payer's bank: the page that started the payment finishes it, in the browser.
        if (Paths.queryParam(queryPart, "payment_intent") != null) return Destination.Unknown(raw)
        val parts = pathPart.split('/').filter { it.isNotBlank() }
        val rawSegments: List<String> =
            if (scheme == "http" || scheme == "https") {
                if (parts.size <= 1) emptyList() else parts.drop(1)
            } else {
                parts
            }
        val segments = if (rawSegments.firstOrNull() == "app") rawSegments.drop(1) else rawSegments
        if (segments.isEmpty()) return Destination.Unknown(raw)
        // A link's ids go into API paths and nav routes, decoded: one carrying `/` (`%2F`), a `.` or `..` segment
        // (which Retrofit refuses by throwing), a control character or an overlong id would reach another route, so
        // the link resolves to nothing. Mirrors iOS `DeepLinkRouter.isSafeSegment`.
        if (!segments.all(Paths::isSafeSegment)) return Destination.Unknown(raw)
        val first = segments.first()
        if (first.startsWith("@") && first.length > 1) {
            return Destination.BeaconProfile(first.drop(1))
        }
        val tabQuery = Paths.queryParam(queryPart, "tab")
        // Auth deep links carry `token` / `token_hash` (Supabase's two
        // recovery-link param names) and an optional `email`. Auth-callback
        // emails sometimes encode params in the fragment instead of the
        // query string, so parse both.
        val fragmentPart =
            rest.substringAfter('#', missingDelimiterValue = "")
        val tokenQuery =
            Paths.queryParam(queryPart, "token")
                ?: Paths.queryParam(queryPart, "token_hash")
                ?: Paths.queryParam(fragmentPart, "token")
                ?: Paths.queryParam(fragmentPart, "token_hash")
        val emailQuery =
            Paths.queryParam(queryPart, "email") ?: Paths.queryParam(fragmentPart, "email")
        // B1.6 — `?id=` seeds the translation / unboxing mailbox sub-screens.
        val idQuery = Paths.queryParam(queryPart, "id")?.takeIf(Paths::isSafeSegment)

        return when (segments.first()) {
            // `/app/pulse` is the Pulse tab, as `/app/feed` is.
            "feed", "pulse" -> {
                val post = Paths.queryParam(queryPart, "post")?.takeIf(Paths::isSafeSegment)
                when {
                    !post.isNullOrBlank() -> Destination.Post(post)
                    Paths.queryParam(queryPart, "surface") == "personas" -> Destination.Beacons
                    else -> Destination.Feed
                }
            }
            "home" -> Destination.Home
            "nearby" -> if (segments.size == 1) Destination.Nearby else Destination.Unknown(raw)
            "notifications" -> Destination.Notifications
            "cards" ->
                when {
                    // The website's own links go on to the browser: one can carry its sender's words and invite (`?card=&ref=`).
                    scheme.startsWith("http") || segments.size > 2 -> Destination.Unknown(raw)
                    !LaunchFeatures.mailbox || !LaunchFeatures.holidayCards -> Destination.Unknown(raw)
                    else -> Destination.Cards(segments.getOrNull(1)?.takeIf(Paths::isSafeSegment))
                }
            "today" ->
                when {
                    segments.size == 1 -> Destination.TodayTab
                    segments.size == 3 && segments[1] == "around" -> Destination.AroundStory(segments[2])
                    segments.size == 2 && segments[1] == "week" -> Destination.YourWeek
                    else -> Destination.Unknown(raw)
                }
            // Your week: the app's own address. `pantopus.com/week` can be a person's own ([ProfileWebLink]).
            "away" ->
                if (segments.size == 1 && !scheme.startsWith("http")) {
                    Destination.HomeWhileAway(Paths.queryParam(queryPart, "id")?.takeIf { MAIL_UUID.matches(it) })
                } else {
                    Destination.Unknown(raw)
                }
            "tables" ->
                segments.getOrNull(1)?.takeIf { segments.size == 2 && MAIL_UUID.matches(it) }?.let { Destination.Table(it.lowercase()) }
                    ?: Destination.Unknown(raw)
            "week" -> if (segments.size == 1 && !scheme.startsWith("http")) Destination.YourWeek else Destination.Unknown(raw)
            // The app's own address only: the website's page takes a payment's way back, and `/tax-appeal` is its free check.
            "tax-appeal" ->
                if (segments.size == 1 && !scheme.startsWith("http")) {
                    Destination.TaxAppeal(Paths.queryParam(queryPart, "home")?.takeIf { MAIL_UUID.matches(it) })
                } else {
                    Destination.Unknown(raw)
                }
            // The Hub left the apps. Its web addresses open what replaced it: `/app/hub` Your Place (as on the web),
            // `/app/hub/today` the Today tab. `pantopus.com/hub` can be a person's own address ([ProfileWebLink]).
            "hub" ->
                when {
                    scheme.startsWith("http") && rawSegments.first() != "app" -> Destination.Unknown(raw)
                    segments.size == 1 -> Destination.Place()
                    segments.size == 2 && segments[1] == "today" -> Destination.TodayTab
                    else -> Destination.Unknown(raw)
                }
            // A public story page, `/news/<state>/<city>/<slug>` (`statewide` is a state's own city slug).
            "news" -> if (segments.size == NEWS_STORY_SEGMENTS) Destination.AroundStory(segments.last()) else Destination.Unknown(raw)
            "assistant" ->
                if (segments.size == 1) {
                    Destination.Assistant(
                        nudgeId = Paths.queryParam(queryPart, "nudge")?.takeIf(MAIL_UUID::matches),
                        conversationId = Paths.queryParam(queryPart, "conversation")?.takeIf(MAIL_UUID::matches),
                        starter = Paths.queryParam(queryPart, "starter")?.takeIf { it in ASSISTANT_STARTERS },
                        compose = Paths.queryParam(queryPart, "compose")?.takeIf { it in ASSISTANT_COMPOSE },
                        surface = Paths.queryParam(queryPart, "surface")?.takeIf { it in ASSISTANT_SURFACES },
                    )
                } else {
                    Destination.Unknown(raw)
                }
            "hub-today", "hub_today" ->
                // `?deliveryId=` + `?kind=` ride the Morning/Evening Briefing push.
                Destination.HubToday(
                    briefingDeliveryId =
                        Paths.queryParam(queryPart, "deliveryId")
                            ?: Paths.queryParam(queryPart, "briefing_delivery_id"),
                    kind =
                        Paths.queryParam(queryPart, "kind")
                            ?: Paths.queryParam(queryPart, "briefing_kind"),
                )
            "profile" ->
                // `?tab=receipt` is the monthly-receipt push; `schedule/bookings/:id` is the
                // booking lifecycle notification link; `settings` is the website's address of
                // Settings. A bare `pantopus://profile` falls through to Unknown.
                when {
                    tabQuery?.lowercase() == "receipt" -> Destination.MonthlyReceipt
                    segments.drop(1) == listOf("settings") -> Destination.AccountSettings
                    segments.drop(1).dropLast(1) == listOf("schedule", "bookings") ->
                        HomeTaskNotificationRoute.canonicalId(segments.last())
                            ?.let { Destination.BookingDetail(it) } ?: Destination.Unknown(raw)
                    else -> Destination.Unknown(raw)
                }
            "scheduling" ->
                // Host booking links; a Home- or Business-owned booking names its owner with
                // `?ot=home|business&oid=<id>`.
                when {
                    segments.drop(1) == listOf("my-bookings") -> Destination.MyBookings
                    segments.drop(1) == listOf("my-packages") -> Destination.MyPackages
                    segments.drop(1).dropLast(1) == listOf("bookings") ->
                        bookingDetail(
                            segments.last(),
                            Paths.queryParam(queryPart, "ot"),
                            Paths.queryParam(queryPart, "oid"),
                        ) ?: Destination.Unknown(raw)
                    else -> Destination.Unknown(raw)
                }
            "pay" -> payPage(segments, queryPart) ?: Destination.Unknown(raw)
            "claim-receipt" ->
                Paths.queryParam(queryPart, "t")?.takeIf { segments.size == 1 && it.isNotBlank() }?.let(Destination::ClaimReceipt)
                    ?: Destination.Unknown(raw)
            "book", "booking" -> bookingPage(segments, queryPart) ?: Destination.Unknown(raw)
            // Wave D: a pickup order by its id, also at the web's address for someone signed in (`/app/orders/<id>`), as on
            // iPhone. `/order/<receipt token>` is a guest's, and the web's.
            "order", "orders" ->
                if (first == "orders" && segments.size == 1) {
                    Destination.MyOrders
                } else {
                    segments.getOrNull(1)
                        ?.takeIf { segments.size == 2 && MAIL_UUID.matches(it) }
                        ?.let { Destination.Order(it.lowercase()) } ?: Destination.Unknown(raw)
                }
            // Nav simplification: the web's one hub for orders, bookings, receipts and rewards, and its old addresses.
            "activity" -> if (segments.size == 1) Destination.ActivityHub(tabQuery) else Destination.Unknown(raw)
            "rewards" -> if (segments.size == 1) Destination.ActivityHub("rewards") else Destination.Unknown(raw)
            // "What do you need?" (Track A 2A): one of the person's requests, or the job for the business doing it.
            "dispatch" ->
                segments.getOrNull(1)
                    ?.takeIf { segments.size == 2 && MAIL_UUID.matches(it) }
                    ?.let { id ->
                        val business = Paths.queryParam(queryPart, "business_id")?.takeIf(MAIL_UUID::matches)
                        Destination.Dispatch(id.lowercase(), business?.lowercase())
                    } ?: Destination.Unknown(raw)
            "crew-day" ->
                segments.getOrNull(1)
                    ?.takeIf { segments.size == 2 && CREW_DAY_CODE.matches(it) }
                    ?.let { Destination.CrewDayInvitation(it, CrewDayVia.inLink(queryPart)) }
                    ?: Destination.Unknown(raw)
            "crew-days" -> crewDays(segments, queryPart) ?: Destination.Unknown(raw)
            "pos-connected" -> posConnected(queryPart) ?: Destination.Unknown(raw)
            "connections" -> Destination.Connections(Paths.queryParam(queryPart, "tab"))
            "beacons", "beacon-updates", "beacon_updates" -> Destination.Beacons
            "discover-hub", "discover_hub", "discoverhub" -> Destination.DiscoverHub
            // Only a listing's card opens here; the page's other forms stay the web's.
            "discover" -> businessListing(queryPart).takeIf { segments.size == 1 } ?: Destination.Unknown(raw)
            "wallet" -> Destination.Wallet
            "invoice", "invoices" ->
                if (first == "invoices" && segments.size == 1) {
                    // The web's bare `/app/invoices` is "Orders, bookings & rewards" now: its `?tab=`, else its old
                    // `?view=` chip as the web maps it (receipts, upcoming → Active, all and quotes → every row), else Active.
                    Destination.ActivityHub(tabQuery ?: invoicesView(Paths.queryParam(queryPart, "view")) ?: "active")
                } else {
                    HomeTaskNotificationRoute.canonicalId(segments.getOrNull(1))
                        ?.takeIf { segments.size == 2 }
                        ?.let { Destination.InvoiceDetail(it) } ?: Destination.Unknown(raw)
                }
            "support-trains", "support_train" -> {
                val id = segments.getOrNull(1)
                when {
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    // `/support-trains/:id/manage` → A13.13 organizer surface.
                    segments.getOrNull(2) == "manage" -> Destination.SupportTrainManage(id)
                    else -> Destination.SupportTrain(id)
                }
            }
            // Stored Support Train notices used the API-style activities prefix.
            "activities" ->
                segments.getOrNull(2)
                    ?.takeIf { segments.size == 3 && segments[1] == "support-trains" && MAIL_UUID.matches(it) }
                    ?.let { Destination.SupportTrain(it) } ?: Destination.Unknown(raw)
            // `/broadcast/:id` aliases Pulse/persona post detail (RN parity).
            "post", "posts", "broadcast", "broadcasts" -> {
                val id = segments.getOrNull(1)
                if (id.isNullOrBlank()) Destination.Unknown(raw) else Destination.Post(id)
            }
            "gig", "gigs" -> {
                val id = segments.getOrNull(1)
                val bidId = segments.getOrNull(3)
                val isTalk = segments.getOrNull(2) == "talks" && segments.last() == bidId && LaunchFeatures.openGigs
                when {
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    id == "requests" && segments.size == 2 -> Destination.Unknown(raw)
                    id == "requests" -> segments[2].takeIf(MAIL_UUID::matches)?.let(Destination::VisitRequest) ?: Destination.Unknown(raw)
                    isTalk && !bidId.isNullOrBlank() -> Destination.GigTalk(id, bidId)
                    segments.getOrNull(2) != "bids" || !LaunchFeatures.openGigs -> Destination.Gig(id)
                    segments.size == 3 -> Destination.GigBids(id)
                    !bidId.isNullOrBlank() && segments.last() == bidId -> Destination.GigBid(id, bidId)
                    else -> Destination.Gig(id)
                }
            }
            "home-searches" -> {
                val id = segments.getOrNull(1)?.takeIf { segments.size == 2 && MAIL_UUID.matches(it) }
                id?.let { Destination.HomeSearch(it.lowercase()) } ?: Destination.Unknown(raw)
            }
            "taken-care-of" ->
                if (segments.size == 2 && segments[1] == "recap") {
                    Destination.DealRecap(Paths.queryParam(queryPart, "period"), Paths.queryParam(queryPart, "of"))
                } else {
                    Destination.Unknown(raw)
                }
            "deals" -> {
                val id = segments.getOrNull(1)
                when {
                    segments.size != 2 || id.isNullOrBlank() -> Destination.Unknown(raw)
                    id == "find-work" -> Destination.FindWork
                    id == "find-item" -> Destination.FindItem
                    id == "new" -> newDeal(raw, queryPart)
                    MAIL_UUID.matches(id) -> Destination.Deal(id)
                    else -> Destination.Unknown(raw)
                }
            }
            "listing", "listings" -> {
                val id = segments.getOrNull(1)
                if (id.isNullOrBlank()) Destination.Unknown(raw) else aboutListing(id, segments)
            }
            "marketplace" -> {
                // The web listing path `/marketplace/:listingId` (address_revealed).
                val id = HomeTaskNotificationRoute.canonicalId(segments.getOrNull(1))
                if (id == null) Destination.Unknown(raw) else aboutListing(id, segments)
            }
            "audience" -> {
                // Persona DM notifications: `/audience/inbox/:membershipId` and
                // `/audience/membership/:personaId/inbox`.
                val rest = segments.drop(1)
                when {
                    rest.size == 2 && rest[0] == "inbox" -> Destination.CreatorInbox
                    rest.size == 3 && rest[0] == "membership" && rest[2] == "inbox" -> Destination.FanInbox(rest[1])
                    else -> Destination.Unknown(raw)
                }
            }
            "homes" -> {
                val id = segments.getOrNull(1)
                if (id.isNullOrBlank()) return Destination.Unknown(raw)
                val trailing = segments.drop(2)
                if (trailing.firstOrNull() == "residency") {
                    val home = HomeTaskNotificationRoute.canonicalId(id)
                    return if (trailing.size == 1 && home != null) Destination.HomeResidency(home) else Destination.Unknown(raw)
                }
                if (trailing.firstOrNull() == "tasks") {
                    val home = HomeTaskNotificationRoute.canonicalId(id)
                    val task = HomeTaskNotificationRoute.canonicalId(trailing.getOrNull(1))
                    return if (trailing.size == 2 && home != null && task != null) {
                        Destination.HomeTask(home, task, Paths.queryParam(queryPart, "edit") == "due_date")
                    } else {
                        Destination.Unknown(raw)
                    }
                }
                when (trailing.firstOrNull()) {
                    // `?tab=members` names the Members section.
                    "dashboard" ->
                        if (tabQuery == "members") {
                            Destination.HomeMembers(id)
                        } else {
                            Destination.HomeDashboard(id)
                        }
                    "members" ->
                        if (tabQuery == "requests") {
                            Destination.HomeMemberRequests(id)
                        } else {
                            Destination.HomeMembers(id)
                        }
                    "owners" ->
                        when (trailing.getOrNull(1)) {
                            "transfer" -> Destination.HomeOwnersTransfer(id)
                            "review-claim" -> Destination.HomeClaimReview(id, residency = tabQuery != "ownership")
                            null -> Destination.HomeOwners(id)
                            else -> Destination.HomeDetail(id)
                        }
                    // Ownership pushes link the web's evidence page; the app opens the
                    // claim's Waiting Room, which offers both upload and verify-by-mail.
                    // A bare `/homes/:id/claim-owner` (the home record's button) opens the claim wizard.
                    "claim-owner" ->
                        when (trailing.getOrNull(1)) {
                            "evidence" -> Destination.WaitingRoom(id)
                            null -> Destination.ClaimOwnership(id)
                            else -> Destination.HomeDetail(id)
                        }
                    "verify-residency" -> if (trailing.size == 1) Destination.VerifyResidency(id) else Destination.HomeDetail(id)
                    "record" -> if (trailing.size == 1) Destination.HomeRecord(id) else Destination.HomeDetail(id)
                    "verify-landlord", "verify_landlord" -> Destination.VerifyLandlord(id)
                    "verify-postcard", "verify_postcard" ->
                        Destination.PostcardVerification(
                            id,
                            code = Paths.queryParam(fragmentPart, "c")?.takeIf(POSTCARD_CODE::matches)?.uppercase(),
                        )
                    // B1.6 — A18.4 persistent waiting room.
                    "waiting-room", "waiting_room" -> Destination.WaitingRoom(id)
                    // What the people at a home are told while an owner's seven days run (`home_owner_waiting`).
                    "owner-notice" ->
                        Paths
                            .queryParam(queryPart, "claim")
                            ?.takeIf(MAIL_UUID::matches)
                            ?.let { Destination.OwnerNotice(id, it.lowercase()) }
                            ?: Destination.HomeDetail(id)
                    else -> Destination.HomeDetail(id)
                }
            }
            // `/app/landlord/properties/:homeId?tab=requests` (tenant_request).
            // The apps have no landlord requests screen, so the tap opens the
            // Home instead of doing nothing.
            "landlord" -> {
                val id = segments.getOrNull(2)
                if (segments.getOrNull(1) == "properties" && !id.isNullOrBlank()) {
                    Destination.HomeDetail(id)
                } else {
                    Destination.Unknown(raw)
                }
            }
            // Plans for the holidays (contract 6.9): `/plan-link/:id?open=` is the plan's one link for everyone; it opens
            // the plan (claimed for a signed-in person, see [opensOnlySignedIn]). Without `open` it's the web's page.
            "plan-link" -> {
                val id = segments.getOrNull(1)
                val open = Paths.queryParam(queryPart, "open")?.takeIf(Paths::isInviteToken)
                // The holidays' one person pays for the group: `?spot=` is a spot someone bought for whoever opens it.
                val spot = Paths.queryParam(queryPart, "spot")?.takeIf(Paths::isInviteToken)
                val token = open ?: spot
                if (segments.size == 2 && !id.isNullOrBlank() && token != null) {
                    Destination.Plan(id, open = open, spot = spot.takeIf { open == null })
                } else {
                    Destination.Unknown(raw)
                }
            }
            // Moments: bare `/moments` (and `/app/moments`) selects the Moments tab;
            // `/moments/:id` and `/moment/:id` play that Moment (its id is a UUID).
            "moments", "moment" ->
                when {
                    segments.size == 1 && first == "moments" -> Destination.Moments
                    segments.size == 2 ->
                        segments[1]
                            .takeIf { MAIL_UUID.matches(it) }
                            ?.let { Destination.Moment(it.lowercase()) }
                            ?: Destination.Unknown(raw)
                    else -> Destination.Unknown(raw)
                }
            "saved" -> Destination.Saved(Paths.queryParam(queryPart, "category")?.ifBlank { null })
            "plans" -> {
                // Nearby Plans: `/plans/new`, `/plans/:id`, `/plans/:id/requests` (brief section 7) and `/plans/:id/guests`.
                val id = segments.getOrNull(1)
                val trailing = segments.getOrNull(2)
                when {
                    // Bare `/plans`: the Plans tab.
                    segments.size == 1 -> Destination.PlansTab
                    id == "new" && segments.size == 2 ->
                        Paths.queryParam(queryPart, "agreed")?.takeIf { it.isNotBlank() }?.let(Destination::NewPlanAgreed)
                            ?: Destination.NewPlan
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    segments.size == 2 -> planLink(id, queryPart)
                    trailing == "requests" && segments.size == 3 -> Destination.PlanRequests(id)
                    trailing == "guests" && segments.size == 3 -> Destination.PlanGuests(id)
                    trailing == "check" && segments.size == 3 -> Destination.PlanCheck(id)
                    else -> Destination.Unknown(raw)
                }
            }
            "businesses" -> {
                // `pantopus://businesses/new` opens the Create Business wizard.
                // `pantopus://businesses/:id/page-editor` opens the owner-only
                // A13.10 editor. `pantopus://businesses/:id/chat/:roomId` opens
                // a thread of the business inbox. `pantopus://businesses/:id`
                // opens the A10.7 Business owner view. Mirrors iOS
                // `businessesDestination`.
                val id = segments.getOrNull(1)
                val trailing = segments.getOrNull(2)
                val roomId = segments.getOrNull(3)
                when {
                    id == "new" -> Destination.CreateBusiness
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    trailing == "page-editor" || trailing == "page_editor" ->
                        Destination.EditBusinessPage(id)
                    trailing == "chat" && segments.size == BUSINESS_CONVERSATION_SEGMENTS && roomId != null && MAIL_UUID.matches(roomId) ->
                        Destination.BusinessConversation(id, roomId.lowercase())
                    else -> businessThing(segments, queryPart) ?: businessSection(id, trailing, queryPart)
                }
            }
            "business" -> {
                // Singular `business/:username` is the A10.6 public profile.
                // `?pageSlug=` is RN's redirect target for `/b/:username/:slug`.
                val id = segments.getOrNull(1)
                val pageSlug = Paths.queryParam(queryPart, "pageSlug")?.takeIf(Paths::isSafeSegment)
                when {
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    !pageSlug.isNullOrBlank() -> Destination.BusinessPage(id, pageSlug)
                    // The web's owner pages are `/app/business/<id>/insights` and the like, by the business's id.
                    segments.size > 2 && MAIL_UUID.matches(id) ->
                        businessThing(segments, queryPart) ?: businessSection(id, segments[2], queryPart)
                    else -> Destination.BusinessProfile(id)
                }
            }
            "chat", "message", "messages", "conversation" -> {
                val id = segments.getOrNull(1)
                val name =
                    Paths.queryParam(queryPart, "name")?.let { encoded ->
                        runCatching { java.net.URLDecoder.decode(encoded, "UTF-8") }.getOrNull()
                    }
                if (id.isNullOrBlank()) Destination.Unknown(raw) else Destination.Conversation(id, name)
            }
            "user", "users", "u" -> {
                val id = segments.getOrNull(1)
                if (id.isNullOrBlank()) {
                    Destination.Unknown(raw)
                } else {
                    Destination.User(id, tab = tabQuery?.takeIf(String::isNotBlank))
                }
            }
            "b" -> {
                // Public business short link `pantopus://b/:username` and its
                // named-page variant `pantopus://b/:username/:slug`. RN
                // redirects the latter to `/business/:username?pageSlug=slug`,
                // so the slug has to survive the parse (C4).
                val id = segments.getOrNull(1)
                val pageSlug = segments.getOrNull(2)
                when {
                    id.isNullOrBlank() -> Destination.Unknown(raw)
                    !pageSlug.isNullOrBlank() -> Destination.BusinessPage(id, pageSlug)
                    else -> {
                        val source = Paths.queryParam(queryPart, "source")?.takeIf(SOURCE::matches)
                        // Only Pantopus's own suggestion says where and for how much.
                        val suggested = queryPart.takeIf { source == SUGGESTED }.orEmpty()
                        Destination.BusinessProfile(
                            id,
                            review = Paths.queryParam(queryPart, "review") == "1",
                            itemId = Paths.queryParam(queryPart, "item")?.takeIf(MAIL_UUID::matches)?.lowercase(),
                            openBag = Paths.queryParam(queryPart, "order") == "1" || Paths.queryParam(queryPart, "bag") == "1",
                            offerDeliveryId =
                                Paths.queryParam(queryPart, "offer_delivery_id")?.takeIf(MAIL_UUID::matches)?.lowercase(),
                            prefill = Paths.queryParam(queryPart, "prefill")?.takeIf(PREFILL::matches),
                            pickupAt = Paths.queryParam(queryPart, "pickup_at")?.let(::instantText),
                            source = source,
                            placeId = Paths.queryParam(suggested, "location")?.takeIf(MAIL_UUID::matches)?.lowercase(),
                            seenCents = Paths.queryParam(suggested, "seen")?.takeIf(CENTS::matches)?.toInt(),
                        )
                    }
                }
            }
            "persona" -> {
                val handle = segments.getOrNull(1)
                when {
                    !handle.isNullOrBlank() -> Destination.BeaconProfile(handle)
                    // `/app/persona?tab=followers` — follow and follow-request notifications.
                    tabQuery?.lowercase() == "followers" -> Destination.CreatorAudienceMembers
                    else -> Destination.Unknown(raw)
                }
            }
            "join" -> {
                val code = segments.getOrNull(1)
                if (code.isNullOrBlank()) Destination.Unknown(raw) else Destination.JoinInvite(code)
            }
            "invite" -> {
                val token = segments.getOrNull(1)
                if (token == "seat") {
                    // Business share links carry the token in the query; "seat" is the invitation kind, not the token.
                    if (segments.size == 2 && !tokenQuery.isNullOrEmpty()) {
                        Destination.Invite(tokenQuery)
                    } else {
                        Destination.Unknown(raw)
                    }
                } else if (token == "lease") {
                    val proof = segments.getOrNull(2)
                    if (segments.size == 3 && proof?.matches(Regex("[a-fA-F0-9]{64}")) == true) {
                        Destination.Invite(proof, leaseInvitation = true)
                    } else {
                        Destination.Unknown(raw)
                    }
                } else {
                    if (token.isNullOrBlank()) Destination.Unknown(raw) else Destination.Invite(token)
                }
            }
            "place" -> {
                // `place/neighbor-message/:id` is a received message, not a Home id.
                if (segments.getOrNull(1) == "neighbor-message") {
                    val messageId = segments.getOrNull(2)
                    return if (segments.size == 3 && messageId != null && MAIL_UUID.matches(messageId)) {
                        Destination.NeighborMessage(messageId)
                    } else {
                        Destination.Unknown(raw)
                    }
                }
                // `pantopus://place`                      → dashboard (home resolved client-side)
                // `pantopus://place?id=<homeId>`          → that home's dashboard
                // `pantopus://place/<homeId>`             → same
                // `pantopus://place/<homeId>/<slug>`      → a group-detail page
                // `pantopus://place?id=<homeId>&section=<slug>`
                val homeId = segments.getOrNull(1)?.takeIf { it.isNotBlank() } ?: idQuery
                val slug =
                    segments.getOrNull(2)?.takeIf { it.isNotBlank() }
                        ?: Paths.queryParam(queryPart, "section")
                Destination.Place(
                    homeId = homeId?.takeIf { it.isNotBlank() },
                    slug = slug?.takeIf { it.isNotBlank() && PLACE_DETAIL_SLUGS.contains(it) },
                )
            }
            "mailbox" -> {
                // `pantopus://mailbox/vacation` opens A14.8;
                // `pantopus://mailbox/mailday` opens the A13.16 My Mail Day
                // editor. B1.6 adds the batch-2 mailbox sub-screens. A bare
                // `mailbox` opens the Mail tab and `mailbox/:mailId` (the server's
                // mail notification link) the letter. Other mailbox paths fall
                // through to Unknown until they have routes.
                when (val sub = segments.getOrNull(1)) {
                    null -> Destination.Mailbox
                    // The web's home drawer, where a person's coupons are, and a letter in it.
                    "home" -> mailDrawer(segments) ?: Destination.Unknown(raw)
                    "vacation" -> Destination.VacationHold
                    "mailday" -> Destination.MailDay
                    "stamps" -> Destination.Stamps
                    "earn" -> Destination.Earn
                    "unboxing" -> Destination.Unboxing(idQuery)
                    "translation" -> Destination.MailTranslation(idQuery ?: "")
                    "tasks" -> {
                        val taskId = segments.getOrNull(2)
                        if (taskId.isNullOrBlank()) Destination.Unknown(raw) else Destination.MailTask(taskId)
                    }
                    // Sending a Christmas card: "Send this card to someone" on a public card page and the Christmas card
                    // ads, carried through an install by the page's store button. On with Christmas cards (no card_table).
                    "cards" ->
                        if (LaunchFeatures.mailbox && LaunchFeatures.holidayCards) {
                            Destination.SendCard(Paths.queryParam(queryPart, "design")?.takeIf(Paths::isSafeSegment))
                        } else {
                            Destination.Unknown(raw)
                        }
                    // A sent card's page; Sent itself is a drawer of the Mailbox.
                    "sent" -> {
                        val id = segments.getOrNull(2)
                        if (segments.size == 3 && id != null && MAIL_UUID.matches(id)) Destination.MailSentCard(id) else Destination.Mailbox
                    }
                    else ->
                        if (segments.size == 2 && MAIL_UUID.matches(sub)) Destination.MailItem(sub) else Destination.Unknown(raw)
                }
            }
            "identity" ->
                // `pantopus://identity/preview` — A18.5 "View as" preview.
                if (segments.getOrNull(1) == "preview") Destination.ViewAs else Destination.Unknown(raw)
            "auth" -> {
                when (segments.getOrNull(1)) {
                    "callback" -> Destination.Unknown(raw)
                    "reset-password", "reset_password" ->
                        if (tokenQuery.isNullOrEmpty()) {
                            Destination.Unknown(raw)
                        } else {
                            Destination.ResetPassword(tokenQuery)
                        }
                    "verify-email", "verify_email" ->
                        if (tokenQuery.isNullOrEmpty()) {
                            Destination.Unknown(raw)
                        } else {
                            Destination.VerifyEmail(token = tokenQuery, email = emailQuery)
                        }
                    else -> Destination.Unknown(raw)
                }
            }
            // Tolerate the bare `/reset-password?token=…` / `/verify-email?token=…`
            // shape that the backend's older recovery template emits (no
            // `/auth/` prefix).
            "reset-password", "reset_password" ->
                if (tokenQuery.isNullOrEmpty()) {
                    Destination.Unknown(raw)
                } else {
                    Destination.ResetPassword(tokenQuery)
                }
            "verify-email", "verify_email" ->
                if (tokenQuery.isNullOrEmpty()) {
                    Destination.Unknown(raw)
                } else {
                    Destination.VerifyEmail(token = tokenQuery, email = emailQuery)
                }
            "settings" ->
                // `pantopus://settings/payments` — A14.6,
                // `pantopus://settings/security` — Devices & sessions,
                // `pantopus://settings/notifications`,
                // `pantopus://settings/memory` and
                // `pantopus://settings/rules`. Other settings
                // sub-routes aren't deep-linkable yet; the bare host
                // `pantopus://settings` falls through to `.Unknown`.
                when (segments.getOrNull(1)) {
                    "payments" -> Destination.PaymentsSettings
                    "security" -> Destination.SecurityDevices
                    "notifications" -> Destination.NotificationSettings
                    "memory" -> memoryPage(segments.getOrNull(2))
                    "rules" -> Destination.RulesSettings
                    else -> Destination.Unknown(raw)
                }
            else -> Destination.Unknown(raw)
        }
    }

    /**
     * A host booking link's detail destination: no `ot` is the personal pillar;
     * `home` / `business` need a UUID `oid`. Anything else stays unrouted.
     */
    private fun bookingDetail(
        rawId: String?,
        ownerKind: String?,
        ownerId: String?,
    ): Destination.BookingDetail? {
        val bookingId = HomeTaskNotificationRoute.canonicalId(rawId) ?: return null
        if (ownerKind == null) return Destination.BookingDetail(bookingId)
        val owner = HomeTaskNotificationRoute.canonicalId(ownerId)?.takeIf { ownerKind == "home" || ownerKind == "business" }
        return owner?.let { Destination.BookingDetail(bookingId, ownerKind, it) }
    }

    /** `pantopus://assistant?starter=`: the questions a link may send, by fixed key (AI assistant phase 3 §8.4). */
    val ASSISTANT_STARTERS = setOf("catch_up_nearby")

    /** `pantopus://assistant?compose=`: the words a link may put in the composer, by fixed key. */
    val ASSISTANT_COMPOSE = setOf("start_plan", "remind_household")

    /** `pantopus://assistant?surface=`: the screens a link may say the thread is about. */
    val ASSISTANT_SURFACES = setOf("plans", "today")

    /** Briefs and nudges: the notification types the assistant sends first (AI assistant phase 2 contract §3.2). */
    private val ASSISTANT_NOTIFICATION_TYPES = setOf("assistant_brief", "assistant_nudge")
    private const val ASSISTANT_BRIEF_TYPE = "assistant_brief"
    private const val TODAY_LINK = "pantopus://today"

    /**
     * A brief or nudge (a push or a notification row) opens the assistant at its message, whatever its stored link
     * says (AI assistant phase 2 contract §8.3): `pantopus://assistant?nudge=<notificationId>`, with
     * `&conversation=<id>` when the notification names the conversation it was added to. Null for other types. The
     * one exception: a morning brief with no action cards links to Today (`pantopus://today`, 2026-12-04), and opens
     * the Today tab, where the long brief is.
     */
    fun assistantNotificationPath(
        type: String?,
        notificationId: String?,
        link: String?,
        conversationId: String? = null,
    ): String? {
        if (type?.lowercase() !in ASSISTANT_NOTIFICATION_TYPES) return null
        val resolved = link?.let { resolveString(Paths.normalizeIncoming(it)) }
        if (type.equals(ASSISTANT_BRIEF_TYPE, ignoreCase = true) && resolved == Destination.TodayTab) return TODAY_LINK
        val linked = resolved as? Destination.Assistant
        val nudgeId = notificationId?.takeIf(MAIL_UUID::matches) ?: linked?.nudgeId
        val conversation = conversationId?.takeIf(MAIL_UUID::matches) ?: linked?.conversationId
        val query = listOfNotNull(nudgeId?.let { "nudge=$it" }, conversation?.let { "conversation=$it" }).joinToString("&")
        return if (query.isEmpty()) "pantopus://assistant" else "pantopus://assistant?$query"
    }

    /**
     * Server notification links are web paths. The `new_follower` and
     * `connection_accepted` links are the web's canonical profile URL
     * `/<username>`, which has no native route (unknown paths are deliberately
     * discarded); rewrite just those types to the native short profile form
     * `/u/<username>`.
     */
    fun notificationPath(
        type: String?,
        link: String?,
    ): String? {
        if ((type != "new_follower" && type != "connection_accepted") || link == null) return link
        val trimmed = link.removePrefix("/")
        val single = trimmed.isNotEmpty() && !trimmed.contains('/') && !trimmed.contains('?') && !trimmed.startsWith("@")
        return if (single) "/u/$trimmed" else link
    }

    /**
     * Pure string plumbing for incoming links. Nothing here touches
     * `android.net.Uri`, so notification payloads (which arrive as raw
     * paths) and the JVM unit tests share the same code without
     * Robolectric.
     */
    private object Paths {
        private const val SCHEME_SEPARATOR = "://"

        /** The longest id a link may carry: UUIDs are 36 characters, invite and booking tokens 64. */
        private const val MAX_SEGMENT_LENGTH = 128

        /** A Plans invitation token: 32 random bytes in base64url. */
        private const val INVITE_TOKEN_LENGTH = 43
        private const val BASE64URL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

        /** Whether [segment] (raw, still percent-encoded), once decoded into an API path, stays one segment of its route. */
        fun isSafeSegment(segment: String): Boolean {
            val decoded = runCatching { URLDecoder.decode(segment, "UTF-8") }.getOrNull() ?: return false
            return decoded.length <= MAX_SEGMENT_LENGTH && decoded != "." && decoded != ".." &&
                '/' !in decoded && '\\' !in decoded && decoded.none(Char::isISOControl)
        }

        /**
         * String-shaped sibling of [OAuthSessionStore.isOAuthCallback], for the
         * path-style links that arrive from notification payloads (where there is
         * no `Uri` to parse and unit tests run without Robolectric).
         */
        fun isOAuthCallback(raw: String): Boolean {
            val pathPart =
                raw.substringAfter(SCHEME_SEPARATOR, missingDelimiterValue = raw)
                    .substringBefore('?')
                    .substringBefore('#')
            val parts = pathPart.split('/').filter { it.isNotBlank() }
            return parts.size >= 2 &&
                parts[0].equals("auth", ignoreCase = true) &&
                parts[1].equals("callback", ignoreCase = true)
        }

        fun normalizeIncoming(path: String): String =
            when {
                path.startsWith("pantopus://") || path.startsWith("http") -> path
                path.startsWith("/") -> "pantopus://" + path.drop(1)
                else -> "pantopus://$path"
            }

        /**
         * Collapse `https://pantopus.app/…` into a stable `pantopus://…` form
         * so replay goes through the same resolver.
         */
        fun normalized(raw: String): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return trimmed
            val schemeEnd = trimmed.indexOf(SCHEME_SEPARATOR)
            if (schemeEnd < 0) return normalizeIncoming(trimmed)
            val scheme = trimmed.substring(0, schemeEnd)
            if (scheme != "http" && scheme != "https") return trimmed
            val rest = trimmed.substring(schemeEnd + SCHEME_SEPARATOR.length)
            val pathAndQuery = rest.substringAfter('/', missingDelimiterValue = "")
            return "pantopus://$pathAndQuery"
        }

        /** A Plans invitation's token as it rides in `?invite=`: 43 base64url characters (planInvites.js). */
        fun isInviteToken(value: String): Boolean = value.length == INVITE_TOKEN_LENGTH && value.all { it in BASE64URL_CHARS }

        fun queryParam(
            query: String,
            key: String,
        ): String? {
            if (query.isBlank()) return null
            for (pair in query.split('&')) {
                val eq = pair.indexOf('=')
                if (eq < 0) continue
                val k = pair.substring(0, eq)
                if (k == key) return pair.substring(eq + 1)
            }
            return null
        }
    }
}

/** The web's old `/app/invoices?view=` chips, as the web maps them onto the hub (ux-web, legacy-links W1a). */
private fun invoicesView(view: String?): String? =
    when (view?.lowercase()) {
        "receipts" -> "receipts"
        "upcoming" -> "active"
        "all", "quotes" -> DeepLinkRouter.Destination.ActivityHub.ALL
        else -> null
    }
