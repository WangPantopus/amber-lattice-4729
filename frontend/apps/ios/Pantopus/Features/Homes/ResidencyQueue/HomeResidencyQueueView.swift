import SwiftUI

/// A request open beside the queue on a big screen.
struct HomeResidencyRequest: Hashable {
    let claimId: String
}

/// People asking to join the Home, oldest first. On a big screen the requests are a list and the one being reviewed
/// stands beside it, the first one from the start; phones and narrow windows review in a sheet (`onReview`).
@MainActor
struct HomeResidencyQueueView: View {
    let model: HomeResidencyQueueViewModel
    @Binding var opened: HomeResidencyRequest?
    let onReview: (String, HomeResidencyDecision) -> Void
    /// A review beside the queue was decided or put away.
    let onDecided: () -> Void
    /// The decision last saved beside the queue: a tap on another request goes on from it, as its Done does.
    @State private var decidedRequest: String?

    var body: some View {
        Group {
            // Picked by device, which a fold doesn't change.
            if WideLayout.mayBeBigScreen, showsReviewBeside {
                ListBesideDetail(
                    opened: $opened,
                    // The first request opens by itself: there is nothing to ask for.
                    hasRows: false,
                    onItemChanged: {
                        onDecided()
                        Task { await model.refresh() }
                    },
                    list: { beside in
                        queue(beside: beside)
                            .onChange(of: beside ? firstClaimId : nil, initial: true) { _, first in
                                if opened == nil, let first { opened = HomeResidencyRequest(claimId: first) }
                            }
                    },
                    detail: { request in
                        HomeResidencyReviewView(
                            model: .live(homeId: model.identity.homeId, claimId: request.claimId),
                            toldOf: $decidedRequest
                        )
                    },
                    placeholder: { EmptyView() }
                )
            } else {
                queue(beside: false)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeResidencyQueue")
    }

    /// An empty queue, or one that couldn't be read, has the page to itself; a review still open keeps its place.
    private var showsReviewBeside: Bool {
        if opened != nil { return true }
        return switch model.state {
        case .loading: true
        case let .ready(page): !page.claims.isEmpty
        case .failure: false
        }
    }

    private var claims: [HomeResidencyQueueClaim] {
        guard case let .ready(page) = model.state else { return [] }
        return page.claims
    }

    private var firstClaimId: String? {
        claims.first?.id
    }

    private func openReview(_ claim: HomeResidencyQueueClaim) {
        if model.canReview(claimId: claim.id) { opened = HomeResidencyRequest(claimId: claim.id) }
    }

    @ViewBuilder private func queue(beside: Bool) -> some View {
        if case let .ready(page) = model.state, page.claims.isEmpty {
            VStack {
                content(beside: beside)
                reloadButton
            }
        } else {
            ScrollView {
                VStack(spacing: Spacing.s3) {
                    content(beside: beside)
                    reloadButton
                }.padding(Spacing.s4).frame(maxWidth: .infinity, alignment: .leading)
            }
            .refreshable { await model.refresh() }
            .listKeys(claims, opened: opened?.claimId, isOn: beside, open: openReview)
        }
    }

    @ViewBuilder private var reloadButton: some View {
        if model.isCurrent {
            Button { Task { await model.refresh() } } label: {
                Text("Reload current requests").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
            }
            .accessibilityIdentifier("homeResidencyQueue.reload")
        }
    }

    @ViewBuilder private func content(beside: Bool) -> some View {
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
                ForEach(page.claims) { claim in
                    if beside { row(claim) } else { card(claim) }
                }
            }
        }
    }

    /// A request in the list beside its review: who, as what and since when. The review has the decision.
    private func row(_ claim: HomeResidencyQueueClaim) -> some View {
        let isOpened = opened?.claimId == claim.id
        return Button { openReview(claim) } label: {
            HomeClaimResidencyCard(item: claim, isBusy: false, showsActions: false, onApprove: {}, onReject: {})
                .overlay {
                    if isOpened {
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.primary600, lineWidth: 2)
                    }
                }
                .listKeyHighlight(claim.id)
                .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpened ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("homeResidencyQueue.request.\(claim.id)")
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
