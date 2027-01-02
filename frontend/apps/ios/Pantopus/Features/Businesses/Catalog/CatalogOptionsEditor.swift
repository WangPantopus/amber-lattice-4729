//
//  CatalogOptionsEditor.swift
//  Pantopus
//
//  What a customer picks with an item, on its editor (Wave D): "Size" (one of them) or "Extras" (as many as they
//  like), each option with what it adds to the price. The server takes up to 8 groups of 20 options.
//

import SwiftUI

/// One group of options as it is typed.
struct CatalogOptionGroupDraft: Hashable, Identifiable {
    struct Option: Hashable, Identifiable {
        let id: String
        var name = ""
        /// What it adds, in dollars; empty for nothing.
        var price = ""
    }

    static let mostGroups = 8
    static let mostOptions = 20

    let id: String
    var name = ""
    var required = false
    var many = false
    /// The limit it came with ("up to 2"), kept while More than one stays on.
    private var limit: Int?
    var options: [Option]

    init() {
        id = Self.newId()
        options = [Option(id: Self.newId())]
    }

    init(_ group: StorefrontModifierGroupDTO) {
        id = group.id
        name = group.name
        required = group.required
        many = group.maxSelect > 1
        limit = group.maxSelect > 1 && group.maxSelect < group.options.count ? group.maxSelect : nil
        options = group.options.map {
            Option(id: $0.id, name: $0.name, price: $0.priceDeltaCents == 0 ? "" : CatalogPrice.dollarsText($0.priceDeltaCents))
        }
    }

    /// Letters and digits, as the server takes ids.
    static func newId() -> String {
        UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(13).lowercased()
    }

    private var named: [Option] {
        options.filter { !$0.name.trimmed.isEmpty }
    }

    private var isEmpty: Bool {
        name.trimmed.isEmpty && named.isEmpty
    }

    /// The group as the server takes it; nil for one left empty.
    var asGroup: StorefrontModifierGroupDTO? {
        guard !isEmpty else { return nil }
        return StorefrontModifierGroupDTO(
            id: id,
            name: name.trimmed,
            required: required,
            maxSelect: many ? min(limit ?? named.count, named.count) : 1,
            options: named.map { .init(id: $0.id, name: $0.name.trimmed, priceDeltaCents: CatalogPrice.cents($0.price) ?? 0) }
        )
    }

    /// The first thing to fix before these can be saved.
    static func problem(in groups: [Self]) -> String? {
        for group in groups where !group.isEmpty {
            let name = group.name.trimmed
            if name.isEmpty { return "Name each group of options, like Size or Milk." }
            if name.count > 60 { return "Keep a group's name to 60 characters or fewer." }
            if group.named.isEmpty { return "Add at least one option to \(name), or remove it." }
            for option in group.named {
                if option.name.trimmed.count > 60 { return "Keep each option to 60 characters or fewer." }
                if CatalogPrice.error(option.price, label: "price") != nil {
                    return "In \(name), enter what \(option.name.trimmed) adds in dollars, like 1 or 0.50."
                }
            }
        }
        return nil
    }
}

private extension String {
    var trimmed: String {
        trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// The groups, each with its name, its two rules and its options.
struct CatalogOptionsEditor: View {
    @Binding var groups: [CatalogOptionGroupDraft]
    /// The group counted one by one: it stays chosen by everybody, one at a time.
    var counted: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach($groups) { $group in
                card($group)
            }
            if groups.count < CatalogOptionGroupDraft.mostGroups {
                add("Add options, like sizes or extras", identifier: "businessCatalog.editor.options.addGroup") {
                    groups.append(CatalogOptionGroupDraft())
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func card(_ group: Binding<CatalogOptionGroupDraft>) -> some View {
        let name = group.wrappedValue.name.isEmpty ? "these options" : group.wrappedValue.name
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                PantopusTextField(
                    "What they choose",
                    text: group.name,
                    placeholder: "Size",
                    identifier: "businessCatalog.editor.options.name"
                )
                remove("Remove \(name)") {
                    groups.removeAll { $0.id == group.wrappedValue.id }
                }
            }
            rule("They have to choose", isOn: group.required)
                .disabled(counted == group.wrappedValue.id)
            rule("More than one", isOn: group.many)
                .disabled(counted == group.wrappedValue.id)
            if counted == group.wrappedValue.id {
                Text("Each \(group.wrappedValue.word) has its own count, so people have to choose exactly one.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(group.options) { $option in
                line($option, in: group)
            }
            if group.wrappedValue.options.count < CatalogOptionGroupDraft.mostOptions {
                add("Add an option", identifier: "businessCatalog.editor.options.add") {
                    group.wrappedValue.options.append(.init(id: CatalogOptionGroupDraft.newId()))
                }
            }
        }
        .padding(Spacing.s3)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel(group.wrappedValue.name.isEmpty ? "Options" : group.wrappedValue.name)
    }

    private func line(
        _ option: Binding<CatalogOptionGroupDraft.Option>,
        in group: Binding<CatalogOptionGroupDraft>
    ) -> some View {
        let name = option.wrappedValue.name.isEmpty ? "this option" : option.wrappedValue.name
        return HStack(alignment: .bottom, spacing: Spacing.s2) {
            PantopusTextField(
                "Option",
                text: option.name,
                placeholder: "16 oz",
                identifier: "businessCatalog.editor.options.option"
            )
            PantopusTextField(
                "Adds",
                text: option.price,
                placeholder: "0",
                keyboardType: .decimalPad,
                identifier: "businessCatalog.editor.options.price",
                leadingText: "$"
            )
            .frame(width: 110)
            remove("Remove \(name)") {
                group.wrappedValue.options.removeAll { $0.id == option.wrappedValue.id }
            }
        }
    }

    private func rule(_ title: String, isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            Text(title)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appText)
        }
        .tint(Theme.Color.business)
    }

    private func add(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(.plus, size: 14, color: Theme.Color.business)
                Text(title)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func remove(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
