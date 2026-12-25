//
//  DealJobs.swift
//  Pantopus
//
//  The jobs that fit a helper's search, best first, and why (`docs/product/deal-agent/03-seven-screens.html`, 15 and 16).
//  One whose length isn't said stands apart and is never counted. And what the deal did lately.
//

import SwiftUI

struct DealJobs: View {
    let page: DealPageResponse
    let onOpen: (String) -> Void

    var body: some View {
        let fits = page.matches.filter { !$0.asksFirst }
        let asks = page.matches.filter(\.asksFirst)
        if let title = page.matchesLine { DealHeading(text: title).accessibilityIdentifier("deal.matches") }
        ForEach(fits) { match in card(match) }
        if let nothing = page.none {
            DealHeading(text: nothing.title)
            if let line = nothing.line {
                DealCard(
                    title: line,
                    line: "You get at most one notification a day, and only when something new fits.",
                    tone: .info,
                    identifier: "deal.nothing"
                )
            }
        }
        if !asks.isEmpty {
            DealOverline(text: "Ask first")
            ForEach(asks) { match in card(match) }
        }
        if page.none == nil, let line = page.matchesNote ?? page.promise { DealNote(text: line).accessibilityIdentifier("deal.keep") }
    }

    /// "They pay $85. About $44 an hour after travel": what an hour comes to stands out; what to ask for doesn't.
    private func pay(_ match: DealPageResponse.Match) -> some View {
        let line = match.payLine ?? ""
        let isRate = line.hasPrefix("About")
        let said = Text(line)
            .fontWeight(isRate ? .semibold : .regular)
            .foregroundStyle(isRate ? Theme.Color.success : Theme.Color.appTextSecondary)
        let price = match.priceLine.map { line.isEmpty ? $0 : "\($0). " } ?? ""
        return Text("\(price)\(said)").foregroundStyle(Theme.Color.appTextSecondary)
    }

    private func card(_ match: DealPageResponse.Match) -> some View {
        Button { onOpen(match.gigId) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(match.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text([match.whenLine, match.placeLine].compactMap(\.self).joined(separator: " · ").dotsStay)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if match.asksFirst, let why = match.why {
                        Text(why).foregroundStyle(Theme.Color.appTextSecondary)
                    } else {
                        pay(match)
                    }
                }
                .scaledFont(14)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
            .dealBox()
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("deal.match.\(match.gigId)")
    }
}

/// What it did, newest first.
struct DealHistory: View {
    let page: DealPageResponse

    var body: some View {
        let said = page.history.filter { $0.line != nil }
        if !said.isEmpty {
            DealOverline(text: "Lately")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(said.enumerated()), id: \.offset) { index, time in
                    if index > 0 { PlaceRowDivider() }
                    TakenCareTimeRow(title: time.day, line: time.line ?? "", link: nil)
                }
            }
        }
    }
}
