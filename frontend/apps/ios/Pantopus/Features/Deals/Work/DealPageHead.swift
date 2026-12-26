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

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let status = page.statusLine { DealOverline(text: status, isHeader: false).accessibilityIdentifier("deal.status") }
            if let title { DealHeading(text: title) }
            if let weekend = page.weekend { DealNote(text: weekend).accessibilityIdentifier("deal.weekend") }
            if page.state == "on", [.negotiate, .handle].contains(page.level) || !page.yeses.isEmpty, let line = page.line {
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
            } else if page.schedule == nil, let sentence = page.sentence {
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
