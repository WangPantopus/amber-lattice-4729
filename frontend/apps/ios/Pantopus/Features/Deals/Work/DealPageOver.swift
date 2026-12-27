//
//  DealPageOver.swift
//  Pantopus
//
//  The pages that a deal's own page opens over itself.
//

import Foundation

enum DealPageOver: Hashable {
    case gig(String)
    case bids(String)
    case profile(String)
    case talk(gigId: String, id: String)
    case item(ItemPlace)
    /// The one that repeats, or one that it started.
    case deal(String)
    /// "Reserve one match for me", and one hold on a card; or "Book one helper for me".
    case hold
}

@MainActor
extension DealPageResponse {
    /// The same instructions for each new task of this kind, from one that is about a task.
    var canRepeat: Bool {
        role == "poster" && repeats == nil && part == nil && state != "paused" && DealLearningFlags.shared.isOn
    }

    /// What booking waits for, where the page's head doesn't say the same already. "Change hours" stands with the permission.
    var saysBeforeBooking: BeforeBooking? {
        beforeBooking.flatMap { [line, sentence, progress?.headline].contains($0.line) ? nil : $0 }
    }
}
