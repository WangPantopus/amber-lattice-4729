//
//  CustomerHubFilter.swift
//  Pantopus
//
//  The filters of "Orders & receipts" and what one of its lists shows.
//

/// The server's filters, under the names all three apps use.
enum CustomerHubFilter: String, CaseIterable {
    case all
    case actionNeeded = "action_needed"
    case upcoming
    case past
    case receipts

    var label: String {
        switch self {
        case .all: "All"
        case .actionNeeded: "To do"
        case .upcoming: "Upcoming"
        case .past: "Past"
        case .receipts: "Receipts"
        }
    }

    var emptyWords: String {
        switch self {
        case .all, .past: "Nothing here yet"
        case .actionNeeded: "Nothing waits for you"
        case .upcoming: "Nothing coming up"
        case .receipts: "No receipts yet"
        }
    }
}

/// What one list shows. `.everything` is the whole "Orders & receipts" list with its filters (the Receipts segment of
/// "Orders, bookings & rewards" since December 20, 2026, starting on `start`); `.active` is what is going on now (its
/// Active segment): pickup orders on their way, what waits for the person, and what is coming up.
enum CustomerHubScope: Equatable {
    case everything(start: CustomerHubFilter)
    case active
}
