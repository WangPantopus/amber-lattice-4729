//
//  SavedLook.swift
//  Pantopus
//
//  How each category of Saved is drawn (its icon and colours), when a save was made in words, and the way to Saved from
//  anywhere in the app.
//

import SwiftUI

enum SavedLook {
    static func icon(_ category: String) -> PantopusIcon {
        switch category {
        case "posts": .newspaper
        case "plans": .calendarDays
        case "tasks": .clipboardList
        case "items": .shoppingBag
        case "products": .package
        case "businesses": .store
        case "offers": .tag
        case "places": .mapPin
        case "guide": .leaf
        case "searches": .search
        default: .bookmark
        }
    }

    /// The Record tab's tile.
    static func tint(_ category: String) -> ProfileTile.Tint {
        switch category {
        case "posts", "plans": .me
        case "tasks", "items", "guide": .home
        case "products", "businesses", "offers": .work
        default: .plain
        }
    }

    /// A row's own square, where a saved thing has no picture; grey for one that is over or gone (nil).
    static func gradient(_ category: String?) -> GradientPair {
        switch category.map(tint) ?? .plain {
        case .me: GradientPair(start: Theme.Color.primary500, end: Theme.Color.primary700)
        case .home: GradientPair(start: Theme.Color.success, end: Theme.Color.home)
        case .work: GradientPair(start: Theme.Color.business, end: Theme.Color.business)
        case .plain: GradientPair(start: Theme.Color.appTextMuted, end: Theme.Color.appTextSecondary)
        }
    }
}

/// When a save was made: the heading it sits under, and its day.
enum SavedWhen {
    static func date(_ text: String) -> Date? {
        let withFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        return (try? withFraction.parse(text)) ?? (try? Date.ISO8601FormatStyle().parse(text))
    }

    /// Today, the last seven days, then its month.
    static func heading(_ date: Date?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let date else { return "Earlier" }
        let midnight = calendar.startOfDay(for: now)
        if date >= midnight { return "Today" }
        if let week = calendar.date(byAdding: .day, value: -6, to: midnight), date >= week { return "Last 7 days" }
        let sameYear = calendar.isDate(date, equalTo: now, toGranularity: .year)
        return date.formatted(sameYear ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
    }

    static func day(_ date: Date?) -> String? {
        date?.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// What the bookmark on a row does, and did, by what the row is: for a business it can be more than a bookmark.
enum SavedWords {
    private static func isSearch(_ item: SavedItemDTO) -> Bool {
        item.kind == "task_search" || item.kind == "item_search"
    }

    static func remove(_ item: SavedItemDTO) -> String {
        if item.following == true, item.available { return "Stop following \(item.title)" }
        if isSearch(item) { return "Delete the search \(item.title) and its alerts" }
        return item.available ? "Remove \(item.title) from Saved" : "Remove this \(item.label.lowercased()) from Saved"
    }

    static func removed(_ item: SavedItemDTO) -> String {
        if item.following == true, item.available { return "You don't follow \(item.title) any more" }
        return isSearch(item) ? "Search and its alerts deleted" : "Removed from Saved"
    }
}

/// A post, task, item, business or product was saved or taken off Saved: the list and the thing's own page, which stand side by side on a
/// big
/// screen, each show what the other did.
struct SavedChange {
    let kind: String
    let id: String
    let saved: Bool

    static let name = Notification.Name("savedChanged")

    @MainActor
    static func tell(_ kind: String, _ id: String, saved: Bool) {
        NotificationCenter.default.post(name: name, object: SavedChange(kind: kind, id: id, saved: saved))
    }
}

extension View {
    /// Hears that something was saved or taken off Saved on another screen.
    func hearsSaved(_ hear: @escaping @MainActor (SavedChange) -> Void) -> some View {
        onReceive(NotificationCenter.default.publisher(for: SavedChange.name)) { note in
            if let change = note.object as? SavedChange { hear(change) }
        }
    }
}

/// Saved, asked for while your profile is in front: the Profile tab's, or the one over the screen (`inCover`).
struct SavedRequest: Equatable {
    let id = UUID()
    let category: String?
    let inCover: Bool
}

/// The way to Saved from a page that just saved something.
enum SavedDoor {
    /// Saved on one category, over the screen it is asked from.
    @MainActor
    static func open(_ category: String) {
        DeepLinkRouter.shared.handle(path: "/saved?category=\(category)")
    }

    /// "View" on a "Saved." toast.
    @MainActor
    static func toastAction(_ category: String) -> ToastAction {
        ToastAction(title: "View", accessibilityIdentifier: "saved.view") { open(category) }
    }
}
