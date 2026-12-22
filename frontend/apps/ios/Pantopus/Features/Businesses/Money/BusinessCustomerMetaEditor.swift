//
//  BusinessCustomerMetaEditor.swift
//  Pantopus
//
//  Wave F (spec §4.2, §5.3; founder decision F2): the team's private tags (at most five, from the presets or typed)
//  and service note (at most 500 characters) on one customer, saved with `PATCH …/customers/:userId/meta`. Only the
//  business's team sees them, and they are wiped when the person hides from the business or a block stands. A member
//  who may not edit them sees them read-only.
//

import SwiftUI

@MainActor
struct BusinessCustomerMetaEditor: View {
    let viewModel: BusinessCustomerHistoryViewModel
    let canEdit: Bool
    /// Saved: the host updates the list's row and says so.
    let onSaved: @MainActor (BusinessCustomerDTO) -> Void

    @State private var tags: [String] = []
    @State private var note = ""
    @State private var typedTag = ""
    @State private var error: String?
    @State private var loadedFor: String?
    @FocusState private var noteFocused: Bool

    private typealias Model = BusinessCustomerHistoryViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Tags & private note")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if canEdit {
                editor
            } else {
                readOnly
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("customerHistory.meta")
        .onAppear(perform: takeSaved)
        .onChange(of: viewModel.customer) { _, _ in takeSaved() }
        // On a big screen the menu and the list are one tap away: they ask before typing here is dropped.
        .swipeBackDisabled(WideLayout.isBigScreen && canEdit && holdsTyping)
        .hasUnsavedChanges(canEdit && holdsTyping)
        .sendsOnCommandReturn("Save tags & note", enabled: canEdit && canSave, isSending: viewModel.isSavingMeta) {
            Task { await save() }
        }
    }

    // MARK: - Read-only

    @ViewBuilder private var readOnly: some View {
        let customer = viewModel.customer
        if customer.tags.isEmpty, customer.privateNote == nil {
            Text("No tags or note yet.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        if !customer.tags.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(customer.tags, id: \.self) { tag in CustomerTagPill(text: tag) }
            }
        }
        if let note = customer.privateNote {
            Text(note)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("customerHistory.note")
        }
    }

    // MARK: - Editing

    @ViewBuilder private var editor: some View {
        if !tags.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(tags, id: \.self) { tag in
                    Button { tags.removeAll { $0 == tag } } label: {
                        HStack(spacing: Spacing.s1) {
                            Text(tag).scaledFont(13, weight: .semibold)
                            Icon(.x, size: 11, strokeWidth: 2.6, color: Theme.Color.business)
                        }
                        .foregroundStyle(Theme.Color.business)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 6)
                        .background(Theme.Color.businessBg)
                        .clipShape(Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove tag \(tag)")
                    .accessibilityIdentifier("customerHistory.tag.\(tag)")
                }
            }
        }
        if tags.count < Model.maxTags {
            presets
            addTagField
        } else {
            Text("Five tags is the most a customer can have.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        noteField
        Text("Visible only to your team. Do not enter personal contact info or addresses.")
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("customerHistory.metaHelper")
        if let error {
            Text(error)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("customerHistory.metaError")
        }
        PrimaryButton(
            title: "Save tags & note",
            isLoading: viewModel.isSavingMeta,
            isEnabled: canSave
        ) { await save() }
            .accessibilityIdentifier("customerHistory.saveMeta")
    }

    @ViewBuilder private var presets: some View {
        let open = Model.presetTags.filter { preset in !tags.contains { $0.caseInsensitiveCompare(preset) == .orderedSame } }
        if !open.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(open, id: \.self) { preset in
                    Button { add(preset) } label: {
                        HStack(spacing: Spacing.s1) {
                            Icon(.plus, size: 11, strokeWidth: 2.6, color: Theme.Color.appTextSecondary)
                            Text(preset).scaledFont(13)
                        }
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 6)
                        .overlay(Capsule().stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                        .pointerHighlight(cornerRadius: Radii.pill)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Add tag \(preset)")
                    .accessibilityIdentifier("customerHistory.preset.\(preset)")
                }
            }
        }
    }

    private var addTagField: some View {
        let cleaned = Model.cleanTag(typedTag)
        return HStack(spacing: Spacing.s2) {
            TextField("Add a tag", text: $typedTag)
                .scaledFont(15)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit { if let cleaned { add(cleaned) } }
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("customerHistory.tagField")
            Button {
                if let cleaned { add(cleaned) }
            } label: {
                Text("Add")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(cleaned == nil ? Theme.Color.appTextMuted : Theme.Color.business)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .disabled(cleaned == nil)
            .accessibilityIdentifier("customerHistory.addTag")
        }
        .overlay(alignment: .bottomLeading) {
            if !typedTag.trimmingCharacters(in: .whitespaces).isEmpty, cleaned == nil {
                Text("Letters, numbers, spaces and hyphens; up to 24.")
                    .scaledFont(11.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .offset(y: 18)
            }
        }
        .padding(.bottom, typedTag.isEmpty || cleaned != nil ? 0 : Spacing.s4)
    }

    private var noteField: some View {
        VStack(alignment: .trailing, spacing: Spacing.s1) {
            TextField("A private note for your team", text: $note, axis: .vertical)
                .scaledFont(15)
                .lineLimit(3...8)
                .focused($noteFocused)
                .padding(Spacing.s3)
                .typesInFieldOnTap($noteFocused)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .onChange(of: note) { _, text in
                    if text.count > Model.maxNoteLength { note = String(text.prefix(Model.maxNoteLength)) }
                }
                .accessibilityIdentifier("customerHistory.noteField")
            Text("\(note.count)/\(Model.maxNoteLength)")
                .scaledFont(11.5)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextMuted)
                .accessibilityLabel("\(note.count) of \(Model.maxNoteLength) characters")
        }
    }

    // MARK: - Actions

    private var isDirty: Bool {
        let saved = viewModel.customer
        return tags != saved.tags || note.trimmingCharacters(in: .whitespacesAndNewlines) != (saved.privateNote ?? "")
    }

    private var canSave: Bool {
        isDirty && note.count <= Model.maxNoteLength
    }

    /// Something here isn't saved, a tag typed and not added included. Nothing is until the fields are filled.
    private var holdsTyping: Bool {
        loadedFor != nil && (isDirty || !typedTag.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private func takeSaved() {
        // A save or a fresh read replaces the fields; typing in progress for the same person is kept otherwise.
        let customer = viewModel.customer
        let key = "\(customer.userId)|\(customer.tags.joined(separator: ","))|\(customer.privateNote ?? "")"
        guard key != loadedFor else { return }
        loadedFor = key
        tags = customer.tags
        note = customer.privateNote ?? ""
    }

    private func add(_ tag: String) {
        guard tags.count < Model.maxTags,
              !tags.contains(where: { $0.caseInsensitiveCompare(tag) == .orderedSame }) else {
            typedTag = ""
            return
        }
        tags.append(tag)
        typedTag = ""
    }

    private func save() async {
        Keyboard.close()
        error = nil
        if let failure = await viewModel.saveMeta(tags: tags, note: note) {
            error = failure
        } else {
            onSaved(viewModel.customer)
        }
    }
}

/// One of the team's tags on a customer.
struct CustomerTagPill: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(Theme.Color.business)
            .lineLimit(1)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Theme.Color.businessBg)
            .clipShape(Capsule())
    }
}
