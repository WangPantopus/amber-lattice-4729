//
//  BusinessReviewPresenter.swift
//  Pantopus
//
//  What a business's page does with reviews (business Wave C): write one when
//  the server says there is something to review, see them all, report one.
//  Kept out of `BusinessProfileView`.
//

import SwiftUI

/// The Reviews section's buttons; nil hides one.
struct BusinessReviewActions {
    var onWrite: (@MainActor () -> Void)?
    var onSeeAll: (@MainActor () -> Void)?
    var onReport: (@MainActor (BusinessReviewCard) -> Void)?
}

@Observable
@MainActor
final class BusinessReviewPresenter {
    /// Everyone's reviews of one business.
    struct AllReviews: Identifiable {
        let id: String
        let businessName: String
        let canWrite: Bool
    }

    var writing: BusinessReviewModel?
    var all: AllReviews?
    var reporting: BusinessReviewCard?
    /// What opens once the full list has closed.
    @ObservationIgnored private var next: (@MainActor () -> Void)?

    func actions(for content: BusinessProfileContent, viewModel: BusinessProfileViewModel) -> BusinessReviewActions {
        let name = content.header.displayName
        var actions = BusinessReviewActions()
        let ask = viewModel.reviewAsk
        if let ask {
            actions.onWrite = { self.write(ask, businessName: name) }
        }
        actions.onSeeAll = {
            self.all = AllReviews(id: content.businessId, businessName: name, canWrite: ask != nil)
        }
        if !content.viewerIsOwner {
            actions.onReport = { self.report($0) }
        }
        return actions
    }

    func write(_ ask: EligibleReviewDTO, businessName: String) {
        show { self.writing = BusinessReviewModel(ask: ask, businessName: businessName) }
    }

    func report(_ card: BusinessReviewCard) {
        show { self.reporting = card }
    }

    func allClosed() {
        let open = next
        next = nil
        open?()
    }

    /// Opens it now, or once the full list has closed.
    private func show(_ open: @escaping @MainActor () -> Void) {
        guard all != nil else { return open() }
        next = open
        all = nil
    }
}

struct BusinessReviewSheets: ViewModifier {
    @Bindable var presenter: BusinessReviewPresenter
    let viewModel: BusinessProfileViewModel

    func body(content: Content) -> some View {
        content
            .sheet(item: $presenter.writing) { model in
                BusinessReviewSheet(
                    model: model,
                    onPosted: { _ in
                        presenter.writing = nil
                        viewModel.toastMessage = "Thanks! Your review is posted."
                        // The list and the rating, as the server now has them.
                        Task { await viewModel.refresh() }
                    },
                    onClose: { message in
                        presenter.writing = nil
                        guard let message else { return }
                        viewModel.toastMessage = message
                        Task { await viewModel.refresh() }
                    }
                )
            }
            .sheet(item: $presenter.all, onDismiss: { presenter.allClosed() }, content: { target in
                BusinessReviewsSheet(
                    businessId: target.id,
                    businessName: target.businessName,
                    onWrite: target.canWrite ? { writeFromList(target.businessName) } : nil,
                    onReport: { presenter.report($0) },
                    onClose: { presenter.all = nil }
                )
            })
            .sheet(item: $presenter.reporting) { card in
                ReportUserSheet(
                    userId: card.reviewerId ?? "",
                    handle: nil,
                    displayName: card.reviewerName,
                    reviewId: card.id,
                    onClose: { presenter.reporting = nil },
                    onSubmitted: {
                        presenter.reporting = nil
                        viewModel.toastMessage = "Report received"
                    }
                )
            }
            // A review reminder opened this page: the review opens once there is one to write.
            .onChange(of: viewModel.reviewAsk) { _, ask in
                guard let ask, case let .loaded(page) = viewModel.state,
                      BusinessReviewAsk.takeWanted(for: [page.businessId, page.header.handle]) else { return }
                presenter.write(ask, businessName: page.header.displayName)
            }
    }

    private func writeFromList(_ businessName: String) {
        guard let ask = viewModel.reviewAsk else { return }
        presenter.write(ask, businessName: businessName)
    }
}
