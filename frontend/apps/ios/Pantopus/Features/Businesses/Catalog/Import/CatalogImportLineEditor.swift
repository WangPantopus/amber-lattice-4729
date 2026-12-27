//
//  CatalogImportLineEditor.swift
//  Pantopus
//
//  The rest of an item the import found (Wave D): its name, what it is, how long it takes, where it goes. In a card over
//  the review, or beside its list on a wide sheet, under the item as the page lists it on a big screen. What is typed
//  is the review's own line, so nothing waits for Done.
//

import SwiftUI

@MainActor
struct CatalogImportLineEditor: View {
    @Binding var line: CatalogImportLine
    let categories: [CatalogImportCategoryDTO]
    @Environment(\.dismiss) private var dismiss

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 770

    var body: some View {
        NavigationStack {
            CatalogImportLineFields(line: $line, categories: categories)
                .background(Theme.Color.appBg)
                .navigationTitle("Edit item")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .accessibilityIdentifier("catalogImport.editor.done")
                    }
                }
        }
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("catalogImport.editor")
        .closesOnEscape("Done") { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
    }
}

@MainActor
struct CatalogImportLineFields: View {
    @Binding var line: CatalogImportLine
    let categories: [CatalogImportCategoryDTO]
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.besideList) private var besideList

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                // The card has it in its bar.
                if isBeside {
                    HStack(spacing: Spacing.s2) {
                        Text("Edit item")
                            .scaledFont(18, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        Spacer(minLength: Spacing.s2)
                        // Back to what goes live.
                        Button { besideList?.close() } label: {
                            Text("Done")
                                .scaledFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.business)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("catalogImport.editor.done")
                    }
                }
                if WideLayout.isBigScreen { CatalogImportLinePreview(line: line) }
                PantopusTextField("Name", text: $line.name, placeholder: "Country sourdough", identifier: "catalogImport.editor.name")
                label("What is it?")
                ChipPicker(
                    options: BusinessCatalogKind.allCases.filter { $0 != .donation || line.kind == .donation }.map {
                        ChipPicker.Option(id: $0.rawValue, label: $0.label, icon: $0.icon)
                    },
                    selection: Binding<String?>(
                        get: { line.kind.rawValue },
                        set: { line.kind = BusinessCatalogKind.from($0) }
                    ),
                    style: .tinted,
                    identifier: "catalogImport.editor.kind"
                )
                PantopusTextField(
                    "Price",
                    text: $line.price,
                    placeholder: "9.00",
                    state: CatalogPrice.error(line.price, label: "price").map { .error($0) } ?? .default,
                    keyboardType: .decimalPad,
                    identifier: "catalogImport.editor.price",
                    leadingText: "$"
                )
                if [.service, .classSession, .rental].contains(line.kind) {
                    PantopusTextField(
                        "How long it takes (minutes)",
                        text: $line.minutes,
                        placeholder: "60",
                        keyboardType: .numberPad,
                        identifier: "catalogImport.editor.minutes"
                    )
                }
                if !categories.isEmpty {
                    label("Category")
                    ChipPicker(
                        options: categories.map { ChipPicker.Option(id: $0.tempId, label: $0.name) },
                        selection: $line.categoryId,
                        style: .tinted,
                        identifier: "catalogImport.editor.category"
                    )
                }
                if let detail = line.detail, !detail.isEmpty {
                    Text(detail)
                        .scaledFont(13.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(Spacing.s4)
        }
        // Beside the list a drag on the page closes the keyboard, as in the list.
        .scrollDismissesKeyboard(isBeside ? .interactively : .automatic)
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }
}
