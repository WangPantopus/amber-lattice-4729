//
//  HomeDashboardProjection.swift
//  Pantopus
//
//  Pure mapping from `GET /api/homes/:id/dashboard`
//  (`backend/routes/home.js:6224`) onto the Home dashboard's hero stats,
//  quick-action tiles, and Overview sections. No fixtures — every value
//  here traces back to a field on the aggregate response.
//

import Foundation

public enum HomeDashboardProjection {
    /// Grid-tab strip — static chrome, identical on Android. This is the
    /// ungated superset; `gatedTabs(access:)` applies the per-home
    /// permission filter.
    public static let tabs: [GridTabsTab] = [
        GridTabsTab(id: "overview", label: "Overview"),
        GridTabsTab(id: "tasks", label: "Tasks"),
        GridTabsTab(id: "bills", label: "Bills"),
        GridTabsTab(id: "packages", label: "Packages"),
        GridTabsTab(id: "members", label: "Members"),
        GridTabsTab(id: "ownership", label: "Ownership")
    ]

    /// Reading a section requires its effective view permission. Overview
    /// remains reachable while access is unavailable, without granting actions.
    public static func gatedTabs(access: HomeAccessDTO?) -> [GridTabsTab] {
        tabs.filter { tab in
            switch tab.id {
            case "overview": true
            case "tasks": access?.can("tasks.view") == true
            // Launch cut #7 (Household extras): Bills and Packages are hidden.
            case "bills": LaunchFeatures.householdExtras && access?.can("finance.view") == true
            case "packages": LaunchFeatures.householdExtras && access?.can("packages.view") == true
            case "members": access?.can("members.view") == true
            case "ownership": access?.can("ownership.view") == true
            default: false
            }
        }
    }

    // MARK: - Hero stats

    /// Three-slot hero row. The backend aggregate has no access-code
    /// count, so the middle slot carries `bills_due` (the design's
    /// "Access codes" number has no server-side source).
    static func stats(counts: HomeDashboardCountsDTO?) -> [HomeHeroStat] {
        let counts = counts ?? HomeDashboardCountsDTO()
        return [
            HomeHeroStat(id: "packages", value: "\(counts.packagesExpected)", label: "Packages"),
            HomeHeroStat(id: "bills", value: "\(counts.billsDue)", label: "Bills"),
            HomeHeroStat(id: "tasks", value: "\(counts.tasksOpen)", label: "Tasks")
        ]
    }
}

extension HomeDashboardProjection {
    // MARK: - Quick actions

    /// Quick actions use confirmed effective permissions from the access read.
    static func quickActions(
        counts: HomeDashboardCountsDTO?,
        access: HomeAccessDTO? = nil
    ) -> [QuickActionTile] {
        let counts = counts ?? HomeDashboardCountsDTO()
        func allowed(_ permission: String) -> Bool {
            access?.can(permission) == true
        }
        var out: [QuickActionTile] = []
        if allowed("tasks.view") {
            out.append(
                tile(
                    id: "view_tasks",
                    label: "Tasks",
                    icon: .listChecks,
                    tone: .warning,
                    count: counts.tasksOpen
                )
            )
        }
        // Launch cut #7 (Household extras): the Bills and Packages tiles are hidden.
        if LaunchFeatures.householdExtras, allowed("finance.view") {
            out.append(
                tile(
                    id: "view_bills",
                    label: "Bills",
                    icon: .receipt,
                    tone: .error,
                    count: counts.billsDue
                )
            )
        }
        if LaunchFeatures.householdExtras, allowed("packages.view") {
            out.append(
                tile(
                    id: "view_packages",
                    label: "Packages",
                    icon: .package,
                    tone: .business,
                    count: counts.packagesExpected
                )
            )
        }
        // The maintenance log (`GET /api/homes/:id/maintenance`) has no count in
        // the dashboard aggregate, so its tile carries no badge and isn't muted.
        if allowed("maintenance.view") {
            out.append(QuickActionTile(id: "view_maintenance", label: "Maintenance", icon: .hammer, tone: .home))
        }
        if allowed("docs.view") {
            out.append(tile(id: "view_docs", label: "Documents", icon: .fileText, tone: .home, count: counts.documents))
        }
        if allowed("members.view") {
            out.append(
                tile(
                    id: "add_member",
                    label: "Members",
                    icon: .users,
                    tone: .home,
                    count: counts.membersActive,
                    showsBadge: false
                )
            )
        }
        // With the others at the top, not a link at the bottom of the
        // Overview (founder request 2026-11-07). No count, so no badge.
        if allowed("home.view") {
            out.append(QuickActionTile(id: "view_property_details", label: "Property details", icon: .home, tone: .home))
        }
        // Each only for who may open it (founder, 2026-12-26), as the menu's rows: a guest without the codes sees no codes.
        if allowed("access.view_wifi") || allowed("access.view_codes") {
            out.append(QuickActionTile(id: "access_codes", label: "Wi-Fi and codes", icon: .keyRound, tone: .home))
        }
        if allowed("members.manage") {
            out.append(QuickActionTile(id: "guest_passes", label: "Guest passes", icon: .ticket, tone: .home))
        }
        if allowed("ownership.view") {
            out.append(QuickActionTile(id: "view_owners", label: "Owners", icon: .userCheck, tone: .home))
        }
        return out
    }

    private static func tile(
        id: String,
        label: String,
        icon: PantopusIcon,
        tone: QuickActionTone,
        count: Int,
        showsBadge: Bool = true
    ) -> QuickActionTile {
        QuickActionTile(
            id: id,
            label: label,
            icon: icon,
            tone: count > 0 ? tone : .home,
            badge: showsBadge && count > 0 ? "\(count)" : nil,
            isMuted: count == 0
        )
    }
}

extension HomeDashboardProjection {
    // MARK: - Overview

    /// Maximum "Upcoming" rows — mirrors the design frame's three-row
    /// card with headroom for the bill + delivery summary rows.
    private static let upcomingLimit = 5

    static func overview(
        dashboard: HomeDashboardResponse?,
        health: HomeHealthScoreDTO?
    ) -> HomeDashboardOverviewContent {
        HomeDashboardOverviewContent(
            upcoming: upcoming(dashboard: dashboard),
            activity: activity(dashboard: dashboard),
            emergency: emergency(health: health)
        )
    }

    static func upcoming(dashboard: HomeDashboardResponse?) -> [HomeDashboardTimelineItem] {
        guard let today = dashboard?.today else { return [] }
        var items: [HomeDashboardTimelineItem] = []
        // Launch cut #7 (Household extras): bills, calendar events and
        // deliveries leave Upcoming; household tasks stay.
        let extras = LaunchFeatures.householdExtras

        if extras, let bill = today.nextBill {
            items.append(
                HomeDashboardTimelineItem(
                    id: "bill-\(bill.id)",
                    icon: .receipt,
                    tone: .error,
                    title: "\(billLabel(bill)) bill due",
                    subtitle: currency(bill.displayAmount, code: bill.currency),
                    trailing: whenLabel(bill.dueDate)
                )
            )
        }

        for event in today.nextEvents where extras {
            items.append(
                HomeDashboardTimelineItem(
                    id: "event-\(event.id)",
                    icon: .calendar,
                    tone: .personal,
                    title: event.title,
                    subtitle: firstNonEmpty(
                        event.locationNotes,
                        event.description,
                        humanized(event.eventType)
                    ) ?? "Calendar event",
                    trailing: whenLabel(event.startAt)
                )
            )
        }

        for task in today.tasksDue {
            items.append(
                HomeDashboardTimelineItem(
                    id: "task-\(task.id)",
                    icon: .listChecks,
                    tone: .warning,
                    title: task.title,
                    subtitle: firstNonEmpty(task.description, humanized(task.taskType))
                        ?? "Household task",
                    trailing: whenLabel(task.dueAt)
                )
            )
        }

        if extras, today.deliveriesArriving > 0 {
            let count = today.deliveriesArriving
            items.append(
                HomeDashboardTimelineItem(
                    id: "deliveries",
                    icon: .package,
                    tone: .business,
                    title: count == 1 ? "1 package on the way" : "\(count) packages on the way",
                    subtitle: "Ordered, shipped, or out for delivery",
                    trailing: nil
                )
            )
        }

        return Array(items.prefix(upcomingLimit))
    }

    static func activity(dashboard: HomeDashboardResponse?) -> [HomeDashboardActivityItem] {
        guard let dashboard else { return [] }
        let namesByUserId = Dictionary(
            dashboard.members.compactMap { member -> (String, String)? in
                guard let id = member.user?.id ?? member.userId else { return nil }
                // A made-up username (user_…) is never the member's name.
                guard let name = firstNonEmpty(
                    member.user?.displayName,
                    MadeUpUsername.chosen(member.user?.handle),
                    member.user?.name,
                    MadeUpUsername.chosen(member.user?.username)
                )
                else { return nil }
                return (id, name)
            }
        ) { first, _ in first }

        return dashboard.recentActivity.enumerated().map { index, entry in
            let actorName = entry.actorUserId.flatMap { namesByUserId[$0] }
            let phrase = firstNonEmpty(entry.description, humanized(entry.action)) ?? entry.action
            return HomeDashboardActivityItem(
                id: entry.id,
                initials: initials(from: actorName),
                tone: index.isMultiple(of: 2) ? .personal : .home,
                title: actorName.map { "\($0): \(phrase)" } ?? phrase,
                // `target_type` is an internal table name ("HomeInvite"), never a
                // readable word; the title's sentence already says what happened.
                detail: "Home activity",
                time: relativeTime(entry.createdAt) ?? ""
            )
        }
    }

    /// The aggregate has no emergency block, so the configured flag comes
    /// from the health score's `emergency` dimension
    /// (`backend/services/homeHealthService.js:83` — score 0 means "no
    /// emergency contacts set"). Whoever reads the information but can't
    /// change the home gets no score: then the line says what is behind it.
    static func emergency(health: HomeHealthScoreDTO?) -> HomeDashboardEmergencyInfo {
        guard let dimension = health?.breakdown["emergency"] else {
            return HomeDashboardEmergencyInfo(
                title: "Emergency info",
                body: "Shut-off valves, contacts and insurance: tap to see what is saved.",
                isConfigured: false
            )
        }
        let configured = dimension.score > 0
        return HomeDashboardEmergencyInfo(
            title: "Emergency info",
            body: configured
                ? "Tap to access shut-off valves, landlord contacts, insurance."
                : "Add shut-off valves, landlord contacts, insurance - for when it matters.",
            isConfigured: configured
        )
    }

    // MARK: - Formatting

    static func billLabel(_ bill: BillDTO) -> String {
        firstNonEmpty(bill.providerName, humanized(bill.billType)) ?? "Utility"
    }

    static func currency(_ amount: Decimal, code: String?) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = code ?? "USD"
        formatter.maximumFractionDigits = 2
        return formatter.string(from: amount as NSDecimalNumber) ?? "\(amount)"
    }

    /// Compact money for the property-value card ("$1.2M" / "$940K").
    static func compactCurrency(_ value: Double) -> String {
        if value >= 1_000_000 {
            return String(format: "$%.1fM", value / 1_000_000)
        }
        if value >= 1000 {
            return "$\(Int((value / 1000).rounded()))K"
        }
        return fullCurrency(value)
    }

    static func fullCurrency(_ value: Double) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = "USD"
        formatter.maximumFractionDigits = 0
        return formatter.string(from: NSNumber(value: value)) ?? "$\(Int(value))"
    }

    static func monthYear(_ iso: String?) -> String? {
        guard let date = parseDate(iso) else { return nil }
        let formatter = DateFormatter()
        formatter.dateFormat = "MMMM yyyy"
        return formatter.string(from: date)
    }

    /// "Overdue" / "Today 4 PM" / "Tomorrow" / "Fri" / "Mar 3".
    static func whenLabel(_ iso: String?) -> String? {
        guard let date = parseDate(iso) else { return nil }
        let calendar = Calendar.current
        let now = Date()
        if date < now, !calendar.isDateInToday(date) { return "Overdue" }
        if calendar.isDateInToday(date) {
            if iso?.count == 10 { return "Today" }
            let formatter = DateFormatter()
            formatter.dateFormat = "h a"
            return "Today \(formatter.string(from: date))"
        }
        if calendar.isDateInTomorrow(date) { return "Tomorrow" }
        let days = calendar.dateComponents([.day], from: now, to: date).day ?? 0
        let formatter = DateFormatter()
        formatter.dateFormat = days < 7 ? "EEE" : "MMM d"
        return formatter.string(from: date)
    }

    static func relativeTime(_ iso: String?) -> String? {
        guard let date = parseDate(iso) else { return nil }
        let elapsed = Date().timeIntervalSince(date)
        switch elapsed {
        case ..<60: return "just now"
        case ..<3600: return "\(Int(elapsed / 60))m ago"
        case ..<86400: return "\(Int(elapsed / 3600))h ago"
        case ..<604_800: return "\(Int(elapsed / 86400))d ago"
        default: return "\(Int(elapsed / 604_800))w ago"
        }
    }

    static func parseDate(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: iso) { return date }
        if let date = ISO8601DateFormatter().date(from: iso) { return date }
        let dayOnly = DateFormatter()
        dayOnly.locale = Locale(identifier: "en_US_POSIX")
        dayOnly.calendar = Calendar(identifier: .gregorian)
        dayOnly.dateFormat = "yyyy-MM-dd"
        dayOnly.timeZone = .current
        dayOnly.isLenient = false
        guard iso.count == 10, let date = dayOnly.date(from: iso), dayOnly.string(from: date) == iso else { return nil }
        return date
    }

    /// `guest_pass_created` / `pet.create` → "Guest pass created".
    static func humanized(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        let spaced = raw
            .replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: ".", with: " ")
            .trimmingCharacters(in: .whitespaces)
        guard let first = spaced.first else { return nil }
        return first.uppercased() + spaced.dropFirst()
    }

    static func initials(from name: String?) -> String {
        guard let name, !name.isEmpty else { return "PA" }
        let parts = name
            .split(separator: " ")
            .prefix(2)
            .compactMap(\.first)
            .map(String.init)
        let joined = parts.joined().uppercased()
        return joined.isEmpty ? "PA" : joined
    }

    static func firstNonEmpty(_ candidates: String?...) -> String? {
        for candidate in candidates {
            if let candidate, !candidate.trimmingCharacters(in: .whitespaces).isEmpty {
                return candidate
            }
        }
        return nil
    }
}
