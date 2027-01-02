//
//  BusinessCatalogOldCounts.swift
//  Pantopus
//
//  "Do you still have these?": counts made by hand over a week ago, above the catalog's list. Each with its number and one button, or all
//  at once. Web's
//  `OldCounts.tsx`, Android's `BusinessCatalogOldCounts.kt`.
//

import SwiftUI

@MainActor
struct BusinessCatalogOldCounts: View {
    let rows: [BusinessCatalogItemRow]
    /// Orders are accepted right away, but not for these.
    let waits: Bool
    let saving: Set<String>
    /// Opens an item whose sizes are counted one by one; nil for someone who may not change items.
    var onChange: (@MainActor (BusinessCatalogItemRow) -> Void)?
    let onKeep: @MainActor (Int, BusinessCatalogItemRow) -> Void
    let onKeepAll: @MainActor ([BusinessCatalogItemRow]) -> Void

    /// Shown at once; the rest with a tap.
    private static let first = 5
    static let most = 100_000

    @State private var typed: [String: String] = [:]
    @State private var showsAll = false
    @FocusState private var focused: String?

    private var shown: [BusinessCatalogItemRow] {
        showsAll ? rows : Array(rows.prefix(Self.first))
    }

    private var untouched: [BusinessCatalogItemRow] {
        shown.filter { typed[$0.id] == nil }
    }

    private var intro: String {
        let one = rows.count == 1
        let how = rows.contains { $0.countAsk == .undated } ? "old, or nobody has said when it was made" : "over a week old"
        let what = waits
            ? "Until you answer, orders for them wait for your yes instead of being accepted right away."
            : "Until you answer, customers read that \(one ? "it" : "they") may have run out."
        return "\(one ? "One count is" : "\(rows.count) counts are") \(how). \(what)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Do you still have these?")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(intro)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(shown) { row in
                Divider()
                line(row)
            }
            footer
        }
        .padding(14)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.35), lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessCatalog.oldCounts")
    }

    private func line(_ row: BusinessCatalogItemRow) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s3) {
                words(row)
                Spacer(minLength: Spacing.s0)
                answer(row)
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                words(row)
                answer(row)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessCatalog.oldCount.\(row.id)")
    }

    private func words(_ row: BusinessCatalogItemRow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.name)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(detail(row))
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let counts = row.optionCounts { CatalogSizeLine(counts: counts) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(minWidth: 120, alignment: .leading)
    }

    private func detail(_ row: BusinessCatalogItemRow) -> String {
        let left = "\(row.stockQuantity ?? 0) left"
        guard case let .old(at?) = row.countAsk, let day = Self.day(at) else { return "\(left) \u{00B7} not confirmed yet" }
        return "\(left) \u{00B7} counted \(day)"
    }

    /// "December 19", with the year where it is another one.
    static func day(_ iso: String, now: Date = Date()) -> String? {
        guard let date = StorefrontTime.date(iso) else { return nil }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US")
        format.dateFormat = Calendar.current.isDate(date, equalTo: now, toGranularity: .year) ? "MMMM d" : "MMMM d, yyyy"
        return format.string(from: date)
    }

    /// The number as it stands in the field; nil while that is none.
    private func number(_ row: BusinessCatalogItemRow) -> Int? {
        guard let text = typed[row.id] else { return row.stockQuantity }
        guard let count = Int(text), (0...Self.most).contains(count) else { return nil }
        return count
    }

    private func answer(_ row: BusinessCatalogItemRow) -> some View {
        let count = number(row)
        let isSaving = saving.contains(row.id)
        return HStack(spacing: Spacing.s2) {
            // Counted by size, one number for all of them says nothing: they are still right, or changed in the item.
            if row.optionCounts == nil {
                field(row, isSaving: isSaving)
            } else if let onChange {
                quiet("Change") { onChange(row) }
                    .accessibilityLabel("Change the counts of \(row.name)")
            }
            Button {
                guard let count else { return }
                focused = nil
                onKeep(count, row)
            } label: {
                Text(isSaving ? "Saving\u{2026}" : title(count, of: row))
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .opacity(count == nil ? 0.6 : 1)
                    .frame(minWidth: 104, minHeight: 44)
                    .padding(.horizontal, Spacing.s1)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(
                        Theme.Color.business.opacity(0.35),
                        lineWidth: 1
                    ))
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(count == nil || isSaving)
            .accessibilityLabel("\(title(count, of: row)), \(row.name)")
        }
        .fixedSize()
    }

    private func field(_ row: BusinessCatalogItemRow, isSaving: Bool) -> some View {
        TextField("", text: Binding(
            get: { typed[row.id] ?? "\(row.stockQuantity ?? 0)" },
            set: { new in
                let digits = String(new.filter(\.isNumber).prefix(6))
                typed[row.id] = digits == "\(row.stockQuantity ?? 0)" ? nil : digits
            }
        ))
        .keyboardType(.numberPad)
        .focused($focused, equals: row.id)
        // A count is typed over, not into: a tap left of its digits would put "12" in front of "4".
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
            guard let field = note.object as? UITextField, field.keyboardType == .numberPad,
                  field.text == typed[row.id] ?? "\(row.stockQuantity ?? 0)" else { return }
            Task { @MainActor in field.selectAll(nil) }
        }
        .multilineTextAlignment(.center)
        .scaledFont(15, weight: .semibold)
        .foregroundStyle(Theme.Color.appText)
        .frame(width: 72, height: 44)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
        .disabled(isSaving)
        .accessibilityLabel("How many of \(row.name) you have")
    }

    private func title(_ count: Int?, of row: BusinessCatalogItemRow) -> String {
        guard let count, count != row.stockQuantity else { return "Still right" }
        return count == 0 ? "Sold out" : "Save \(count)"
    }

    @ViewBuilder private var footer: some View {
        let many = untouched
        if many.count > 1 || (!showsAll && rows.count > Self.first) {
            Divider()
            HStack(spacing: Spacing.s4) {
                if many.count > 1 {
                    quiet("All \(many.count) are still right") { onKeepAll(many) }
                        .disabled(!saving.isEmpty)
                        .accessibilityIdentifier("businessCatalog.oldCounts.all")
                }
                if !showsAll, rows.count > Self.first {
                    quiet("Show all \(rows.count)") { showsAll = true }
                }
            }
        }
    }

    private func quiet(_ title: String, action: @escaping @MainActor () -> Void) -> some View {
        Button { action() } label: {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
    }
}
