//
//  AssistantMemoryPane.swift
//  Pantopus
//
//  Settings → What Pantopus remembers on a big screen: the fact opened from
//  the list is edited beside it (the big screens build, 2026-12-20). Phones
//  edit in the sheet, with the same field.
//

import SwiftUI

/// A fact's words being edited, their count, and why they couldn't be saved: the sheet's and the pane's.
struct AssistantMemoryFields: View {
    @Binding var text: String
    let count: Int
    let error: String?
    let focused: FocusState<Bool>.Binding

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            TextField("What Pantopus should remember", text: $text, axis: .vertical)
                .lineLimit(3...8)
                .font(Theme.Font.role(.body))
                .foregroundStyle(Theme.Color.appText)
                .padding(Spacing.s3)
                .typesInFieldOnTap(focused)
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(error == nil ? Theme.Color.appBorder : Theme.Color.error, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .focused(focused)
                .accessibilityIdentifier("memory.editor.field")
            HStack(alignment: .top) {
                if let error {
                    Text(error)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("memory.editor.error")
                }
                Spacer(minLength: Spacing.s2)
                Text("\(count)/280")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(count > 280 ? Theme.Color.error : Theme.Color.appTextMuted)
            }
            Text(AssistantMemoryViewModel.headerLine)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s4)
    }
}

/// The editor beside the list on a big screen, with its own Cancel and Save.
struct AssistantMemoryPane: View {
    let row: AssistantMemoryViewModel.Row
    /// The words typed and not saved; nil while they are as saved.
    @Binding var draft: String?
    /// Why the words couldn't be saved. Kept with the draft, so it is still there when the fact is opened again.
    @Binding var error: String?
    /// A save or a delete of this fact is still running, from this pane or an earlier one.
    let isBusy: Bool
    let onSave: (String) async -> String?
    let onClose: () -> Void
    @State private var isSaving = false
    @FocusState private var focused: Bool

    private var text: Binding<String> {
        // Back at the saved words there is no draft, but while a save runs those are about to change: they stay typed.
        Binding(get: { draft ?? row.fact }, set: { draft = $0 == row.fact && !isSaving && !isBusy ? nil : $0 })
    }

    private var trimmed: String {
        text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                AssistantMemoryFields(text: text, count: trimmed.count, error: error, focused: $focused)
                Text(row.caption)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
            }
        }
        .readableColumn()
        .background(Theme.Color.appBg)
        .sendsOnCommandReturn("Save", enabled: canSave, isSending: isSaving) { Task { await save() } }
        .mailClosesOnEscape("Cancel", dropsWords: draft != nil, perform: cancel)
        .onChange(of: draft) { _, _ in error = nil }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("memory.pane")
    }

    private var bar: some View {
        HStack(spacing: Spacing.s3) {
            Button("Cancel", action: cancel)
                .foregroundStyle(Theme.Color.primaryInk)
                .pointerHighlightsWords()
                .accessibilityIdentifier("memory.editor.cancel")
            Spacer(minLength: Spacing.s0)
            Text("Edit")
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            Button(isSaving ? "Saving\u{2026}" : "Save") {
                Task { await save() }
            }
            .fontWeight(.semibold)
            .foregroundStyle(canSave ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
            .pointerHighlightsWords()
            .disabled(!canSave)
            .accessibilityIdentifier("memory.editor.save")
        }
        .font(.system(size: 16))
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .frame(minHeight: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .topBarSpansWindow()
    }

    private var canSave: Bool {
        !isSaving && !isBusy && trimmed.count >= 3 && trimmed.count <= 280 && trimmed != row.fact
    }

    private func cancel() {
        draft = nil
        error = nil
        onClose()
    }

    private func save() async {
        let sent = trimmed
        isSaving = true
        defer { isSaving = false }
        if let message = await onSave(sent) {
            // Cancelled meanwhile: no words are left for the reason to be about.
            if draft != nil { error = message }
            return
        }
        // Words typed while it saved stay in the open editor, to be saved too.
        guard let draft, draft.trimmingCharacters(in: .whitespacesAndNewlines) == sent else { return }
        self.draft = nil
        onClose()
    }
}

/// The one-field editor for a fact's words.
struct AssistantMemoryEditor: View {
    let row: AssistantMemoryViewModel.Row
    let onSave: (String) async -> String?
    let onCancel: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @State private var error: String?
    @State private var isSaving = false
    @FocusState private var focused: Bool
    /// The bar, a fact of five lines, its count and the note: an iPad's card can't read it through the stack.
    @ScaledMetric(relativeTo: .body) private var formHeight: CGFloat = 290

    init(
        row: AssistantMemoryViewModel.Row,
        draft: String?,
        onSave: @escaping (String) async -> String?,
        onCancel: @escaping () -> Void
    ) {
        self.row = row
        self.onSave = onSave
        self.onCancel = onCancel
        _text = State(initialValue: draft ?? row.fact)
    }

    private var trimmed: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSave: Bool {
        !isSaving && trimmed.count >= 3 && trimmed.count <= 280 && trimmed != row.fact
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                AssistantMemoryFields(text: $text, count: trimmed.count, error: error, focused: $focused)
            }
            .background(Theme.Color.appBg)
            .sendsOnCommandReturn("Save", enabled: canSave, isSending: isSaving) { Task { await save() } }
            .mailClosesOnEscape("Cancel", dropsWords: text != row.fact, perform: cancel)
            .navigationTitle("Edit")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: cancel)
                        .disabled(isSaving)
                        .accessibilityIdentifier("memory.editor.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "Saving\u{2026}" : "Save") {
                        Task { await save() }
                    }
                    .disabled(!canSave)
                    .accessibilityIdentifier("memory.editor.save")
                }
            }
        }
        .frame(idealHeight: formHeight)
        // While it is being saved it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(text != row.fact, isBusy: isSaving)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .onAppear { focused = true }
        .onChange(of: text) { _, _ in error = nil }
    }

    private func cancel() {
        onCancel()
        dismiss()
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        if let message = await onSave(trimmed) {
            error = message
        } else {
            dismiss()
        }
    }
}
