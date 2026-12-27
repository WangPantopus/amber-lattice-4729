//
//  ListingWanted.swift
//  Pantopus
//
//  Something somebody is looking for has no price: what they would pay at most, where they said it. The website's words.
//

import Foundation

public extension ListingDTO {
    var isLookedFor: Bool {
        isWanted ?? (listingType == "wanted_request")
    }

    /// What they would pay at most, in whole dollars. Phones from before the budget sent it as the price.
    var budget: Int? {
        guard isLookedFor, let most = budgetMax ?? (isFree == true ? nil : price), most.isFinite, most < 1_000_000_000 else { return nil }
        let dollars = Int(most.rounded())
        return dollars > 0 ? dollars : nil
    }
}

enum WantedWords {
    static let wanted = "WANTED"

    /// Beside "WANTED" on the post's own page.
    static func beside(_ budget: Int?) -> String? {
        budget.map { "Budget up to \(dollars($0))" }
    }

    /// Where a card shows a price.
    static func card(_ budget: Int?) -> String {
        budget.map { "Budget: \(dollars($0))" } ?? wanted
    }

    /// As it is read out.
    static func spoken(_ budget: Int?) -> String {
        guard let budget else { return "Wanted" }
        return "Wanted, budget up to \(budget) \(budget == 1 ? "dollar" : "dollars")"
    }

    /// "$300", "$1,200".
    private static func dollars(_ whole: Int) -> String {
        "$" + whole.formatted(.number.locale(Locale(identifier: "en_US")))
    }
}
