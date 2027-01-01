//
//  ChatReportUserSheet.swift
//  Pantopus
//
//  "Report" from a conversation's details: a reason and a few words, to `POST /api/users/:userId/report`.
//

import SwiftUI

/// Reason picker + optional details for `POST /api/users/:userId/report`
/// (route `backend/routes/users.js:4153`, validator `:4137`). Person
/// threads only — submission goes through
/// `ChatConversationViewModel.reportCounterparty(reason:details:)`.
struct ChatReportUserSheet: View {
    let viewModel: ChatConversationViewModel
    let firstName: String

    @Environment(\.dismiss) private var dismiss
    @State private var submitted = false
    @State private var failedPresented = false

    /// Backend reason code → friendly label, in display order. Codes
    /// match the validator's enum at `backend/routes/users.js:4137`.
    private static let reasons: [(code: String, label: String)] = [
        ("spam", "Spam"),
        ("harassment", "Harassment or bullying"),
        ("inappropriate", "Inappropriate content"),
        ("misinformation", "Misinformation"),
        ("safety", "Safety concern"),
        ("other", "Something else")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            header
            if submitted {
                successBody
            } else {
                formBody
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .alert("Couldn't send your report", isPresented: $failedPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Something went wrong on our end. Please try again.")
        }
        .sendsOnCommandReturn("Submit report", enabled: !submitted && selectedReason != nil, isSending: viewModel.isReporting) {
            Task { await submit() }
        }
        // The thread keeps what was typed, so closing drops nothing. A report on its way keeps the form: only it says
        // when that failed.
        .mailClosesOnEscape(dropsWords: viewModel.isReporting) { dismiss() }
        .keepsTypedWords(false, isBusy: viewModel.isReporting)
        .accessibilityIdentifier("chatReportUserSheet")
    }

    private var header: some View {
        HStack {
            Text("Report \(firstName)")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
            Button { dismiss() } label: {
                Icon(.x, size: 16, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .disabled(viewModel.isReporting)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("chatReportClose")
        }
    }

    private var formBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Your report is confidential — \(firstName) won't know who flagged the conversation.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    ForEach(Self.reasons, id: \.code) { reason in
                        reasonRow(reason.code, reason.label)
                    }
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("DETAILS (OPTIONAL)")
                        .font(.system(size: 10.5, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.Color.appTextMuted)
                    TextField("Anything else we should know?", text: details, axis: .vertical)
                        .font(.system(size: 13.5))
                        .lineLimit(3...6)
                        .padding(Spacing.s3)
                        .typesInFieldOnTap()
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityIdentifier("chatReportDetails")
                }
                submitButton
            }
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s6)
        }
    }

    /// What was chosen and typed, kept by the thread (`ChatConversationViewModel.reportReason`).
    private var selectedReason: String? {
        viewModel.reportReason
    }

    private var details: Binding<String> {
        Binding(get: { viewModel.reportDetails }, set: { viewModel.reportDetails = $0 })
    }

    private func reasonRow(_ code: String, _ label: String) -> some View {
        Button {
            viewModel.reportReason = code
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(
                    selectedReason == code ? .checkCircle : .circle,
                    size: 16,
                    strokeWidth: 2.2,
                    color: selectedReason == code ? Theme.Color.primaryInk : Theme.Color.appTextMuted
                )
                Text(label)
                    .font(.system(size: 13.5, weight: selectedReason == code ? .semibold : .regular))
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges()
        .accessibilityAddTraits(selectedReason == code ? .isSelected : [])
        .accessibilityIdentifier("chatReportReason_\(code)")
    }

    private var submitButton: some View {
        Button {
            Task { await submit() }
        } label: {
            HStack(spacing: Spacing.s2) {
                if viewModel.isReporting {
                    ProgressView().tint(Theme.Color.appTextInverse)
                }
                Text("Submit report")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 48)
            .background(selectedReason == nil ? Theme.Color.appTextMuted : Theme.Color.primarySolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.lg)
        .disabled(selectedReason == nil || viewModel.isReporting)
        .accessibilityIdentifier("chatReportSubmit")
    }

    private var successBody: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.checkCircle, size: 28, strokeWidth: 2.2, color: Theme.Color.success)
                .frame(width: 56, height: 56)
                .background(Theme.Color.successBg)
                .clipShape(Circle())
            Text("Report submitted — thanks for keeping Pantopus safe")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s10)
        .accessibilityIdentifier("chatReportSuccess")
    }

    private func submit() async {
        guard let reason = selectedReason else { return }
        let trimmed = String(viewModel.reportDetails.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1000))
        let ok = await viewModel.reportCounterparty(
            reason: reason,
            details: trimmed.isEmpty ? nil : trimmed
        )
        if ok {
            submitted = true
            viewModel.reportReason = nil
            viewModel.reportDetails = ""
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            dismiss()
        } else {
            failedPresented = true
        }
    }
}
