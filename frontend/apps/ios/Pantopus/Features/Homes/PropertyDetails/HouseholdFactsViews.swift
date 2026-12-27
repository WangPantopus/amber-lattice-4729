//
//  HouseholdFactsViews.swift
//  Pantopus
//
//  A household confirms, corrects and adds to a Home's facts, and reports what it
//  can't correct (`backend/services/householdFacts.js`). All of this comes from what
//  the server sends: a server without it, or someone it isn't for, gets nothing new.
//

import SwiftUI

/// What the controls ask of the screen.
struct HouseholdActions {
    let saving: Bool
    let save: ([HouseholdFactChange]) -> Void
    let edit: (HouseholdGroupDTO) -> Void
    let report: (PropertyRecordSection) -> Void
    /// "Is this your layout?": yes, no or undo.
    var answerLayout: (String) -> Void = { _ in }
    /// The Home, for what this device remembers about it (link and confirm).
    var homeId: String = ""
    /// "Add from a document": open the file picker, and where reading stands.
    var addDocument: () -> Void = {}
    var documents = HouseholdDocumentsState()
}

private let otherChip = "__other"

/// "Bedrooms? 1 2 3 4 Other". A tap answers it; Other is the person's own number. Also on Add Home.
struct HouseholdQuestionRow: View {
    let question: HouseholdQuestionDTO
    /// The answer so far, when the field is the screen's own (Add Home).
    var value: String?
    var disabled = false
    let onAnswer: (String) -> Void
    let onOther: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(question.prompt)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
            ChipPicker(
                options: question.options.map { ChipPicker.Option(id: $0.value, label: $0.label) }
                    + [ChipPicker.Option(id: otherChip, label: question.other)],
                selection: selection,
                identifier: "household_question_\(question.key)"
            )
            .disabled(disabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var selection: Binding<String?> {
        Binding(
            get: {
                guard let value, !value.isEmpty else { return nil }
                return question.options.contains { $0.value == value } ? value : otherChip
            },
            set: { chosen in
                if chosen == otherChip {
                    onOther()
                } else if let chosen {
                    onAnswer(chosen)
                }
            }
        )
    }
}

/// The county's own page: a person checks a fact at the source and comes back to confirm it.
struct HouseholdCountyPageLink: View {
    let page: HouseholdCountyPageDTO
    /// Link and confirm: told when the person opens it, so "Is this right?" can wait for them to come back.
    var onOpen: (() -> Void)?

    @Environment(\.openURL) private var openURL

    var body: some View {
        if let url = URL(string: page.url), url.scheme == "https" {
            Button {
                onOpen?()
                openURL(url)
            } label: {
                Text(page.label)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.primary600)
                    .multilineTextAlignment(.leading)
                    .pointerHighlight(outset: Spacing.s1)
            }
            .buttonStyle(.plain)
            .accessibilityRemoveTraits(.isButton)
            .accessibilityAddTraits(.isLink)
            .accessibilityIdentifier("household_countyPage")
        }
    }
}

/// One-tap questions for what the record lacks.
struct HouseholdQuestionsCard: View {
    let household: PropertyHouseholdContent
    let actions: HouseholdActions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            SectionHeader("A few quick questions")
            VStack(alignment: .leading, spacing: Spacing.s4) {
                ForEach(household.questions) { question in
                    HouseholdQuestionRow(
                        question: question,
                        disabled: actions.saving,
                        onAnswer: { actions.save([.correct(question.key, value: $0)]) },
                        onOther: { openFact(question.key) }
                    )
                }
                if let page = household.countyPage, household.countyCheck == nil {
                    HouseholdCountyPageLink(page: page)
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            }
        }
    }

    private func openFact(_ key: String) {
        guard let fact = household.fact(key) else { return }
        actions.edit(HouseholdGroupDTO(single: fact))
    }
}

private extension HouseholdGroupDTO {
    /// The editor for one fact, typed in: Other was the answer.
    init(single fact: HouseholdFactDTO) {
        self.init(
            id: fact.key,
            sectionId: nil,
            title: fact.label,
            lead: nil,
            prompt: nil,
            confirmed: nil,
            fix: nil,
            facts: [fact.typedOnly],
            report: nil,
            reported: nil
        )
    }
}

private extension HouseholdFactDTO {
    var typedOnly: HouseholdFactDTO {
        HouseholdFactDTO(
            key: key,
            label: label,
            value: value,
            current: current,
            note: note,
            input: input,
            unit: unit,
            options: [],
            canUndo: canUndo
        )
    }
}

/// The foot of a record card: "Is this right?", what the household said, "Report a problem".
struct HouseholdGroupFooter: View {
    let group: HouseholdGroupDTO
    let section: PropertyRecordSection
    let actions: HouseholdActions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let confirmed = group.confirmed {
                HStack(spacing: Spacing.s2) {
                    Text(confirmed)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s2)
                    action("Undo", id: "undo") { actions.save([.undoConfirm(group: group.id)]) }
                }
            }
            if let prompt = group.prompt {
                HStack(spacing: Spacing.s3) {
                    Text(prompt)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appText)
                    Spacer(minLength: Spacing.s2)
                    action("Yes", id: "yes") { actions.save([.confirm(group: group.id)]) }
                }
            }
            if let reported = group.reported {
                Text(reported)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let fix = group.fix {
                action(fix, id: "fix") { actions.edit(group) }
            }
            if let report = group.report {
                action(report, id: "report") { actions.report(section) }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
    }

    private func action(_ title: String, id: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            Text(title)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.primary600)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(actions.saving)
        .accessibilityIdentifier("propertyDetails_household_\(group.id)_\(id)")
    }
}

/// "Add details": for what the record has no card for.
struct HouseholdAddDetailsCard: View {
    let group: HouseholdGroupDTO
    let actions: HouseholdActions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let lead = group.lead {
                Text(lead)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button { actions.edit(group) } label: {
                Text(group.fix ?? group.title)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.primary600)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(actions.saving)
            .accessibilityIdentifier("propertyDetails_household_add")
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        }
    }
}

/// "Fix something" and "Add details": tap what's right, or type it.
struct HouseholdFactEditorSheet: View {
    let group: HouseholdGroupDTO
    /// Opened from "Is this right?" after the county's page: what's saved is checked there, the facts left as they were too.
    var checkGroup: String?
    let onSave: ([HouseholdFactChange]) async -> Bool
    /// What the server said when it refused the save, read right after it.
    var refusal: () -> String? = { nil }

    @Environment(\.dismiss) private var dismiss
    /// The refusal's words, and the one of many boxes they are about: "Year built: Use a year between 1600 and 2100."
    @State private var wrong: (key: String, words: String)?
    @State private var drafts: [String: String] = [:]
    @State private var typing: Set<String> = []
    @State private var saving = false
    @State private var failed = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The Duo's fold where it runs down the sheet.
    @State private var hinge: PlaceHinge?

    /// More than a few facts: the sheet is page-wide on an iPad, with the facts two across.
    static func laysOutAcross(_ group: HouseholdGroupDTO) -> Bool {
        group.facts.count > 3
    }

    private var changes: [HouseholdFactChange] {
        group.facts.compactMap { fact in
            guard let value = drafts[fact.key]?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty,
                  value != fact.current else { return nil }
            return checkGroup == nil ? .correct(fact.key, value: value) : .correctFromCountyPage(fact.key, value: value)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { page in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s5) {
                        Text(group.lead ?? "Tap what's right. The county's own record stays as it is.")
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        if failed, wrong == nil {
                            Text("Couldn't save that. Check it and try again.")
                                .pantopusTextStyle(.small)
                                .foregroundStyle(Theme.Color.error)
                                .accessibilityIdentifier("household_editor_error")
                        }
                        facts
                    }
                    .padding(Spacing.s4)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                // A form of many boxes may have the wrong one out of sight.
                .onChange(of: wrong?.key) { _, key in
                    if let key { withAnimation { page.scrollTo(key, anchor: .center) } }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg.ignoresSafeArea())
            .navigationTitle(group.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(saving)
                        .accessibilityIdentifier("household_editor_cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: saveChanges)
                        .disabled(changes.isEmpty || saving)
                        .accessibilityIdentifier("household_editor_save")
                }
            }
        }
        // Not over something changed; nor, on a phone too, while it is being saved: only it says when that failed.
        .keepsTypedWords(!changes.isEmpty, isBusy: saving)
        .closesOnEscape(enabled: changes.isEmpty && !saving) { dismiss() }
        .sendsOnCommandReturn("Save", enabled: !changes.isEmpty, isSending: saving, perform: saveChanges)
    }

    /// One under the other on phones; two across where a big screen's sheet holds them.
    @ViewBuilder private var facts: some View {
        if WideLayout.mayBeBigScreen, Self.laysOutAcross(group) {
            // Down the left and then down the right, one side of the Duo's fold each; a fact that opens to be typed in
            // pushes only what is under it.
            let left = (group.facts.count + 1) / 2
            PlaceColumnsLayout(
                splits: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize,
                hinge: hinge,
                minimumColumn: 288
            ) {
                ForEach(Array(group.facts.enumerated()), id: \.element.id) { index, fact in
                    let gap = index == 0 ? 0 : Spacing.s5
                    factField(fact)
                        .padding(.top, gap)
                        .placeColumn(index < left ? .leading : .trailing, order: index, trimsTop: gap)
                }
            }
            .readsPlaceHinge($hinge)
        } else {
            ForEach(group.facts) { factField($0) }
        }
    }

    private func saveChanges() {
        Task { await save(checkGroup.map { changes + [.confirm(group: $0)] } ?? changes) }
    }

    private func save(_ changes: [HouseholdFactChange]) async {
        saving = true
        failed = false
        wrong = nil
        let saved = await onSave(changes)
        saving = false
        if saved { return dismiss() }
        failed = true
        guard let words = refusal(), let fact = group.facts.first(where: { words.hasPrefix("\($0.label): ") }) else { return }
        wrong = (fact.key, words)
        AccessibilityNotification.Announcement(words).post()
    }

    private func factField(_ fact: HouseholdFactDTO) -> some View {
        let value = drafts[fact.key] ?? fact.current
        let known = fact.options.contains { $0.value.caseInsensitiveCompare(value) == .orderedSame }
        let showsField = fact.options.isEmpty || typing.contains(fact.key) || (!value.isEmpty && !known)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack {
                Text(fact.label)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if fact.canUndo {
                    Button("Undo") { Task { await save([.undo(fact.key)]) } }
                        .font(Theme.Font.role(.small))
                        .foregroundStyle(Theme.Color.primary600)
                        .buttonStyle(.plain)
                        .disabled(saving)
                        .accessibilityIdentifier("household_fact_\(fact.key)_undo")
                }
            }
            if !fact.options.isEmpty {
                ChipPicker(
                    options: fact.options.map { ChipPicker.Option(id: $0.value, label: $0.label) }
                        + [ChipPicker.Option(id: otherChip, label: "Other")],
                    selection: chipSelection(fact, value: value, known: known, showsField: showsField),
                    identifier: "household_fact_\(fact.key)"
                )
            }
            if showsField {
                TextField(fact.unit ?? "", text: Binding(
                    get: { drafts[fact.key] ?? fact.current },
                    set: { drafts[fact.key] = $0 }
                ))
                .font(Theme.Font.role(.small))
                .foregroundStyle(Theme.Color.appText)
                .keyboardType(fact.input == "text" ? .default : fact.input == "decimal" ? .decimalPad : .numberPad)
                .autocorrectionDisabled(fact.input != "text")
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                }
                .accessibilityLabel(fact.label)
                .accessibilityIdentifier("household_fact_\(fact.key)_field")
            }
            if let wrong, wrong.key == fact.key {
                Text(wrong.words)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("household_fact_\(fact.key)_wrong")
            }
            if let note = fact.note {
                Text(note)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        .id(fact.key)
    }

    private func chipSelection(_ fact: HouseholdFactDTO, value: String, known: Bool, showsField: Bool) -> Binding<String?> {
        Binding(
            get: {
                if showsField { return otherChip }
                return known ? fact.options.first { $0.value.caseInsensitiveCompare(value) == .orderedSame }?.value : nil
            },
            set: { chosen in
                if chosen == otherChip {
                    typing.insert(fact.key)
                } else if let chosen {
                    typing.remove(fact.key)
                    drafts[fact.key] = chosen
                }
            }
        )
    }
}
