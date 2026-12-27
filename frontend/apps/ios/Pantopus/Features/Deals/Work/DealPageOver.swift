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
