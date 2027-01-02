//
//  NeedsYouThing.swift
//  Pantopus
//
//  What Today's "Needs you" shows while `taken_care_of` is on (founder, 2026-12-24): one thing that leads, with at most
//  two buttons, and the rest in the server's order. The app neither sorts nor hides: which one leads, the words and the
//  buttons are all the server's (`docs/product/autopilot-v2/10-first-part-contract.md`, section 3).
//

import SwiftUI

/// One thing waiting on the person.
struct NeedsYouThing: Identifiable, Equatable {
    let id: String
    /// The server's type (`task`, `bill`, …): only for its picture. One this build doesn't know gets a plain one.
    let kind: String
    let title: String
    var subtitle: String?
    /// "By 7:40": when it matters.
    var line: String?
    /// From then on it isn't shown, even from a saved copy.
    var hideAfter: Date?
    /// The heading it stands under on the page of all of them ("Before 8:00").
    var group: String?
    /// One or two.
    var acts: [NeedsYouAct] = []
    /// What a tap on it opens.
    var link: String?
    var task: TaskRef?

    /// Under its title on a row: what it is about, then until when. Two new times for one business differ only in them.
    var rowWords: String? {
        let words = [subtitle, line].compactMap(\.self).filter { !$0.isEmpty }
        return words.isEmpty ? nil : words.joined(separator: "\n")
    }

    /// "New time for Gutter cleaning" opens My bookings, with this booking on top.
    @MainActor
    func wantItsBooking() {
        if kind == "booking_new_time", let id = id.split(separator: ":").last { BookingNewTimeWanted.want(String(id)) }
    }

    /// It can be answered where it stands: a row shows its buttons under it. One button that only opens it is the row itself.
    var hasButtons: Bool {
        guard let first = acts.first else { return false }
        return acts.count > 1 || !first.opens
    }

    /// One of its buttons opens what the row is about ("See the task"). "Change the plan" on a table doesn't.
    var hasOpener: Bool {
        acts.contains { act in
            if case let .open(link) = act.kind { link == self.link } else { false }
        }
    }

    /// It can't wait: closes, or is due, within three hours.
    var isSoon = false
    /// A picture of its own, where its kind doesn't say enough.
    var look: NeedsYouLook?

    /// Its picture.
    @MainActor var picture: NeedsYouLook {
        look ?? .of(kind)
    }

    /// A household task: it opens over Today, and "Coming up at home" leaves it out.
    struct TaskRef: Hashable {
        let homeId: String
        let taskId: String
    }
}

/// A button on a thing. The server names one of these; the app runs the request it already has.
struct NeedsYouAct: Identifiable, Equatable {
    enum Kind: Equatable {
        case open(link: String)
        case markDone(NeedsYouThing.TaskRef)
        case stillComing(planId: String, coming: Bool)
        case showPickupDays
        /// "Not now" to "Your week is ready": it doesn't come back this week.
        case weekNotNow(weekId: String)
        /// "Take Monday" or "Keep Thursday": an answer to the time that is on the screen, and to no other.
        case newTime(bookingId: String, startAt: String, accept: Bool)
        /// "Tell the group": opens the message with its words, and sends nothing itself.
        case tell(PlanTellAsk)
        /// "Take it", "Let it go": an answer about a table a café holds.
        case table(TableMove, requestId: String, change: JSONValue? = nil)
        /// "Keep it": the table stays, though its plan has changed.
        case tableKeep(requestId: String, change: JSONValue)
        /// "Ask somewhere else", with what was wanted.
        case tableElsewhere(at: String?, people: Int?, planId: String?)
    }

    let kind: Kind
    let label: String
    /// "Yes, do it": the filled button.
    var isMain = false

    var id: String {
        label
    }

    /// It only opens something.
    var opens: Bool {
        if case .open = kind { true } else { false }
    }

    /// It tells the server something, so it waits for a connection.
    var sends: Bool {
        switch kind {
        case .markDone, .stillComing, .weekNotNow, .newTime, .table, .tableKeep: true
        case .open, .showPickupDays, .tell, .tableElsewhere: false
        }
    }

    /// For its accessibility identifier, the same on every platform.
    var identifier: String {
        switch kind {
        case .open: "open"
        case .markDone: "done"
        case let .stillComing(_, coming): coming ? "coming" : "notComing"
        case .showPickupDays: "pickupDays"
        case .weekNotNow: "notNow"
        case let .newTime(_, _, accept): accept ? "newTime.yes" : "newTime.no"
        case .tell: "tell"
        case let .table(move, _, _): "table.\(move.rawValue)"
        case .tableKeep: "table.keep"
        case .tableElsewhere: "table.elsewhere"
        }
    }
}

/// What the server says about the person's day.
struct NeedsYouAnswer: Equatable {
    enum Standing: Equatable {
        /// Something waits.
        case items
        /// Every source has answered and nothing waits: only this may say "You're all set".
        case quiet
        /// A source couldn't be read.
        case partial
    }

    struct Words: Equatable {
        let title: String
        let line: String?
        var link: String?
    }

    var standing: Standing
    /// The one that leads, then the others in the server's order.
    var things: [NeedsYouThing]
    /// "2 more, next by 7:40".
    var moreLine: String?
    /// The same with another thing kept first than this answer's: it counts and names what this one leads with, too.
    var moreLineKept: String?
    /// "3 before 8:00. The rest can wait."
    var pageLine: String?
    var quiet: Words?
    /// "Right now": one plan or event soon, only while nothing needs the person.
    var idea: IdeaDTO?
    var problem: Words?
    /// Something waits that only another app opens.
    var elsewhere: String?
    /// "Pantopus is taking care of 3 things".
    var takingCare: String?
    var takingCareCount = 0
    var isPaused = false
    /// "At home", while they are away.
    var away: Words?
    var homeClock: AINeedsYouTodayResponse.HomeClock?
}

// MARK: - From the server

@MainActor
extension NeedsYouThing {
    init(_ item: AINeedsYouTodayItemDTO, groups: [String: String]) {
        id = item.id
        kind = item.type
        title = item.title
        subtitle = item.subtitle
        line = item.line
        hideAfter = AssistantMemoryViewModel.parse(item.hideAfter)
        group = item.group.flatMap { groups[$0] }
        // One this app doesn't know makes way for the next.
        acts = Array((item.actions ?? []).compactMap(NeedsYouAct.init).prefix(2))
        link = item.link
        isSoon = item.group == "soon"
        if item.subject?.type == "task", let taskId = item.subject?.id, let homeId = item.subject?.homeId {
            task = TaskRef(homeId: homeId, taskId: taskId)
        }
    }
}

extension NeedsYouAct {
    /// Nil for a button this app doesn't know, or that lacks what it is sent with: it is left out.
    init?(_ action: AINeedsYouTodayItemDTO.Action) {
        switch action.kind {
        case "open":
            guard let link = action.link else { return nil }
            kind = .open(link: link)
        case "task_done":
            guard let homeId = action.homeId, let taskId = action.taskId else { return nil }
            kind = .markDone(NeedsYouThing.TaskRef(homeId: homeId, taskId: taskId))
        case "still_coming":
            guard let planId = action.planId, let coming = action.coming else { return nil }
            kind = .stillComing(planId: planId, coming: coming)
        case "pickup_days":
            kind = .showPickupDays
        case "week_not_now":
            guard let weekId = action.weekId else { return nil }
            kind = .weekNotNow(weekId: weekId)
        default:
            guard let other = Self.otherKind(of: action) else { return nil }
            kind = other
        }
        label = action.label
        isMain = action.style == "filled"
    }

    /// The buttons about a booking's new time, a plan's group and a café's table (contracts 14 and 15).
    private static func otherKind(of action: AINeedsYouTodayItemDTO.Action) -> Kind? {
        switch action.kind {
        case "booking_new_time_yes", "booking_new_time_no":
            guard let bookingId = action.bookingId, let startAt = action.startAt else { return nil }
            return .newTime(bookingId: bookingId, startAt: startAt, accept: action.kind == "booking_new_time_yes")
        case "plan_tell_open":
            guard let planId = action.planId else { return nil }
            return .tell(PlanTellAsk(planId: planId, about: action.about ?? "weather", requestId: action.requestId))
        case "plan_change":
            guard let planId = action.planId else { return nil }
            return .open(link: PlanChangeAsk(startsAt: action.startsAt, atPlaces: action.place == true).link(planId: planId))
        case "table_ask_again":
            // The table's own page: nobody gives the old table back without having read what becomes of it.
            return action.requestId.map { .open(link: "pantopus://tables/\($0)") }
        case "table_keep":
            guard let id = action.requestId, let change = action.change else { return nil }
            return .tableKeep(requestId: id, change: change)
        case "table_elsewhere":
            return .tableElsewhere(at: action.at, people: action.people, planId: action.planId)
        default:
            guard let move = TableMove(TableActionDTO.Kind(rawValue: action.kind)), let id = action.requestId else { return nil }
            return .table(move, requestId: id, change: action.change)
        }
    }
}

@MainActor
extension NeedsYouAnswer {
    /// Nil when the switch is off for this person: the server then gives the old answer.
    init?(_ response: AINeedsYouTodayResponse) {
        guard response.view == "today" else { return nil }
        let groups = Dictionary(response.groups.map { ($0.key, $0.title) }) { first, _ in first }
        things = ((response.lead.map { [$0] } ?? []) + response.more).map { NeedsYouThing($0, groups: groups) }
        // A state from a newer server: what it sent shows, and nothing claims the day is clear.
        standing = switch response.state {
        case "quiet": .quiet
        case "partial": .partial
        default: .items
        }
        moreLine = response.moreLine
        moreLineKept = response.moreLineKept
        pageLine = response.pageLine
        quiet = response.quiet.map { Words(title: $0.title, line: $0.line) }
        idea = response.state == "quiet" ? response.idea : nil
        problem = response.problem.map { Words(title: $0.title, line: $0.line) }
        elsewhere = response.elsewhere?.line
        takingCare = response.takingCare?.line
        takingCareCount = response.takingCare?.count ?? 0
        isPaused = response.takingCare?.paused ?? false
        away = response.away.map { Words(title: $0.title, line: $0.line, link: $0.link) }
        homeClock = response.homeClock
    }
}

// MARK: - Pictures

/// The picture beside a thing.
struct NeedsYouLook: Equatable {
    let icon: PantopusIcon
    let tint: Color
    let background: Color

    init(_ icon: PantopusIcon, _ tint: Color, _ background: Color) {
        self.icon = icon
        self.tint = tint
        self.background = background
    }

    private static func sky(_ icon: PantopusIcon) -> NeedsYouLook {
        NeedsYouLook(icon, Theme.Color.primaryInk, Theme.Color.primary100)
    }

    private static func home(_ icon: PantopusIcon) -> NeedsYouLook {
        NeedsYouLook(icon, Theme.Color.home, Theme.Color.homeBg)
    }

    private static func business(_ icon: PantopusIcon) -> NeedsYouLook {
        NeedsYouLook(icon, Theme.Color.business, Theme.Color.businessBg)
    }

    private static func amber(_ icon: PantopusIcon) -> NeedsYouLook {
        NeedsYouLook(icon, Theme.Color.warning, Theme.Color.warningBg)
    }

    /// By what it is about: blue for the household's tasks and people, green for pickup days and plans near you.
    static func of(_ kind: String) -> NeedsYouLook {
        if let look = looks[kind] { return look }
        return kind.hasPrefix("dispatch_") ? business(.calendarCheck) : NeedsYouLook(.sparkles, Theme.Color.magicInk, Theme.Color.magicBg)
    }

    /// On "Taken care of": a plan's picture is what the server says of its weather, never what the words say.
    static func of(_ row: AITakenCareRowDTO) -> NeedsYouLook {
        guard ["weekly_plan", "repeating_plan", "plan_weather"].contains(row.kind) else { return of(row.kind) }
        return switch row.weather {
        case "dry": NeedsYouLook(.sun, Theme.Color.warning, Theme.Color.warmAmberBg)
        case "likely": sky(.cloudRain)
        default: sky(.calendar)
        }
    }

    private static let looks: [String: NeedsYouLook] = [
        "business_orders": business(.store),
        "order_help": amber(.receiptText),
        "refund_asked": business(.receiptText),
        "refund_ask": sky(.creditCard),
        "order_return": sky(.package),
        "order_ready": NeedsYouLook(.shoppingBag, Theme.Color.success, Theme.Color.successBg),
        "bill": amber(.receiptText),
        "money_request": amber(.receiptText),
        "quote": sky(.fileText),
        "dispatch_quotes": sky(.fileText),
        "appointment": business(.calendarCheck),
        "booking_new_time": business(.calendarCheck),
        "dispatch_job": business(.calendarCheck),
        "task": sky(.listChecks),
        "pickup_tomorrow": home(.trash),
        "pickup_reminder": home(.trash),
        "mail": NeedsYouLook(.mail, Theme.Color.error, Theme.Color.errorBg),
        "still_coming": sky(.calendarCheck),
        "plan_invite": sky(.calendarCheck),
        "chat_ask": sky(.messageSquare),
        "plan_requests": sky(.users),
        "weekly_plan": sky(.users),
        "repeating_plan": sky(.users),
        "your_week": home(.calendarCheck),
        "home_ask_back": home(.trash),
        "home_ask": home(.trash),
        "home_invite": home(.home),
        "away_ready": home(.home),
        "away_back": home(.home),
        "household_request": home(.home),
        "connection_request": sky(.userPlus),
        "question_answered": sky(.messageSquare),
        "check_back": sky(.clock),
        "plan_alert": home(.flag),
        "plan_weather": sky(.cloudRain),
        "table": business(.store),
        "table_answer": business(.store),
        "table_unfit": amber(.store),
        "table_no": NeedsYouLook(.store, Theme.Color.appTextSecondary, Theme.Color.appHover),
        "table_lost": amber(.users),
        "table_request": business(.store),
        "dispatch_done": NeedsYouLook(.checkCircle, Theme.Color.success, Theme.Color.successBg),
        "dispatch_changed": amber(.alertCircle),
        "dispatch_invite": business(.wrench),
        "deal_work": sky(.wrench),
        "deal_matches": sky(.wrench),
        "deal_bids": sky(.copy),
        "deal_talk": sky(.messageSquare),
        "deal_buy": sky(.search),
        "deal_home": sky(.home),
        "deal_items": sky(.search),
        "deal_sell": sky(.tag),
        "deal_offers": sky(.handCoins),
        "listing_ask": sky(.helpCircle),
        "listing_talk": sky(.messageSquare),
        "offer_outdated": amber(.alertCircle),
        // A receipt doesn't say whether it was a search or a comparison.
        "deal": sky(.sparkles),
        "bid_outdated": amber(.alertCircle),
        "gig_new_time": sky(.calendar)
    ]

    static let off = NeedsYouLook(.pause, Theme.Color.appTextSecondary, Theme.Color.appHover)
    /// A search or comparison that ended: there is nothing to turn on again.
    static let over = NeedsYouLook(.check, Theme.Color.appTextSecondary, Theme.Color.appHover)
}

extension NeedsYouNowModel {
    /// What this app opens, by the contract's names (section 3.4): the server leaves out anything else, so it never
    /// leads. A name whose screens are off for the first launch, or for this person, isn't sent.
    static func opens(homeId: String?) -> [String] {
        let id = "00000000-0000-4000-8000-000000000000"
        let links: [(name: String, link: String)] = [
            ("task", "homes/\(id)/tasks/\(id)"),
            ("home_members", "homes/\(id)/members?tab=requests"),
            ("notifications", "notifications"),
            ("connections", "connections?tab=requests"),
            ("assistant", "assistant?nudge=\(id)"),
            ("post", "posts/\(id)"),
            ("dispatch", "dispatch/\(id)"),
            ("business_dispatch", "business/\(id)/dispatch/\(id)"),
            ("business_orders", "businesses/\(id)/orders"),
            ("order", "order/\(id)"),
            ("invoice", "invoice/\(id)"),
            ("activity", "activity?tab=active"),
            ("table", "tables/\(id)"),
            ("business_tables", "business/\(id)/tables/\(id)"),
            ("mailbox", "mailbox"),
            ("chat", "chat/\(id)")
        ]
        let plans = PlansFlags.shared.plans ? ["plan", "plan_requests", "plan_tell"] : []
        let week = YourWeekFlags.shared.isOn ? ["week"] : []
        // Compare bids, one bid, a task's own page, terms two people discuss, and a deal's page
        // (docs/product/deal-agent/02-pilot-contract.md, section 11, and 05-negotiation-contract.md, section 8).
        let scope = GigScopeFlags.shared.isOn ? ["bids", "bid", "gig", "talk"] : []
        let deals = DealAgentFlags.shared.isOn || ItemDealsFlags.shared.isOn ? ["deal"] : []
        // An item's page and its parts (07-items-contract.md, section 11).
        let items = DealItemsFlags.shared.isOn ? ["listing", "listing_ask", "listing_offers", "listing_talk"] : []
        let linked = links.filter { DeepLinkRouter.shared.canResolve(path: "pantopus://\($0.link)") }.map(\.name)
        // One after the other: as a single sum the compiler gave up on it.
        var kinds: [String] = plans
        kinds += week
        // Also with its switch off: what was paused for a trip is asked about once more.
        kinds += ["away"]
        kinds += scope
        kinds += deals
        kinds += items
        kinds += linked
        if homeId != nil { kinds += ["pickup_days"] }
        return kinds
    }
}
