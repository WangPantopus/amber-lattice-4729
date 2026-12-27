//
//  CardSheetParts.swift
//  Pantopus
//
//  The pieces of the sheet (`CardSheetView`): a row of cells, a stamp with
//  its name, and the paper of its cards.
//

import SwiftUI

/// Rows of cells with the same columns, each row as tall as its tallest cell.
struct CardSheetGrid: Layout {
    var columns = 4
    var spacing = CGSize(width: 6, height: 11)

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
        let heights = rows(of: subviews).map { height(of: $0, cell: cell(in: width)) }
        return CGSize(width: width, height: heights.reduce(0, +) + spacing.height * CGFloat(max(0, heights.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        let cell = cell(in: bounds.width)
        var y = bounds.minY
        for row in rows(of: subviews) {
            let height = height(of: row, cell: cell)
            for (column, view) in row.enumerated() {
                let x = bounds.minX + (cell + spacing.width) * CGFloat(column)
                view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: cell, height: height))
            }
            y += height + spacing.height
        }
    }

    private func rows(of subviews: Subviews) -> [[LayoutSubview]] {
        stride(from: 0, to: subviews.count, by: max(1, columns)).map { first in
            Array(subviews[first..<min(first + max(1, columns), subviews.count)])
        }
    }

    private func cell(in total: CGFloat) -> CGFloat {
        max(0, (total - spacing.width * CGFloat(columns - 1)) / CGFloat(max(1, columns)))
    }

    private func height(of row: [LayoutSubview], cell: CGFloat) -> CGFloat {
        row.map { $0.sizeThatFits(ProposedViewSize(width: cell, height: nil)).height }.max() ?? 0
    }
}

/// A stamp and its name, with its day under it.
struct CardSheetTile: View {
    let kind: CardSheetList.Kind
    var when = ""
    let onOpen: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Button(action: onOpen) {
            VStack(spacing: 1) {
                CardStamp(file: kind.stamp, words: kind.kind == CardSheetList.anyOccasion ? "Your words" : nil)
                    .frame(maxWidth: 84)
                    .padding(.horizontal, Spacing.s2)
                Text(kind.name)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(HolidayCardDesk.text(scheme))
                if !when.isEmpty {
                    Text(when)
                        .scaledFont(12)
                        .foregroundStyle(HolidayCardDesk.soft(scheme))
                }
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .contentShape(Rectangle())
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sheet.\(kind.slug)")
    }
}

extension View {
    /// The card screens' paper: cream with a soft edge.
    func cardSheetPaper(edge: Color = MailPaper.cardRowLine) -> some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return background(MailPaper.cardNote, in: shape)
            .overlay(shape.strokeBorder(edge, lineWidth: 1))
            .contentShape(shape)
    }
}
