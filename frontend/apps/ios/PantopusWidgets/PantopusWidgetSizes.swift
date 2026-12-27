//
//  PantopusWidgetSizes.swift
//  PantopusWidgets
//
//  What the home-screen widgets (Today, Tasks near me, Postcards) share for
//  their Large and Extra Large sizes, which are for iPads only: the sizes
//  each device is offered, and a list that shows as many rows as fit. A big
//  widget is about 305 pt high on an iPad mini and 378 on a 13-inch iPad, and
//  a widget can't scroll, so no list here has a fixed number of rows.
//

import SwiftUI
import UIKit
import WidgetKit

/// The home-screen sizes the Pantopus widgets offer. Large and Extra Large are for iPads only (the founder's "Large
/// iPad widgets"), so an iPhone's widget gallery, the iPhone Duo's included, offers exactly the sizes it always did.
enum PantopusWidgetSizes {
    @MainActor static var home: [WidgetFamily] {
        isPad ? [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge] : [.systemSmall, .systemMedium]
    }

    @MainActor static var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }
}

extension WidgetFamily {
    /// Large or Extra Large (`PantopusWidgetSizes`).
    var isBig: Bool {
        self == .systemLarge || self == .systemExtraLarge
    }
}

/// Small words in the big sizes: the app's `info` and `appTextSecondary`, whose colours the extension doesn't have. The
/// system's grey and the phones' blue (`GigWidgetPalette.brand`) are too faint for type this small on a light card.
enum WidgetInk: ShapeStyle {
    case info
    case secondary

    func resolve(in environment: EnvironmentValues) -> AnyShapeStyle {
        let dark = environment.colorScheme == .dark
        switch self {
        case .info:
            return AnyShapeStyle(
                dark ? Color(red: 0.220, green: 0.741, blue: 0.973) : Color(red: 0.027, green: 0.349, blue: 0.522)
            )
        case .secondary:
            // A tinted or clear home screen paints every colour alike; the system's grey stays quieter than the rest there.
            guard environment.widgetRenderingMode == .fullColor else { return AnyShapeStyle(.secondary) }
            return AnyShapeStyle(
                dark ? Color(red: 0.604, green: 0.643, blue: 0.698) : Color(red: 0.306, green: 0.333, blue: 0.388)
            )
        }
    }
}

/// Rows from the top, in one column or two, as many as fit the room: a row is never cut through, and one that is left
/// out isn't drawn, so it leaves no link behind. The gap between rows grows into the room that is left, up to `gaps`'
/// upper bound, so a short list isn't crammed under its header. Two columns read across, and their rows line up. The
/// first row always shows: in what room there is, if even that one is too tall.
///
/// The rows are measured before they are drawn (`height`), not tried out with `ViewThatFits`: that lays out every
/// candidate list for each of a timeline's entries, five times the work of the whole medium widget.
struct WidgetFittingRows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    var columns = 1
    let gaps: ClosedRange<CGFloat>
    /// A hairline between one row and the next.
    var divided = false
    /// A row's height, without the gap, at the width its column gives it (`WidgetText`).
    let height: (Item, CGFloat) -> CGFloat
    /// Draws a row with half of the gap it is given above and below it, so a row that is a link is easy to hit. The flag:
    /// the row gets the height it asked for (its text is `fixedSize`); without it the text must shorten.
    @ViewBuilder let row: (Item, CGFloat, Bool) -> Row

    private let columnSpacing: CGFloat = 20

    var body: some View {
        GeometryReader { proxy in
            let lines = fitting(proxy.size)
            let gap = gap(for: lines, height: proxy.size.height)
            VStack(spacing: 0) {
                ForEach(lines) { line in
                    HStack(alignment: .top, spacing: columnSpacing) {
                        ForEach(line.items) { item in
                            row(item, gap, line.isWhole)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                                .overlay(alignment: .top) {
                                    if divided, line.id > 0 { Divider() }
                                }
                        }
                        // An odd last row keeps its half of the width.
                        ForEach(line.items.count..<columns, id: \.self) { _ in
                            Color.clear.frame(maxWidth: .infinity)
                        }
                    }
                    .frame(height: line.height + gap)
                }
            }
        }
    }

    /// The height that shows all of them, in columns that together are this wide: the least, or with this gap between rows.
    func wholeHeight(width: CGFloat, gap: CGFloat? = nil) -> CGFloat {
        let lines = lines(width)
        return lines.reduce(0) { $0 + $1.height } + (CGFloat(lines.count) - 0.5) * (gap ?? gaps.lowerBound)
    }

    /// One row across every column, as tall as its tallest item.
    private struct Line: Identifiable {
        let id: Int
        let items: ArraySlice<Item>
        let height: CGFloat
        var isWhole = true
    }

    private func lines(_ width: CGFloat) -> [Line] {
        let column = (width - CGFloat(columns - 1) * columnSpacing) / CGFloat(columns)
        return stride(from: 0, to: items.count, by: columns).enumerated().map { index, start in
            let across = items[start..<min(start + columns, items.count)]
            return Line(id: index, items: across, height: across.map { height($0, column) }.max() ?? 0)
        }
    }

    /// The lines that fit at the tightest gap. The last one's half gap below it needn't.
    private func fitting(_ size: CGSize) -> [Line] {
        var used = gaps.lowerBound / 2
        let fitting = lines(size.width).prefix { line in
            defer { used += line.height + gaps.lowerBound }
            return used + line.height <= size.height
        }
        if fitting.isEmpty, !items.isEmpty {
            return [Line(id: 0, items: items.prefix(columns), height: size.height - gaps.lowerBound / 2, isWhole: false)]
        }
        return Array(fitting)
    }

    private func gap(for lines: [Line], height: CGFloat) -> CGFloat {
        guard !lines.isEmpty else { return gaps.lowerBound }
        let left = height - lines.reduce(0) { $0 + $1.height }
        return min(max(left / (CGFloat(lines.count) - 0.5), gaps.lowerBound), gaps.upperBound)
    }
}

/// How high a text in a system font will be, before it is drawn. These widgets' type has fixed sizes. Draw the text with
/// `fixedSize(horizontal: false, vertical: true)`: a row a fraction of a point short would lose its second line.
enum WidgetText {
    /// `runs` are the text's parts, each in its own weight.
    static func height(_ runs: [(String, UIFont.Weight)], size: CGFloat, width: CGFloat, maxLines: Int = 1) -> CGFloat {
        let text = NSMutableAttributedString()
        for (part, weight) in runs {
            text.append(NSAttributedString(string: part, attributes: [.font: UIFont.systemFont(ofSize: size, weight: weight)]))
        }
        let line = UIFont.systemFont(ofSize: size).lineHeight
        guard maxLines > 1 else { return ceil(line) }
        // A little narrower than the text gets, so a title that only just fits one line is never taken for one.
        let box = text.boundingRect(
            with: CGSize(width: width - 0.5, height: .greatestFiniteMagnitude),
            options: .usesLineFragmentOrigin,
            context: nil
        )
        return ceil(min(box.height, line * CGFloat(maxLines)))
    }
}
