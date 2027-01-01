//
//  ListingReport.swift
//  Pantopus
//
//  "Report listing", in the menu of somebody else's listing. It goes to Pantopus and never to the seller.
//

import SwiftUI

/// The reasons `reportListingSchema` takes (`backend/routes/listings.js`), in the website's order.
enum ListingReportReason: String, CaseIterable {
    case spam, harassment, inappropriate, scam, prohibited, counterfeit, other

    var label: String {
        switch self {
        case .spam: "Spam or misleading"
        case .harassment: "Harassment or bullying"
        case .inappropriate: "Inappropriate content"
        case .scam: "Scam or fraud"
        case .prohibited: "Prohibited item"
        case .counterfeit: "Counterfeit item"
        case .other: "Something else"
        }
    }
}

extension ContentDetailOverflowItem {
    static func reportListing(_ action: @escaping @MainActor () -> Void) -> ContentDetailOverflowItem {
        ContentDetailOverflowItem(label: "Report listing", icon: .flag, identifier: "listingDetail.report", action: action)
    }
}

struct ReportsListing: ViewModifier {
    let listingId: String
    @Binding var isPresented: Bool
    @Binding var toast: ToastMessage?
    var client: APIClient = .shared

    @State private var errorText: String?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented) {
            ReportReasonsSheet(
                title: "Report this listing",
                place: "listingDetail",
                reasons: ListingReportReason.allCases.map { ReportChoice(id: $0.rawValue, label: $0.label) },
                errorText: errorText,
                opensInFull: true,
                onSubmit: send
            ) { isPresented = false }
                .onDisappear { errorText = nil }
        }
    }

    private func send(reason: String, details: String?) async {
        errorText = nil
        do {
            let answer: GigReportResponse = try await client.request(
                ListingsEndpoints.report(id: listingId, body: ReportListingBody(reason: reason, details: details))
            )
            isPresented = false
            let words = answer.alreadyReported == true ? answer.message : nil
            toast = ToastMessage(text: words ?? "Reported. We\u{2019}ll take a look.", kind: .success)
        } catch {
            errorText = (error as? APIError)?.errorDescription ?? "It didn\u{2019}t go through. Try again."
        }
    }
}
