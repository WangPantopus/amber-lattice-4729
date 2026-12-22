//
//  CatalogImportBeside.swift
//  Pantopus
//
//  What a big screen has room for while an import is checked (Wave D): beside the list, what Publish puts live as it
//  stands now; over an item's fields, the item as the page lists it, with the picture the import found.
//

import SwiftUI

/// Beside the list while no item is open: how many customers can order, book, ask about or only see, the switches, and
/// what still needs something. It changes with every tick and price in the list.
@MainActor
struct CatalogImportOutlook<Toggles: View>: View {
    let model: CatalogImportModel
    /// Opens an item's fields in this place.
    let open: @MainActor (String) -> Void
    @ViewBuilder let toggles: () -> Toggles

    var body: some View {
        let kept = model.kept
        let unfinished = kept.filter { $0.problem != nil }
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("What goes live")
                        .scaledFont(18, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text(summary)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !kept.isEmpty { counts }
                if !unfinished.isEmpty { needs(unfinished) }
                toggles()
                Text("Pick an item to change its name, what it is or where it goes.")
                    .scaledFont(13.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("catalogImport.besidePlaceholder")
    }

    private var summary: String {
        let kept = model.kept.count
        let all = model.lines.count
        guard kept > 0 else { return "Keep at least one item to publish." }
        return "Publishing puts \(kept) of \(all) \(all == 1 ? "item" : "items") on your page."
    }

    /// How customers will get what is kept, in the pills of the list.
    private var counts: some View {
        let modes: [CatalogImportLine.Mode] = [.order, .book, .quote, .display].filter { model.count($0) > 0 }
        return card {
            ForEach(modes, id: \.self) { mode in
                HStack(spacing: Spacing.s2) {
                    CatalogImportModePill(mode: mode)
                    Spacer(minLength: Spacing.s2)
                    if isOff(mode) {
                        Text("Off for now")
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Text("\(model.count(mode))")
                        .scaledFont(15, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .accessibilityElement(children: .combine)
                if mode != modes.last { line }
            }
        }
        .accessibilityIdentifier("catalogImport.outlook.counts")
    }

    /// Its switch is off: the items go live, and nobody can order or book them yet.
    private func isOff(_ mode: CatalogImportLine.Mode) -> Bool {
        switch mode {
        case .order: !model.takesOrders
        case .book: !model.takesBookings
        case .quote, .display: false
        }
    }

    /// Publish waits for these: each opens its fields.
    private func needs(_ lines: [CatalogImportLine]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Before you can publish")
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            card {
                ForEach(lines) { item in
                    Button { open(item.id) } label: {
                        HStack(spacing: Spacing.s2) {
                            VStack(alignment: .leading, spacing: 2) {
                                let name = item.name.trimmingCharacters(in: .whitespacesAndNewlines)
                                Text(name.isEmpty ? "An item without a name" : name)
                                    .scaledFont(14, weight: .semibold)
                                    .foregroundStyle(Theme.Color.appText)
                                if let problem = item.problem {
                                    Text(problem)
                                        .scaledFont(12.5)
                                        .foregroundStyle(Theme.Color.error)
                                }
                            }
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: Spacing.s2)
                            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens its fields")
                    .accessibilityIdentifier("catalogImport.outlook.needs.\(item.id)")
                    if item.id != lines.last?.id { line }
                }
            }
        }
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 14)
    }

    private func card(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: Spacing.s0) { content() }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

/// An item as the page lists it once it is live: the picture the import found, its words, its price, and how customers
/// get it.
@MainActor
struct CatalogImportLinePreview: View {
    let line: CatalogImportLine

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(line.isKept ? "On your page" : "Left out", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(alignment: .top, spacing: Spacing.s3) {
                StorefrontItemPicture(url: line.imageURL, size: 96)
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    StorefrontItemWords(item: line.onPage, inBag: 0)
                    CatalogImportModePill(mode: line.mode)
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .opacity(line.isKept ? 1 : 0.5)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("catalogImport.editor.preview")
    }
}

private extension CatalogImportLine {
    /// The item as it will be read back from the catalog, so the page's own words are used for its price.
    var onPage: StorefrontItem {
        let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return StorefrontItem(
            onPage: BusinessCatalogItemDTO(
                id: id,
                name: typed.isEmpty ? "No name yet" : typed,
                description: detail,
                kind: kind.rawValue,
                priceCents: cents,
                priceMaxCents: topCents,
                priceUnit: unit,
                currency: nil,
                imageURL: imageURL?.absoluteString,
                isFeatured: nil,
                canAskQuote: nil,
                bookUrl: nil,
                booking: nil
            ),
            fields: nil
        )
    }
}
