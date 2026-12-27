//
//  SupportTrainReport.swift
//  Pantopus
//
//  "Report", in the menu of somebody else's Support Train. It goes to Pantopus and never to its organizer.
//

import SwiftUI

struct ReportsSupportTrain: ViewModifier {
    let trainId: String
    @Binding var isPresented: Bool
    /// What to say once it is sent.
    @Binding var toast: String?
    var client: APIClient = .shared

    @State private var errorText: String?

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented) {
            ReportReasonsSheet(
                title: "Report this Support Train",
                place: "supportTrainDetail",
                reasons: GigReportReason.allCases.map { ReportChoice(id: $0.rawValue, label: $0.label) },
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
                SupportTrainActionsEndpoints.report(supportTrainId: trainId, reason: reason, details: details)
            )
            isPresented = false
            let words = answer.alreadyReported == true ? answer.message : nil
            toast = words ?? "Reported. We\u{2019}ll take a look."
        } catch {
            errorText = (error as? APIError)?.errorDescription ?? "It didn\u{2019}t go through. Try again."
        }
    }
}
