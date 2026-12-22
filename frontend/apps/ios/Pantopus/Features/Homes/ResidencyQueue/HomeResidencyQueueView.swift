import SwiftUI

@MainActor
struct HomeResidencyQueueView: View {
    let model: HomeResidencyQueueViewModel
    let onReview: (String, HomeResidencyDecision) -> Void

    var body: some View {
        Group {
            if case let .ready(page) = model.state, page.claims.isEmpty {
                VStack {
                    content
                    reloadButton
                }
            } else {
                ScrollView {
                    VStack(spacing: Spacing.s3) {
                        content
                        reloadButton
                    }.padding(Spacing.s4).frame(maxWidth: .infinity, alignment: .leading)
                }
                .refreshable { await model.refresh() }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeResidencyQueue")
    }

    @ViewBuilder private var reloadButton: some View {
        if model.isCurrent {
            Button { Task { await model.refresh() } } label: {
                Text("Reload current requests").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
            }
            .accessibilityIdentifier("homeResidencyQueue.reload")
        }
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("Checking current requests…").accessibilityIdentifier("homeResidencyQueue.loading")
        case let .failure(error):
            Text(error.localizedDescription).foregroundStyle(Theme.Color.error).accessibilityIdentifier("homeResidencyQueue.error")
        case let .ready(page):
            if page.claims.isEmpty {
                EmptyState(
                    icon: .checkCheck,
                    headline: "No pending residency claims",
                    subcopy: "People asking to join this household will show up here "
                        + "with the role they requested.",
                    tint: Theme.Color.successBg,
                    accent: Theme.Color.success
                )
                .accessibilityIdentifier("homeClaimReview_residencyEmpty")
            } else {
                if page.claims.count > 1 {
                    // Where the page holds two columns, the requests sit side by side, each in turn, as ownership
                    // claims do; one column (phones, narrow windows) is the list as before.
                    WideColumns {
                        ForEach(Array(page.claims.enumerated()), id: \.element.id) { index, claim in
                            card(claim)
                                .padding(.top, index == 0 ? 0 : Spacing.s3)
                                .placeColumn(
                                    index.isMultiple(of: 2) ? .leading : .trailing,
                                    order: index,
                                    trimsTop: index == 0 ? 0 : Spacing.s3
                                )
                        }
                    }
                    // Its own group for VoiceOver, so what follows is read after all of it.
                    .accessibilityElement(children: .contain)
                } else {
                    ForEach(page.claims) { card($0) }
                }
            }
        }
    }

    private func card(_ claim: HomeResidencyQueueClaim) -> some View {
        HomeClaimResidencyCard(
            item: claim,
            isBusy: false,
            onApprove: { review(claim.id, action: .approve) },
            onReject: { review(claim.id, action: .reject) }
        )
    }

    private func review(_ claimId: String, action: HomeResidencyDecision) {
        if model.beginReview(claimId: claimId) { onReview(claimId, action) }
    }
}
