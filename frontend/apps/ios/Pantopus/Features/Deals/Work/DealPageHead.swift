//
//  DealPageHead.swift
//  Pantopus
//
//  The first lines of a deal's page: how it stands, its name beside a list, what it is doing now and what was asked for.
//

import SwiftUI

struct DealPageHead: View {
    let page: DealPageResponse
    /// Beside its list the page names itself; elsewhere its bar does.
    let title: String?

    /// It does more than look: what it is at now stands first.
    private var isDoing: Bool {
        page.state == "on" && ([.negotiate, .handle].contains(page.level) || !page.yeses.isEmpty)
    }

    /// About a thing the server's own line says how it stands, "You bought one" as well; what it was asked to do would be wrong by then.
    private var sentence: String? {
        // While the bank is asked it can still say "You pay to book.": how it stands says the rest.
        if page.beforeBooking?.asking == true { return nil }
        guard let item = page.item, item.best == nil, let line = page.line else { return page.sentence }
        return isDoing || page.state != "on" ? nil : line
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let status = page.statusLine { DealOverline(text: status, isHeader: false).accessibilityIdentifier("deal.status") }
            if let title { DealHeading(text: title) }
            if let weekend = page.weekend { DealNote(text: weekend).accessibilityIdentifier("deal.weekend") }
            if isDoing, let line = page.line {
                Text(line)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("deal.doing")
            }
            if let progress = page.progress, !progress.facts.isEmpty { DealProgressLine(progress: progress) }
            // A schedule says its goal and its sums itself.
            if page.repeats != nil {
                // How this time stands is what the page is about: "This month: two fit."
                if let line = page.line {
                    Text(line.dotsStay)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("deal.sentence")
                }
            } else if page.schedule == nil, let sentence {
                Text(sentence.dotsStay)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("deal.sentence")
            }
        }
    }
}

// MARK: - What stands over the rows

extension DealPageView {
    func overline(_ page: DealPageResponse) -> String {
        switch page.role {
        case "helper": page.weekend == nil ? "Your search" : "Your plan"
        case "buyer": "What I\u{2019}m looking for"
        case "seller": "Your instructions"
        default: page.isKnown ? "Only you see this" : "What you set"
        }
    }

    /// A comparison's times are the task's; a search's hours are those at the helper's home.
    func clock(_ page: DealPageResponse) -> String? {
        switch page.terms {
        case let .poster(terms): DealTimes.note(zone: terms.zone)
        case let .helper(terms): DealTimes.note(zone: terms.zone, place: "your home")
        case let .buyer(terms): DealTimes.note(zone: terms.zone, place: "your home")
        case let .seller(terms): DealTimes.note(zone: terms.zone, place: "the item")
        default: nil
        }
    }

    /// The person's own terms, without how they are written down.
    func rows(_ page: DealPageResponse) -> [DealRowDTO] {
        page.summary.isEmpty || !page.isKnown ? page.rows : page.summary
    }
}
