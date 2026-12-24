//
//  TodayNeedsYou.swift
//  Pantopus
//
//  "Needs you" on the Today tab
//  (`docs/product/ai-assistant-phase3-contract-2026-10-22.md` §6.4, placed by
//  the phase 3 brief under the sky and its hourly strip, above "Coming up at
//  home"): what waits on the person, from `GET /api/ai/needs-you`. Three rows,
//  "Show all (N)" expands in place, and it is hidden when nothing waits. It
//  shows the last list at once and refreshes when Today appears, comes back
//  and on pull to refresh; a failed refresh keeps the last list, and with no
//  list yet it shows nothing. Each row opens its link through the deep-link
//  router (a task opens over Today, as the agenda's do). Parity twin of
//  Android's Today Needs you card.
//
//  With the house on Today (JOURNEYS section 3) the card sits directly under
//  the picture and says the same things in words: a first row while mail
//  waits ("You have mail"), its items as before, a last row on a pickup
//  evening ("Pickup is tomorrow"), and for a person with a home one line
//  instead of hiding: "Nothing needs you today."
//
//  Navigation & UX Simplification (2026-12-20, spec 2.1): live rows come first, each only while it has something —
//  a business the person runs with new orders (its orders), a pickup order ready (its pass, with the code), bills to
//  pay (Pay & Wallet), quotes waiting ("Orders, bookings & rewards"), an appointment today or tomorrow — from
//  `ActiveNowStore`, beside everything the card showed before. The words are the same on web and Android (2026-12-21).
//  The live rows never take the others' places: up to three of those show under them, as before.
//

import Observation
import SwiftUI

/// The Today tab's one Needs you list, shared by its loaded, no-place and
/// couldn't-load views.
@Observable
@MainActor
final class TodayNeedsYouModel {
    /// The server's items, most urgent first (at most 20).
    private(set) var items: [AINeedsYouItemDTO] = []
    /// The server has said at least once what waits (or that it has no such list): none is then really none.
    private(set) var isAnswered = false
    private(set) var isReading = false
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The saved list at once, then the server's; what is going on now (the live rows) is read beside it.
    func load() async {
        guard !TakenCareOfFlags.shared.isOn else {
            // The simpler Today has a list of its own (`NeedsYouNowModel`). What is going on now is still read here: the
            // side menu's "Active now" and the Lock Screen's order cards live on it.
            await ActiveNowStore.shared.reload()
            return
        }
        isReading = true
        defer { isReading = false }
        async let live: Void = ActiveNowStore.shared.reload()
        let store = ScreenStore.store(for: api)
        let endpoint = AIEndpoints.needsYou()
        if items.isEmpty, let saved = store.peek(endpoint, as: AINeedsYouResponse.self) {
            items = saved.value.items
        }
        do {
            let fresh = try await store.load(endpoint, as: AINeedsYouResponse.self, kind: .notifications, force: true)
            items = fresh.value.items
            isAnswered = true
        } catch APIError.notFound {
            // A server without the route: nothing to show.
            items = []
            isAnswered = true
        } catch {
            // Offline, a server error or a sign-in change: the last list stays (or nothing).
        }
        await live
    }

    /// The rows the card shows: a household task already on "Coming up at home" is left out.
    func shown(hidingTaskIds taskIds: Set<String>) -> [AINeedsYouItemDTO] {
        guard !taskIds.isEmpty else { return items }
        return items.filter { item in
            guard item.type == "task_overdue" || item.type == "task_assigned", let id = item.subject?.id else { return true }
            return !taskIds.contains(id.lowercased())
        }
    }
}

/// The house on Today: what the card says besides the server's items.
struct TodayNeedsYouHouse {
    /// Unopened mail (the count on the Mail tab's badge); over 0 shows the first row.
    var unopenedMail = 0
    var onMail: () -> Void = {}
    /// On a pickup evening, tomorrow's kinds ("Garbage and recycling"): the last row.
    var pickupKinds: String?
    /// The pickup schedule, as the bins open it.
    var onPickup: () -> Void = {}
    /// A person with a home: "Nothing needs you today." instead of hiding.
    var hasHome = false
}

struct TodayNeedsYouCard: View {
    let model: TodayNeedsYouModel
    /// Tasks "Coming up at home" already shows on this screen.
    var hiddenTaskIds: Set<String> = []
    /// Opens a task over Today, so Back comes back here.
    var onOpenTask: ((_ homeId: String, _ taskId: String) -> Void)?
    /// The house on Today's rows and quiet line; nil is the card as it was.
    var house: TodayNeedsYouHouse?
    @State private var showsAll = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    private static let firstRows = 3

    /// A row of the card: a live row, the mail row, one of the server's items, or the pickup row.
    private enum Entry: Identifiable {
        case live(LiveRow)
        case mail(Int)
        case item(AINeedsYouItemDTO)
        case pickup(String)

        var id: String {
            switch self {
            case let .live(row): row.id
            case .mail: "house.mail"
            case let .item(item): item.id
            case .pickup: "house.pickup"
            }
        }
    }

    /// A live row (spec 2.1): what it says and what it opens.
    private struct LiveRow {
        let id: String
        let look: Look
        let title: String
        let subtitle: String?
        let identifier: String
        let open: @MainActor () -> Void
    }

    /// Every row but the live ones: mail, the server's items, tomorrow's pickup.
    private var others: [Entry] {
        var rows = model.shown(hidingTaskIds: hiddenTaskIds).map(Entry.item)
        if let house, house.unopenedMail > 0 { rows.insert(.mail(house.unopenedMail), at: 0) }
        if let kinds = house?.pickupKinds { rows.append(.pickup(kinds)) }
        return rows
    }

    /// The live rows, only for what there is (spec 2.1): new orders at the person's businesses first.
    private var liveRows: [LiveRow] {
        let store = ActiveNowStore.shared
        var rows: [LiveRow] = store.businesses.map { business in
            let count = business.newOrders == 1 ? "1 new order" : "\(business.newOrders) new orders"
            return LiveRow(
                id: "live.business.\(business.id)",
                look: Look(icon: .store, tint: Theme.Color.business, background: Theme.Color.businessBg),
                title: "\(business.name) \u{00B7} \(count) waiting",
                subtitle: "Open its orders",
                identifier: "needsYou.live.businessOrders"
            ) { DeepLinkRouter.shared.handle(path: "/businesses/\(business.id)/orders") }
        }
        let ready = store.readyPickups
        if ready.count > 2 {
            rows.append(LiveRow(
                id: "live.pickups",
                look: Look(icon: .shoppingBag, tint: Theme.Color.success, background: Theme.Color.successBg),
                title: "\(ready.count) pickup orders ready \u{00B7} Show codes",
                subtitle: Set(ready.map(\.business.name)).sorted().joined(separator: ", "),
                identifier: "needsYou.live.pickup"
            ) { [rootTabs] in Self.open("/activity?tab=active", from: rootTabs) })
        } else {
            rows += ready.map { order in
                LiveRow(
                    id: "live.pickup.\(order.id)",
                    look: Look(icon: .shoppingBag, tint: Theme.Color.success, background: Theme.Color.successBg),
                    title: "Pickup order \(order.orderNumber) ready \u{00B7} Show code",
                    subtitle: order.business.name,
                    identifier: "needsYou.live.pickup"
                ) { [rootTabs] in Self.open("/order/\(order.id)", from: rootTabs) }
            }
        }
        if !store.owed.isEmpty {
            let total = InvoiceDetailViewModel.money(store.owed.reduce(0) { $0 + $1.totalCents })
            rows.append(LiveRow(
                id: "live.bills",
                look: Look(icon: .receiptText, tint: Theme.Color.warning, background: Theme.Color.warningBg),
                title: store.owed.count == 1 ? "1 bill to pay (\(total))" : "\(store.owed.count) bills to pay (\(total))",
                subtitle: store.owed.first?.askerName,
                identifier: "needsYou.live.bills"
            ) { [rootTabs] in rootTabs?.openPayAndWallet() })
        }
        if !store.quotes.isEmpty {
            rows.append(LiveRow(
                id: "live.quotes",
                look: Look(icon: .fileText, tint: Theme.Color.primaryInk, background: Theme.Color.primary50),
                title: store.quotes.count == 1 ? "1 quote waiting from a local pro"
                    : "\(store.quotes.count) quotes waiting from local pros",
                subtitle: store.quotes.first?.business?.name,
                identifier: "needsYou.live.quotes"
            ) { [rootTabs] in Self.open("/activity?tab=active", from: rootTabs) })
        }
        if let booking = store.bookingsSoon.first, let when = Self.appointmentWords(booking) {
            rows.append(LiveRow(
                id: "live.booking.\(booking.id)",
                look: Look(icon: .calendarCheck, tint: Theme.Color.business, background: Theme.Color.businessBg),
                title: "Appointment \(when)",
                subtitle: [booking.serviceName, booking.withName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} "),
                identifier: "needsYou.live.booking"
            ) { [rootTabs] in Self.open("/activity?tab=bookings", from: rootTabs) })
        }
        return rows
    }

    /// "today at 2:30 PM" / "tomorrow at 2:30 PM".
    private static func appointmentWords(_ booking: BookingDTO) -> String? {
        guard let start = booking.startAt.flatMap(SchedulingTime.parseUTC) else { return nil }
        let calendar = Calendar.autoupdatingCurrent
        let day = calendar.isDateInToday(start) ? "today" : calendar.isDateInTomorrow(start) ? "tomorrow" : nil
        guard let day else { return nil }
        return "\(day) at \(start.formatted(date: .omitted, time: .shortened))"
    }

    var body: some View {
        let live = liveRows.map(Entry.live)
        let rest = others
        let rows = live + rest
        if rows.isEmpty, house?.hasHome == true {
            // "Nothing needs you" is said once everything has answered, never while it is read or couldn't be.
            if model.isAnswered, ActiveNowStore.shared.isKnown {
                quietLine
            } else if model.isReading {
                Shimmer(height: 45, cornerRadius: Radii.xl)
                    .padding(.top, Spacing.s3)
                    .accessibilityHidden(true)
            }
        } else if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                PlaceSectionHeading(title: "Needs you")
                PlaceGroupSurface {
                    let visible = showsAll ? rows : live + rest.prefix(Self.firstRows)
                    ForEach(Array(visible.enumerated()), id: \.element.id) { index, entry in
                        if index > 0 { PlaceRowDivider() }
                        row(entry)
                    }
                    if rest.count > Self.firstRows {
                        PlaceRowDivider()
                        PlaceInlineAction(
                            title: showsAll ? "Show fewer" : "Show all (\(rows.count))",
                            identifier: "needsYou.showAll"
                        ) {
                            withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { showsAll.toggle() }
                        }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("needsYou.card")
        }
    }

    /// A quiet day, for a person with a home (board H5).
    private var quietLine: some View {
        PlaceGroupSurface {
            HStack(spacing: 10) {
                Icon(.check, size: 17, strokeWidth: 2.4, color: Theme.Color.success)
                    .accessibilityHidden(true)
                Text("Nothing needs you today.")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.house.quiet")
    }

    @ViewBuilder
    private func row(_ entry: Entry) -> some View {
        switch entry {
        case let .live(live):
            row(look: live.look, title: live.title, subtitle: live.subtitle, identifier: live.identifier) { live.open() }
        case let .mail(count):
            row(
                look: Look(icon: .mail, tint: Theme.Color.error, background: Theme.Color.errorBg),
                title: "You have mail",
                subtitle: "\(count) unopened",
                identifier: "today.house.mailRow"
            ) { house?.onMail() }
        case let .item(item):
            row(look: Self.look(item.type), title: item.title, subtitle: item.subtitle, identifier: "needsYou.row.\(item.type)") {
                Self.open(item, from: rootTabs, onOpenTask: onOpenTask)
            }
        case let .pickup(kinds):
            row(
                look: Look(icon: .trash, tint: Theme.Color.home, background: Theme.Color.homeBg),
                title: "Pickup is tomorrow",
                subtitle: kinds,
                identifier: "today.house.pickupRow"
            ) { house?.onPickup() }
        }
    }

    private func row(look: Look, title: String, subtitle: String?, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(look.background)
                    .frame(width: 36, height: 36)
                    .overlay(Icon(look.icon, size: 17, strokeWidth: 2.2, color: look.tint))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }

    /// A row's link: a screen it opens in the Place stack comes back to this tab.
    private static func open(_ link: String, from tabs: RootTabModel?) {
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }

    /// A task opens over Today; everything else through the deep-link router. (The note on the house's door opens
    /// the first item the same way.)
    static func open(
        _ item: AINeedsYouItemDTO,
        from tabs: RootTabModel?,
        onOpenTask: ((_ homeId: String, _ taskId: String) -> Void)?
    ) {
        if let onOpenTask, let subject = item.subject, subject.type == "task",
           let homeId = subject.homeId, let taskId = subject.id {
            onOpenTask(homeId, taskId)
            return
        }
        guard let link = item.link, !link.isEmpty else { return }
        open(link, from: tabs)
    }

    private struct Look {
        let icon: PantopusIcon
        let tint: Color
        let background: Color
    }

    private static func look(_ type: String) -> Look {
        if type.hasPrefix("dispatch_") { return dispatchLook(type) }
        return switch type {
        case "still_coming": Look(icon: .calendarCheck, tint: Theme.Color.primaryInk, background: Theme.Color.primary50)
        case "plan_requests": Look(icon: .users, tint: Theme.Color.primaryInk, background: Theme.Color.primary50)
        case "task_overdue": Look(icon: .clockAlert, tint: Theme.Color.warning, background: Theme.Color.warningBg)
        case "task_assigned": Look(icon: .listChecks, tint: Theme.Color.home, background: Theme.Color.homeBg)
        case "home_invite", "household_request": Look(icon: .home, tint: Theme.Color.home, background: Theme.Color.homeBg)
        case "connection_request": Look(icon: .userPlus, tint: Theme.Color.primaryInk, background: Theme.Color.primary50)
        case "question_answered": Look(icon: .messageSquare, tint: Theme.Color.primaryInk, background: Theme.Color.primary50)
        default: Look(icon: .sparkles, tint: Theme.Color.magic, background: Theme.Color.magicBg)
        }
    }

    /// "What do you need?" items (Track A dispatch, addendum `ta-ai` C): quotes to compare, a job to confirm or approve
    /// again, and for a business its quote requests and jobs.
    private static func dispatchLook(_ type: String) -> Look {
        switch type {
        case "dispatch_quotes": Look(icon: .fileText, tint: Theme.Color.primaryInk, background: Theme.Color.primary50)
        case "dispatch_done": Look(icon: .checkCircle, tint: Theme.Color.success, background: Theme.Color.successBg)
        case "dispatch_changed": Look(icon: .alertCircle, tint: Theme.Color.warning, background: Theme.Color.warningBg)
        case "dispatch_invite": Look(icon: .wrench, tint: Theme.Color.business, background: Theme.Color.businessBg)
        default: Look(icon: .calendarCheck, tint: Theme.Color.business, background: Theme.Color.businessBg)
        }
    }
}
