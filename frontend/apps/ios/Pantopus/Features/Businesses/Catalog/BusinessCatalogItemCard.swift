//
//  BusinessCatalogItemCard.swift
//  Pantopus
//
//  The rows of the owner catalog manager: an item, and an archived one.
//

import SwiftUI

// MARK: - Item card

/// One catalog row: reorder chevrons · photo · name + badges + meta · price ·
/// what else can be done with it.
@MainActor
struct BusinessCatalogItemCard: View {
    let row: BusinessCatalogItemRow
    var rights = BusinessCatalogRights()
    /// Only the whole list, in its own order, can be put in another.
    var canReorder = true
    var isChangingStock = false
    /// Where the business sells: says which of them have the item.
    var places: [Storefront.Place] = []
    /// Sold out or back in stock, on an item people can order (Wave D).
    var onStock: @MainActor (Bool) -> Void = { _ in }
    let canMoveUp: Bool
    let canMoveDown: Bool
    let onEdit: @MainActor () -> Void
    let onMove: @MainActor (BusinessCatalogMoveDirection) -> Void
    let onCopy: @MainActor () -> Void
    let onStatus: @MainActor (BusinessCatalogStatus) -> Void
    let onDelete: @MainActor () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            if rights.edits, canReorder { reorderColumn }
            if let photo = row.imageUrl.flatMap(URL.init(string:)) { StorefrontItemPicture(url: photo, size: 44) }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if rights.edits {
                    Button(action: onEdit) { detail }
                        .buttonStyle(.plain)
                } else {
                    detail
                }
                if row.isOrderable {
                    if rights.changesStock { stock } else { stockWords }
                }
            }
            if rights.edits || rights.manages { more }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("businessCatalog.item.\(row.id)")
    }

    /// Everything else, by name: a bin alone said nothing of what it did.
    private var more: some View {
        Menu {
            if rights.edits {
                Button("Copy into a new item") { onCopy() }
                if row.status == .draft {
                    Button("Show on your page") { onStatus(.active) }
                } else {
                    Button("Hide from your page") { onStatus(.draft) }
                }
                if canReorder {
                    if canMoveUp { Button("Move to the top") { onMove(.top) } }
                    if canMoveDown { Button("Move to the end") { onMove(.end) } }
                }
            }
            if rights.manages {
                Button("Archive", role: .destructive) { onDelete() }
            }
        } label: {
            Icon(.moreVertical, size: 18, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                .frame(width: 36, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("More for \(row.name)")
        .accessibilityIdentifier("businessCatalog.more.\(row.id)")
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
            Button { onMove(.up) } label: {
                Icon(
                    .chevronUp,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveUp ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canMoveUp)
            .accessibilityLabel("Move \(row.name) up")
            .accessibilityIdentifier("businessCatalog.moveUp.\(row.id)")

            Button { onMove(.down) } label: {
                Icon(
                    .chevronDown,
                    size: 16,
                    strokeWidth: 2.2,
                    color: canMoveDown ? Theme.Color.appTextSecondary : Theme.Color.appTextMuted
                )
                .frame(width: 26, height: 20)
                .contentShape(Rectangle())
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
                HStack(spacing: Spacing.s1) {
                    Text(row.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                    if row.kind == .donation { badge("Donation", tint: Theme.Color.business, bg: Theme.Color.businessBg) }
                    if row.isFeatured {
                        Icon(.star, size: 12, strokeWidth: 2.2, color: Theme.Color.warning)
                    }
                    if row.taxDeductible { badge("Tax-deductible", tint: Theme.Color.success, bg: Theme.Color.successBg) }
                    if row.status == .draft { badge("Draft", tint: Theme.Color.warning, bg: Theme.Color.warningBg) }
                }
                Text(row.metaLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let categoryName = row.categoryName, !categoryName.isEmpty {
                    Text(categoryName)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                if let soldAt {
                    Text(soldAt)
                        .scaledFont(11, weight: isSoldNowhere ? .semibold : .regular)
                        .foregroundStyle(isSoldNowhere ? Theme.Color.warningStrong : Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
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
        .accessibilityLabel([row.name, row.metaLabel, row.priceLabel, soldAt].compactMap { $0 }.joined(separator: ", "))
        .accessibilityHint("Opens the item editor")
    }

    /// Its only locations were removed since.
    private var isSoldNowhere: Bool {
        !places.isEmpty && !row.soldAt.isEmpty && !places.contains { row.soldAt.contains($0.id) }
    }

    private var soldAt: String? {
        if isSoldNowhere { return "Its location was removed. Open it to choose where it\u{2019}s sold." }
        return row.soldAt.isEmpty ? nil : SoldAt.words(row.soldAt, of: places)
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

/// An archived item, and the way back.
@MainActor
struct BusinessCatalogArchivedCard: View {
    let row: BusinessCatalogItemRow
    let canPutBack: Bool
    let onPutBack: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if let photo = row.imageUrl.flatMap(URL.init(string:)) { StorefrontItemPicture(url: photo, size: 44).opacity(0.6) }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text([row.metaLabel, row.priceLabel].compactMap { $0 }.joined(separator: " \u{00B7} "))
                    .scaledFont(11)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Button { onPutBack() } label: {
                Text("Put back")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 36)
                    .background(Theme.Color.businessBg, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canPutBack)
            .accessibilityLabel("Put \(row.name) back on your page")
            .accessibilityIdentifier("businessCatalog.putBack.\(row.id)")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}
