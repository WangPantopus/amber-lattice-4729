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
        show { self.open(BusinessReviewModel(ask: ask, businessName: businessName)) }
    }

    /// One asked for while the app was showing something else of its own never came up: it makes way for this one.
    private func open(_ model: BusinessReviewModel) {
        guard writing != nil else {
            writing = model
            return
        }
        writing = nil
        Task {
            try? await Task.sleep(for: .milliseconds(100))
            writing = model
        }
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
            .sheet(item: $presenter.writing) { writing($0) }
            .sheet(item: $presenter.all, onDismiss: { presenter.allClosed() }, content: { all($0) })
            .sheet(item: $presenter.reporting) { reporting($0) }
            // A review reminder opened this page: the review opens once there is one to write.
            .onChange(of: viewModel.reviewAsk) { _, ask in openWanted(ask) }
    }

    private func writing(_ model: BusinessReviewModel) -> some View {
        BusinessReviewSheet(
            model: model,
            onPosted: { _ in closed("Thanks! Your review is posted.") },
            onClose: { message in closed(message) }
        )
    }

    /// Says what happened, and reads the list and the rating as the server now has them.
    private func closed(_ message: String?) {
        presenter.writing = nil
        guard let message else { return }
        viewModel.toastMessage = message
        Task { await viewModel.refresh() }
    }

    private func all(_ target: BusinessReviewPresenter.AllReviews) -> some View {
        BusinessReviewsSheet(
            businessId: target.id,
            businessName: target.businessName,
            onWrite: writer(for: target),
            onReport: { presenter.report($0) },
            onClose: { presenter.all = nil }
        )
    }

    /// "Write a review" from the full list, when there is something to review.
    private func writer(for target: BusinessReviewPresenter.AllReviews) -> (@MainActor () -> Void)? {
        guard target.canWrite else { return nil }
        return {
            guard let ask = viewModel.reviewAsk else { return }
            presenter.write(ask, businessName: target.businessName)
        }
    }

    private func reporting(_ card: BusinessReviewCard) -> some View {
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

    private func openWanted(_ ask: EligibleReviewDTO?) {
        guard let ask, case let .loaded(page) = viewModel.state,
              BusinessReviewAsk.takeWanted(for: [page.businessId, page.header.handle]) else { return }
        let name = page.header.displayName
        Task {
            // Whatever the app was showing over the last screen closes first.
            try? await Task.sleep(for: .milliseconds(700))
            presenter.write(ask, businessName: name)
        }
    }
}
