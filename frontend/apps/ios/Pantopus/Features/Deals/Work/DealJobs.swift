//
//  DealJobs.swift
//  Pantopus
//
//  The jobs that fit a helper's search, best first, and why (`docs/product/deal-agent/03-seven-screens.html`, 15 and 16).
//  One whose length isn't said stands apart and is never counted. And what the deal did lately.
//

import SwiftUI

/// "Offers I've accepted for you" (`docs/product/deal-agent/15-promise-screens.html`, 53): each an ordinary bid that waits for its poster.
struct DealYeses: View {
    let yeses: [DealPageResponse.Yes]
    let onOpen: (String) -> Void

    var body: some View {
        DealHeading(text: "Offers I\u{2019}ve accepted for you")
        ForEach(yeses) { yes in
            Button { onOpen(yes.gigId) } label: {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        Text(yes.title)
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted).accessibilityHidden(true)
                    }
                    Text(yes.line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    DealBadgeLabel(badge: yes.badge).padding(.vertical, 2)
                    Text(yes.stateLine)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(ink(yes))
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .dealBox()
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("deal.yes.\(yes.bidId)")
        }
    }

    /// Green only for what is booked.
    private func ink(_ yes: DealPageResponse.Yes) -> Color {
        switch yes.state {
        case "booked": Theme.Color.success
        case "asked": Theme.Color.warning
        default: Theme.Color.primaryInk
        }
    }
}

struct DealJobs: View {
    let page: DealPageResponse
    let onOpen: (String) -> Void

    var body: some View {
        let fits = page.matches.filter { !$0.asksFirst }
        let asks = page.matches.filter(\.asksFirst)
        // A plan says in its own line what fits, beside what is booked.
        let isPlan = page.schedule != nil
        if isPlan, !page.matches.isEmpty {
            DealHeading(text: "Everything that fits").accessibilityIdentifier("deal.matches")
        } else if !isPlan, let title = page.matchesLine {
            DealHeading(text: title).accessibilityIdentifier("deal.matches")
        }
        ForEach(fits) { match in card(match) }
        if let nothing = page.none, !isPlan {
            DealHeading(text: nothing.title)
            if let line = nothing.line {
                DealCard(
                    title: line,
                    line: "You hear of new jobs at most once a day, and only when something new fits.",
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
    @State private var isWhole = false

    var body: some View {
        let said = page.history.filter { $0.line != nil }
        if !said.isEmpty {
            DealOverline(text: "What happened")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(said.prefix(isWhole ? said.count : Self.first).enumerated()), id: \.offset) { index, time in
                    if index > 0 { PlaceRowDivider() }
                    TakenCareTimeRow(title: when(time), line: time.line ?? "", link: nil)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("deal.history")
            if said.count > Self.first, !isWhole {
                DealQuietButton(act: DealAct(title: "Show earlier", identifier: "deal.history.earlier") {
                    withAnimation(.easeInOut(duration: 0.2)) { isWhole = true }
                })
            }
        }
    }

    private static let first = 5

    /// "Today · 2:10 PM", where its time is on record.
    private func when(_ time: DealPageResponse.Time) -> String {
        guard let at = DealTimes.date(time.at) else { return time.day }
        let clock = at.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: Locale(identifier: "en_US")))
        return "\(time.day) · \(clock)"
    }
}
