//
//  CrewDaySideBySide.swift
//  Pantopus
//
//  Two or three running offers side by side, above the offers themselves. Nothing is sorted, colored or called the best, and
//  nothing is chosen here: that stays with each offer below.
//

import SwiftUI

struct CrewDaySideBySide: View {
    let beside: CrewDayBesideDTO
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Columns on a wide card, where each offer has the room for a short sentence. Else its values stand under each other, each
    /// beside its crew's name: names over columns would scroll away on a phone.
    private var isTable: Bool {
        !typeSize.isAccessibilitySize && width >= max(400, CGFloat(beside.offers.count) * 145)
    }

    /// Nil at the largest text sizes, where a name stands over its value, and before the card was measured.
    private var nameWidth: CGFloat? {
        typeSize.isAccessibilitySize || width == 0 ? nil : width * 0.36
    }

    var body: some View {
        CrewDayPanel(title: "Side by side", identifier: "crewDay.beside") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                CrewDayWords(text: beside.text, isQuiet: true)
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    if isTable, !beside.differs.isEmpty { names }
                    ForEach(beside.differs) { row in
                        Divider().overlay(Theme.Color.appBorderSubtle)
                        difference(row)
                    }
                }
                if !beside.same.isEmpty { same }
                if let words = beside.wordsText, !words.isEmpty { CrewDayWords(text: words, isQuiet: true) }
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
    }

    /// Each value says its crew to a screen reader, so the names over the columns are for the eye.
    private var names: some View {
        HStack(alignment: .bottom, spacing: Spacing.s4) {
            ForEach(beside.offers) { offer in
                Text(offer.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.bottom, Spacing.s2)
        .accessibilityHidden(true)
    }

    private func difference(_ row: CrewDayBesideDTO.Difference) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            label(row.label)
            let layout = isTable
                ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s4))
                : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            layout {
                ForEach(beside.offers) { offer in
                    CrewDayBeside(spacing: Spacing.s3) {
                        if !isTable {
                            CrewDayWords(text: offer.name, isQuiet: true)
                                .frame(width: nameWidth, alignment: .leading)
                        }
                        Text(row.text(of: offer))
                            .scaledFont(15, weight: .medium)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(offer.name): \(row.text(of: offer))")
                }
            }
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.beside.\(row.key)")
    }

    private var same: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Divider().overlay(Theme.Color.appBorderSubtle)
            Text(beside.offers.count == 2 ? "The same in both" : "The same in all")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayRows(rows: beside.same.map { .init(label: $0.label, value: $0.text) })
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.beside.same")
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }
}
