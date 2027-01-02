//
//  CatalogSizeCounts.swift
//  Pantopus
//
//  A count for each size (or flavor, or color) of an item (`docs/product/stock-by-size/api.md`): what the item's form holds
//  of it, what it sends, and its switch and number fields. Web's `SizeCounts.tsx`, Android's `CatalogSizeCounts.kt`.
//

import SwiftUI

/// The item form's side of the counts by size.
struct CatalogSizesDraft: Hashable {
    /// "Count each Size by itself": the group counted one by one; nil for one count.
    var countBy: String?
    /// What is typed for each size, by option id.
    var counts: [String: String] = [:]
    /// As the item came, where each size was counted.
    var was: Seeded?
    /// A till sends its count, or it is offered as a batch: one count.
    var oneCountOnly = false

    struct Seeded: Hashable {
        var groupId: String
        var seen: [String: Int]
        var doubtful: Bool
    }

    static let most = 100_000

    init() {}

    init(row: BusinessCatalogItemRow) {
        oneCountOnly = row.externalProvider == "square" || row.externalProvider == "shopify" || row.batch != nil
        guard let now = row.optionCounts else { return }
        countBy = now.groupId
        counts = Dictionary(now.options.map { ($0.optionId, String($0.left)) }) { first, _ in first }
        was = Seeded(
            groupId: now.groupId,
            seen: Dictionary(now.options.map { ($0.optionId, $0.left) }) { first, _ in first },
            doubtful: now.doubtful == true
        )
    }

    /// Those sizes as the server has them now: shown, and what is seen from here on. The rest of the form stays.
    mutating func saw(_ now: [CatalogCountNow.Size]) {
        // Somebody else started counting them while this form did: from here on it has seen what they gave.
        if let countBy, was?.groupId != countBy { was = Seeded(groupId: countBy, seen: [:], doubtful: false) }
        for size in now {
            counts[size.optionId] = String(size.left)
            was?.seen[size.optionId] = size.left
        }
    }
}

extension CatalogOptionGroupDraft {
    /// Its choices as they will be saved: the ones with a name.
    var sizes: [Option] {
        options.filter { !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    var word: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Everybody chooses one of them, and only one: each can then have a count.
    var canBeCounted: Bool {
        required && !many && !word.isEmpty && !sizes.isEmpty
    }
}

extension BusinessCatalogItemDraft {
    /// The group counted one by one; nil where the item has one count.
    var countedGroup: CatalogOptionGroupDraft? {
        sizes.oneCountOnly ? nil : options.first { $0.id == sizes.countBy }
    }

    private func typed(_ optionId: String) -> Int? {
        Int((sizes.counts[optionId] ?? "").trimmingCharacters(in: .whitespaces))
    }

    /// What the typed sizes add up to; an empty one adds nothing.
    func sizeTotal(_ group: CatalogOptionGroupDraft) -> Int {
        group.sizes.reduce(0) { $0 + (typed($1.id) ?? 0) }
    }

    /// The first thing to fix in the sizes, where they are counted.
    var sizeError: String? {
        guard canBeOrdered, isOrderable, let group = countedGroup else { return nil }
        let most = CatalogSizesDraft.most
        guard group.sizes.allSatisfy({ typed($0.id).map { (0...most).contains($0) } ?? false }) else {
            return "Enter how many you have of each \(group.word)."
        }
        return sizeTotal(group) > most ? "An item can have up to 100,000." : nil
    }

    /// What is said of the sizes. Nothing while nothing about them changed, so that what was sold meanwhile stays sold.
    var sizesToSend: BusinessCatalogItemRequest.Ordering.Sizes {
        guard let group = countedGroup else { return sizes.was == nil ? .unchanged : .ended }
        let was = sizes.was?.groupId == group.id ? sizes.was : nil
        let counts = group.sizes.map { option in
            CatalogSizeCount(optionId: option.id, left: typed(option.id) ?? 0, seen: was?.seen[option.id])
        }
        let changed = was == nil || was?.doubtful == true || counts.contains { $0.left != $0.seen }
        return changed ? .counted(group: group.id, counts: counts) : .unchanged
    }
}

/// "Count each Size by itself": the switch, and one number for each size in place of the one count.
@MainActor
struct CatalogSizeCountsSection: View {
    @Binding var draft: BusinessCatalogItemDraft

    var body: some View {
        let groups = draft.options.filter(\.canBeCounted)
        let counted = draft.countedGroup
        if !draft.sizes.oneCountOnly, let first = counted ?? groups.first {
            // The shop's own word: "Size", "Flavor".
            let word = first.word.isEmpty ? "one" : first.word
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Toggle(isOn: Binding(get: { counted != nil }, set: { draft.sizes.countBy = $0 ? groups.first?.id : nil })) {
                    Text("Count each \(word) by itself")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                .tint(Theme.Color.business)
                .accessibilityIdentifier("businessCatalog.editor.countBySize")
                if let counted {
                    if groups.count > 1 { which(counted, among: groups) }
                    fields(counted, word: word)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func which(_ counted: CatalogOptionGroupDraft, among groups: [CatalogOptionGroupDraft]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            caption("Which one is counted")
            ChipPicker(
                options: groups.map { ChipPicker.Option(id: $0.id, label: $0.word) },
                // Tapping the chosen one again would clear it: one is always chosen.
                selection: Binding<String?>(get: { counted.id }, set: { draft.sizes.countBy = $0 ?? counted.id }),
                style: .tinted,
                identifier: "businessCatalog.editor.countedGroup"
            )
        }
    }

    private func fields(_ group: CatalogOptionGroupDraft, word: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            caption("How many are left of each \(word)")
            FittingColumns(minimum: 120, most: 3, spacing: Spacing.s3) {
                ForEach(group.sizes) { option in
                    PantopusTextField(
                        option.name.trimmingCharacters(in: .whitespacesAndNewlines),
                        text: Binding(
                            get: { draft.sizes.counts[option.id] ?? "" },
                            set: { draft.sizes.counts[option.id] = String($0.filter(\.isNumber).prefix(6)) }
                        ),
                        keyboardType: .numberPad,
                        identifier: "businessCatalog.editor.size.\(option.id)"
                    )
                }
            }
            Text("Total: \(draft.sizeTotal(group))")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("businessCatalog.editor.sizeTotal")
            if draft.sizes.was?.doubtful == true, draft.sizes.was?.groupId == group.id {
                Text("Count each \(word) again.")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.warningStrong)
            }
        }
    }

    private func caption(_ text: String) -> some View {
        Text(text)
            // Scales with the text size, as the fields under it do.
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension BusinessCatalogItemRow {
    /// Counted by size with none left: its own switch can't say how many, so the sizes are asked.
    var asksBySize: Bool {
        optionCounts != nil && stockQuantity == 0
    }
}

/// "How many are left of each Size": one field each, asked in place of the switch. A field left empty stays as it is.
@MainActor
struct CatalogSizeRestockSheet: View {
    let name: String
    let counts: CatalogOptionCounts
    /// Saves them; answers the server's words where it refused.
    let onSave: @MainActor ([CatalogSizeCount]) async -> String?

    @Environment(\.dismiss) private var dismiss
    @State private var typed: [String: String] = [:]
    @State private var refused: String?
    @State private var isSaving = false

    /// Every size with what it has and what was typed; nil while nothing was typed, or something can't be saved.
    private var entered: [CatalogSizeCount]? {
        let rows = counts.options.map { size -> CatalogSizeCount? in
            let text = typed[size.optionId] ?? ""
            guard let left = text.isEmpty ? size.left : Int(text), left <= CatalogSizesDraft.most else { return nil }
            return CatalogSizeCount(optionId: size.optionId, left: left, seen: size.left)
        }
        let all = rows.compactMap { $0 }
        return all.count == rows.count && typed.values.contains { !$0.isEmpty } ? all : nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("How many are left of each \(counts.groupName.isEmpty ? "one" : counts.groupName)")
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    fields
                    if let refused {
                        Text(refused)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("businessCatalog.restock.refused")
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isSaving ? "Saving\u{2026}" : "Save") { save() }
                        .disabled(entered == nil || isSaving)
                        .accessibilityIdentifier("businessCatalog.restock.save")
                }
            }
        }
        .frame(idealHeight: 440)
        .dismissesKeyboardOnTapOutside()
        .keepsTypedWords(typed.values.contains { !$0.isEmpty }, isBusy: isSaving)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
    }

    private var fields: some View {
        FittingColumns(minimum: 120, most: 3, spacing: Spacing.s3) {
            ForEach(counts.options, id: \.optionId) { size in
                PantopusTextField(
                    size.name,
                    text: Binding(
                        get: { typed[size.optionId] ?? "" },
                        set: { typed[size.optionId] = String($0.filter(\.isNumber).prefix(6)) }
                    ),
                    placeholder: String(size.left),
                    keyboardType: .numberPad,
                    identifier: "businessCatalog.restock.\(size.optionId)"
                )
            }
        }
    }

    private func save() {
        guard let entered else { return }
        isSaving = true
        Task {
            refused = await onSave(entered)
            isSaving = false
            if refused == nil { dismiss() }
        }
    }
}

extension CatalogOptionCounts {
    /// "Small 3 · Medium 5 · Large sold out". A size stays with its number at the end of a line.
    var line: String {
        options.map { "\($0.name)\u{00A0}\($0.soldOut ? "sold\u{00A0}out" : String($0.left))" }.joined(separator: "\u{00A0}\u{00B7} ")
    }

    var againWords: String? {
        doubtful == true ? "Count each \(groupName.isEmpty ? "one" : groupName) again." : nil
    }

    func size(_ group: String, _ option: String) -> Size? {
        groupId == group ? options.first { $0.optionId == option } : nil
    }
}

/// The line of sizes under an item's total, in the lists.
@MainActor
struct CatalogSizeLine: View {
    let counts: CatalogOptionCounts

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(counts.line)
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let again = counts.againWords {
                Text(again)
                    .scaledFont(12, weight: .semibold)
                    .foregroundStyle(Theme.Color.warningStrong)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}
