//
//  DealRecapView.swift
//  Pantopus
//
//  "Your December with Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 86): what was completed in a week or a month, for this
//  person alone. No sum of what was saved, no picture to share.
//

import SwiftUI

struct DealRecapView: View {
    private enum Stage: Equatable {
        case reading, ready(DealRecapAnswer), unread(String)
    }

    let onBack: @MainActor () -> Void
    @State private var shown: DealRecapPeriod
    @State private var stage = Stage.reading
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.dynamicTypeSize) private var typeSize

    init(_ period: DealRecapPeriod = DealRecapPeriod(), onBack: @escaping @MainActor () -> Void) {
        _shown = State(initialValue: period)
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: "Looking back", onBack: onBack) }
            ScrollView {
                content
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await read() }
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task(id: shown) { await read() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dealRecap")
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            switch stage {
            case .reading: DealSkeleton(rows: 4)
            case let .unread(words): DealUnread(words: words) { await read() }.padding(.top, Spacing.s10)
            case let .ready(answer): if let recap = answer.recap { look(recap) }
            }
            DealSegments(
                choices: ["week", "month"],
                // Another month than this one, opened from its row: neither of the two.
                chosen: Binding(get: { shown.day == nil ? shown.period : "" }, set: { shown = DealRecapPeriod(period: $0) }),
                identifier: "dealRecap.period",
                about: "Which time"
            ) { $0 == "week" ? "This week" : "This month" }
        }
    }

    private func look(_ recap: DealRecapAnswer.Recap) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            DealHeading(text: recap.title)
            // One thing is one line and no grid.
            LazyVGrid(columns: columns(recap.facts.count), spacing: Spacing.s2) {
                ForEach(recap.facts) { RecapTile(words: $0.text) }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("dealRecap.facts")
            if !recap.happened.isEmpty { DealOverline(text: "What happened") }
            ForEach(Array(recap.happened.enumerated()), id: \.offset) { _, one in
                DealCard(
                    title: one.title.dotsStay,
                    line: one.line,
                    badge: one.badge,
                    opens: one.link != nil,
                    identifier: "dealRecap.happened",
                    action: one.link.map { link in { open(link) } }
                )
            }
            if let note = recap.note { DealNote(text: note) }
        }
    }

    private func columns(_ count: Int) -> [GridItem] {
        let across = count == 1 || typeSize.isAccessibilitySize ? 1 : 2
        return Array(repeating: GridItem(.flexible(), spacing: Spacing.s2, alignment: .top), count: across)
    }

    private func open(_ link: String) {
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }

    private func read() async {
        stage = .reading
        do {
            stage = try await .ready(APIClient.shared.request(DealEndpoints.recap(period: shown.period, day: shown.day)))
        } catch {
            if !Task.isCancelled { stage = .unread(DealWords.reading(error)) }
        }
    }
}

/// "2 purchases completed": its number large, over what it counts. The words stay the server's.
private struct RecapTile: View {
    let words: String

    /// The amount or the count it begins with, where it does.
    private var parts: (number: String, rest: String)? {
        let halves = words.split(separator: " ", maxSplits: 1).map(String.init)
        guard halves.count == 2, halves[0].contains(where: \.isNumber) else { return nil }
        return (halves[0], halves[1])
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let parts {
                Text(parts.number)
                    .scaledFont(24, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                Text(parts.rest)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                Text(words)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .dealBox()
        .accessibilityElement(children: .combine)
    }
}
