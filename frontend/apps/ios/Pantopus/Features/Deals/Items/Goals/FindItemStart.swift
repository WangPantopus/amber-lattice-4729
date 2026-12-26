//
//  FindItemStart.swift
//  Pantopus
//
//  What the buyer's sheet starts from: words, a saved search, a quiet heads-up, or a search that runs already.
//

import Foundation

/// Where a search begins: words from the Marketplace, or a saved search. The words are handed over here, never in an address.
public struct FindItemStart: Hashable, Sendable {
    var query: String?
    var category: String?
    /// "Let Pantopus handle it" on its row in Saved.
    var savedSearchId: String?
    /// The same on a quiet heads-up's own page.
    var watchId: String?
    /// A search that runs, with a yes given beforehand: any change ends that yes.
    var isAllowed = false

    /// It stands already, and stays as it is where this isn't turned on.
    var isKept: Bool {
        savedSearchId != nil || watchId != nil
    }

    var from: String {
        watchId == nil ? "From your saved search." : "From your quiet heads-up."
    }

    var stays: String {
        watchId == nil ? "It stays an alert. I do nothing else with it." : "It stays a quiet heads-up. I do nothing else with it."
    }

    var staysAsIs: String {
        watchId == nil ? "Then it stays the alert it is." : "Then it stays the quiet heads-up it is."
    }
}
