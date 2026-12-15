//
//  InviteeReviewConfirmViewModel+Preview.swift
//  Pantopus
//
//  The review step with made-up bookings, for Xcode's previews.
//

import Foundation

#if DEBUG
extension InviteeReviewConfirmViewModel {
    static func previewFree() -> InviteeReviewConfirmViewModel {
        make(priceCents: nil)
    }

    static func previewPaid() -> InviteeReviewConfirmViewModel {
        SchedulingFeatureFlags.paidEnabled = true
        return make(priceCents: 4800)
    }

    private static func make(priceCents: Int?) -> InviteeReviewConfirmViewModel {
        let viewModel = InviteeReviewConfirmViewModel(
            slug: "ada",
            eventTypeSlug: "intro",
            start: "2026-06-17T16:30:00Z",
            tz: "America/Los_Angeles",
            push: { _ in },
            client: .shared
        )
        let priceJSON = priceCents.map { ", \"price_cents\": \($0), \"currency\": \"usd\"" } ?? ""
        let json = """
        {"page":{"slug":"ada","title":"Maria Kessler","owner_type":"user"},
        "status":"active",
        "eventTypes":[{"id":"et1","name":"Intro call","slug":"intro",
        "default_duration":30,"location_mode":"video",
        "cancellation_window_min":1440\(priceJSON)}]}
        """
        if let data = json.data(using: .utf8), let view = try? JSONDecoder().decode(PublicBookView.self, from: data) {
            viewModel.page = view.page
            viewModel.eventType = view.eventTypes.first
        }
        viewModel.draft = InviteeBookingDraft(firstName: "Maya", lastName: "Chen", email: "maya.chen@gmail.com")
        viewModel.state = .ready
        return viewModel
    }
}
#endif
