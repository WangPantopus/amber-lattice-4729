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

    @ViewBuilder private var content: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            DealSegments(
                choices: ["week", "month"],
                // Another month than this one, opened from its row: neither of the two.
                chosen: Binding(get: { shown.day == nil ? shown.period : "" }, set: { shown = DealRecapPeriod(period: $0) }),
                identifier: "dealRecap.period",
                about: "Which time"
            ) { $0 == "week" ? "This week" : "This month" }
            switch stage {
            case .reading: DealSkeleton(rows: 4)
            case let .unread(words): DealUnread(words: words) { await read() }.padding(.top, Spacing.s10)
            case let .ready(answer): if let recap = answer.recap { look(recap) }
            }
        }
    }

    private func look(_ recap: DealRecapAnswer.Recap) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                DealHeading(text: recap.title)
                if let note = recap.note { DealNote(text: note) }
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(recap.facts) { fact in
                    Text(fact.text)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .dealBox()
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("dealRecap.facts")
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
        }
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
