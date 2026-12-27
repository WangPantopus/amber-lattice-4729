//
//  CompareBidsScreen.swift
//  Pantopus
//
//  The way to Compare bids from a link or a button (`docs/product/deal-agent/02-pilot-contract.md`, section 6).
//

import SwiftUI

/// Where a link or a button to Compare bids leads: this page, or the task's own while `gig_scope` is off for the person.
struct CompareBidsScreen: View {
    let gigId: String
    /// A link to one bid opens it.
    var opensBid: String?
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    /// The task's own page, where it isn't the one under this.
    var onOpenTask: (@MainActor () -> Void)?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    /// The switch has been asked about in this session.
    @State private var isKnown = GigScopeFlags.shared.isOn

    var body: some View {
        Group {
            if GigScopeFlags.shared.isOn {
                CompareBidsView(
                    gigId: gigId,
                    opens: opensBid.map(CompareBidsView.Opened.bid),
                    onBack: onBack,
                    onOpenProfile: onOpenProfile,
                    onOpenTask: onOpenTask ?? openTask
                )
            } else if isKnown {
                GigDetailView(
                    viewModel: GigDetailViewModel(gigId: gigId),
                    onBack: onBack,
                    onOpenChat: { chat in
                        guard case let .room(room) = chat.mode else { return }
                        if let tabs { tabs.openLink("pantopus://chat/\(room)") } else {
                            DeepLinkRouter.shared.handle(path: "pantopus://chat/\(room)")
                        }
                    },
                    onOpenProfile: onOpenProfile
                )
            } else {
                VStack(spacing: 0) {
                    DealTopBar(title: "Compare bids", onBack: onBack)
                    DealSkeleton().padding(.horizontal, Spacing.s4)
                    Spacer(minLength: 0)
                }
                .background(Theme.Color.appBg)
            }
        }
        .task {
            _ = await GigScopeFlags.shared.isSureOn()
            isKnown = true
        }
    }

    private func openTask() {
        let link = "pantopus://gigs/\(gigId)"
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }
}
