//
//  HouseholdReportSheet.swift
//  Pantopus
//
//  "Report a problem" with a section of the Home's record on Property details.
//

import SwiftUI

/// "Report a problem": it reaches review, and the page stays as it is.
struct HouseholdReportSheet: View {
    let section: PropertyRecordSection
    let onSend: (String?, String?) async -> Bool

    @Environment(\.dismiss) private var dismiss
    @State private var field: String?
    @State private var note = ""
    @State private var sending = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text("We'll check it against the county's record. This page stays as it is until the county's record changes.")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if failed {
                        Text("Couldn't send that. Please try again.")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.error)
                    }
                    Text("What looks wrong?")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appText)
                    ChipPicker(
                        options: section.rows.map { ChipPicker.Option(id: $0.id, label: $0.label) },
                        selection: $field,
                        identifier: "household_report_field"
                    )
                    Text("Anything to add? (optional)")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appText)
                    TextField("", text: $note, axis: .vertical)
                        .lineLimit(3...6)
                        .font(Theme.Font.role(.small))
                        .foregroundStyle(Theme.Color.appText)
                        .padding(Spacing.s3)
                        .typesInFieldOnTap()
                        .background(Theme.Color.appSurface)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .overlay {
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .stroke(Theme.Color.appBorder, lineWidth: 1)
                        }
                        .accessibilityLabel("Anything to add")
                        .accessibilityIdentifier("household_report_note")
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg.ignoresSafeArea())
            .navigationTitle("Report a problem")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(sending)
                        .accessibilityIdentifier("household_report_cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { Task { await send() } }
                        .disabled(sending)
                        .accessibilityIdentifier("household_report_send")
                }
            }
        }
        .sendsOnCommandReturn("Send", enabled: true, isSending: sending) { Task { await send() } }
        .keepsTypedWords(!note.isEmpty, isBusy: sending)
        .closesOnEscape("Cancel", enabled: !sending && note.isEmpty) { dismiss() }
    }

    private func send() async {
        sending = true
        failed = false
        let text = String(note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(500))
        let sent = await onSend(field, text.isEmpty ? nil : text)
        sending = false
        if sent { dismiss() } else { failed = true }
    }
}
