//
//  MomentPlayAnswerReport.swift
//  Pantopus
//
//  Reporting what someone wrote on the author's own playable item (CONTRACT 7b): a question box's answer or a board's
//  note, from the author's list of them (`MomentPlayAnswersList`). The words go to the Pantopus team for review (the
//  person isn't told who reported), and that person's answers and notes stop showing to the author. Only while
//  `pulse_reinvented` is on: the list is the new viewer's.
//

import SwiftUI

/// `{ "reason": … }`, one of the report reasons.
struct MomentPlayReportBody: Encodable {
    let reason: String
}

/// "Report" on one row of the author's answers list, with the report reasons.
struct MomentPlayReportButton: View {
    let momentId: String
    let item: MomentPlayItem
    let answerId: String
    /// True while the report is on its way: the list stays until it is known how that went.
    @Binding var isReporting: Bool
    /// The report is in: the list reads again, without that person's rows.
    let onReported: () -> Void
    @State private var asking = false
    @State private var problem: String?

    var body: some View {
        Button("Report") { asking = true }
            .font(.system(size: 13.5, weight: .semibold))
            .buttonStyle(.borderless)
            .disabled(isReporting)
            .accessibilityIdentifier("moments.play.answers.report")
            .confirmationDialog(
                item.kind == .board ? "Report this note?" : "Report this answer?",
                isPresented: $asking,
                titleVisibility: .visible
            ) {
                ForEach(MomentsViewer.reportReasons, id: \.token) { reason in
                    Button(reason.label) { Task { await report(reason.token) } }
                        .accessibilityIdentifier("moments.play.answers.report.\(reason.token)")
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Reports go to the Pantopus team. The person isn't told, and what they write here stops showing to you.")
            }
            .alert(
                "Couldn't send the report",
                isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })
            ) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(problem ?? "")
            }
    }

    private func report(_ reason: String) async {
        guard !isReporting else { return }
        isReporting = true
        defer { isReporting = false }
        do {
            try await StudioPlayAPI.send(
                StudioPlayEndpoints.reportAnswer(postId: momentId, item: item.id, answer: answerId, reason: reason)
            )
            onReported()
        } catch let failure as StudioPlayFailure {
            problem = failure.message("Please try again.")
        } catch {
            problem = MomentsFailure.offline.message
        }
    }
}
