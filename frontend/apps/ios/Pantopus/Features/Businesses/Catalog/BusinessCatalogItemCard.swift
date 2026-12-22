//
//  BusinessCatalogItemCard.swift
//  Pantopus
//
//  One item in the owner's catalog (`BusinessCatalogView`).
//

import SwiftUI

/// One catalog row: reorder chevrons · name + badges + meta · price ·
/// archive. Mirrors RN's `catalogCard`.
@MainActor
struct BusinessCatalogItemCard: View {
    let row: BusinessCatalogItemRow
    var rights = BusinessCatalogRights()
    var isChangingStock = false
    /// Sold out or back in stock, on an item people can order (Wave D).
    var onStock: @MainActor (Bool) -> Void = { _ in }
    let canMoveUp: Bool
    let canMoveDown: Bool
    let onEdit: @MainActor () -> Void
    let onMoveUp: @MainActor () -> Void
    let onMoveDown: @MainActor () -> Void
    let onDelete: @MainActor () -> Void
    /// Open in the editor beside the list, on a big screen.
    var isOpen = false
    /// Asked at the card's own archive button on a big screen; phones ask from the screen.
    var archiveQuestion: (@MainActor (DialogPlace) -> CatalogArchiveQuestion)?

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            if rights.edits { reorderColumn }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if rights.edits {
                    Button(action: onEdit) { detail.pointerRowHover(outset: Spacing.s2) }
                        .buttonStyle(.plain)
                } else {
                    detail
                }
                if row.isOrderable {
                    if rights.changesStock { stock } else { stockWords }
                }
            }
            if rights.manages {
                Button(action: onDelete) {
                    Icon(.trash2, size: 18, strokeWidth: 2, color: Theme.Color.error)
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Archive \(row.name)")
                .accessibilityIdentifier("businessCatalog.delete.\(row.id)")
                .dialogsOpenHere { if let archiveQuestion { $0.modifier(archiveQuestion(.button(row.id))) } }
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOpen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        )
        .accessibilityIdentifier("businessCatalog.item.\(row.id)")
    }

    /// One switch, and where the item comes from when a till keeps it.
    private var stock: some View {
        HStack(spacing: Spacing.s2) {
            Toggle(isOn: Binding(get: { row.inStock }, set: { onStock($0) })) { stockWords }
                .toggleStyle(.switch)
                .controlSize(.mini)
                .tint(Theme.Color.successSolid)
                .disabled(isChangingStock)
                .accessibilityLabel("\(row.name) in stock")
                .accessibilityIdentifier("businessCatalog.stock.\(row.id)")
        }
    }

    /// "In stock · 12 left · from Square".
    private var stockWords: some View {
        Text([
            row.inStock ? "In stock" : "Sold out",
            row.stockQuantity.map { "\($0) left" },
            CatalogSource.words(row.externalProvider)
        ]
        .compactMap { $0 }
        .joined(separator: " \u{00B7} "))
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(row.inStock ? Theme.Color.success : Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var reorderColumn: some View {
        VStack(spacing: Spacing.s1) {
            Button(action: onMoveUp) {
                Icon(
                    .chevronUp,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveUp ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.sm)
            }
            .buttonStyle(.plain)
            .disabled(!canMoveUp)
            .accessibilityLabel("Move \(row.name) up")
            .accessibilityIdentifier("businessCatalog.moveUp.\(row.id)")

            Button(action: onMoveDown) {
                Icon(
                    .chevronDown,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveDown ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.sm)
            }
            .buttonStyle(.plain)
            .disabled(!canMoveDown)
            .accessibilityLabel("Move \(row.name) down")
            .accessibilityIdentifier("businessCatalog.moveDown.\(row.id)")
        }
    }

    private var detail: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                nameAndBadges
                Text(row.metaLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let categoryName = row.categoryName, !categoryName.isEmpty {
                    Text(categoryName)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            Spacer(minLength: Spacing.s2)
            if let priceLabel = row.priceLabel {
                Text(priceLabel)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(row.kind == .donation ? Theme.Color.appTextSecondary : Theme.Color.appText)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(row.name), \(row.metaLabel)\(row.priceLabel.map { ", \($0)" } ?? "")")
        .accessibilityHint(rights.edits ? "Opens the item editor" : "")
        .accessibilityAddTraits(isOpen ? .isSelected : [])
    }

    /// On one line, as on a phone. On a big screen a name that doesn't fit beside its badges stands whole over them: a list
    /// beside an open item is narrower than a phone.
    @ViewBuilder private var nameAndBadges: some View {
        let onOneLine = HStack(spacing: Spacing.s1) {
            name.lineLimit(1)
            badges
        }
        if WideLayout.isBigScreen {
            ViewThatFits(in: .horizontal) {
                onOneLine
                VStack(alignment: .leading, spacing: 2) {
                    name.lineLimit(2)
                    HStack(spacing: Spacing.s1) { badges }
                }
            }
        } else {
            onOneLine
        }
    }

    private var name: Text {
        Text(row.name)
            .font(.system(size: 13.5, weight: .semibold))
            .tracking(-0.1)
            .foregroundStyle(Theme.Color.appText)
    }

    @ViewBuilder private var badges: some View {
        if row.kind == .donation { badge("Donation", tint: Theme.Color.business, bg: Theme.Color.businessBg) }
        if row.isFeatured {
            Icon(.star, size: 12, strokeWidth: 2.2, color: Theme.Color.warning)
        }
        if row.taxDeductible { badge("Tax-deductible", tint: Theme.Color.success, bg: Theme.Color.successBg) }
        if row.status == .draft { badge("Draft", tint: Theme.Color.warning, bg: Theme.Color.warningBg) }
    }

    private func badge(_ text: String, tint: Color, bg: Color) -> some View {
        Text(text)
            .font(.system(size: 9.5, weight: .semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(bg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xs, style: .continuous))
    }
}

/// What archiving an item asks first.
struct CatalogArchiveQuestion: ViewModifier {
    /// The one being asked about; nil once answered.
    @Binding var target: BusinessCatalogItemRow?
    let place: DialogPlace
    let onArchive: @MainActor (String) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Archive item",
            isPresented: place.isPresented($target),
            titleVisibility: .visible,
            presenting: target
        ) { row in
            Button("Archive", role: .destructive) {
                target = nil
                onArchive(row.id)
            }
            Button("Cancel", role: .cancel) { target = nil }
        } message: { row in
            Text("Archive “\(row.name)”? It disappears from your page but stays in your records.")
        }
    }
}
