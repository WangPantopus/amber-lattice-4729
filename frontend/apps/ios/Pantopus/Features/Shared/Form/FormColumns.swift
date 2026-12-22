//
//  FormColumns.swift
//  Pantopus
//
//  A form's field groups in two columns on a big screen (the big screens
//  build, 2026-12-20): where the form holds two phone-wide columns, its runs
//  of `FormFieldGroup`s flow down the left column and on into the right one,
//  in their written order, balanced so the columns end level when the form
//  opens, and kept so while it is edited; anything else in the form (a banner,
//  a note, a picture) keeps the whole width where it is. On the open iPhone
//  Duo held sideways each column keeps to its own side of the fold, and the
//  rest of the form to the left of it. Phones, the closed Duo, narrow windows
//  and the accessibility text sizes keep the one stack exactly as before. The
//  groups are the same views either way, so turning or folding keeps what is
//  typed.
//

import SwiftUI

/// Marks a form's field group, which flows into two columns on a big screen; everything else spans both.
private struct FormColumnGroupKey: LayoutValueKey {
    static let defaultValue = false
}

@available(iOS 18.0, *)
extension ContainerValues {
    /// The subview is one of a form's field groups, for `FormColumnsStack` to count and order.
    @Entry var isFormColumnGroup = false
}

extension View {
    /// This view is one of a form's field groups (`FormFieldGroup` says so itself).
    func formColumnGroup() -> some View {
        modifier(FormColumnGroupMark())
    }
}

private struct FormColumnGroupMark: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content
                .layoutValue(key: FormColumnGroupKey.self, value: true)
                .containerValue(\.isFormColumnGroup, true)
        } else {
            content.layoutValue(key: FormColumnGroupKey.self, value: true)
        }
    }
}

enum FormColumns {
    /// The narrowest column of two: a phone's width, so every group lays out as it does on a phone.
    static let minimumColumn: CGFloat = 360

    /// The narrowest form that holds two columns (the groups carry their own side padding).
    static var minimumWidth: CGFloat {
        2 * minimumColumn
    }
}

/// A form's content: one stack, or its runs of field groups in two balanced columns where they fit.
struct FormColumnsLayout: Layout {
    let spacing: CGFloat
    var minimumColumn = FormColumns.minimumColumn
    var hinge: PlaceHinge?

    /// How each run of field groups was split, kept while its groups and the columns stay: a group that grows as the
    /// person edits (a section opened, a line typed) pushes the ones under it down, and never sends a card to the
    /// other column under their finger.
    struct Cache {
        var split: PlaceColumnsSplit?
        /// Each run, in the form's order: how many groups it has, and how many of them go down the left.
        var runs: [Run] = []

        struct Run {
            let groups: Int
            let left: Int
        }
    }

    func makeCache(subviews _: Subviews) -> Cache {
        Cache()
    }

    /// Kept as it is: `keptRun` decides when a run is split again.
    func updateCache(_: inout Cache, subviews _: Subviews) {}

    private func split(width: CGFloat) -> PlaceColumnsSplit? {
        PlaceColumnsSplit(
            width: width,
            hinge: hinge,
            gap: 0,
            minimumColumn: hinge == nil ? minimumColumn : min(minimumColumn, PlaceColumnsSplit.minimumColumn)
        )
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
        let width = proposal.width ?? FormColumns.minimumColumn
        return CGSize(width: width, height: frames(subviews, width: width, cache: &cache).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
        for (subview, frame) in zip(subviews, frames(subviews, width: bounds.width, cache: &cache).frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: nil)
            )
        }
    }

    /// The form's parts, top to bottom: runs of two field groups or more, and everything else on its own.
    private func parts(_ subviews: Subviews) -> [Range<Int>] {
        var parts: [Range<Int>] = []
        var index = 0
        while index < subviews.count {
            var end = index + 1
            if subviews[index][FormColumnGroupKey.self] {
                while end < subviews.count, subviews[end][FormColumnGroupKey.self] {
                    end += 1
                }
            }
            parts.append(index..<end)
            index = end
        }
        return parts
    }

    /// Each subview's frame and the form's height. One column is a stack with `spacing` between subviews, as the
    /// form's VStack; two columns split each run of field groups where the columns come out most level.
    private func frames(_ subviews: Subviews, width: CGFloat, cache: inout Cache) -> (frames: [CGRect], height: CGFloat) {
        var frames = [CGRect](repeating: .zero, count: subviews.count)
        var y: CGFloat = 0
        let parts = parts(subviews)
        let split = parts.contains { $0.count > 1 } ? split(width: width) : nil
        // A stack asking how wide this could grow is answered without forgetting the split kept for the screen.
        var kept = width.isFinite && split != nil ? cache : Cache()
        if kept.split != split { kept = Cache(split: split) }
        var runs: [Cache.Run] = []
        // Off the Duo's fold, on the left of it, as the first column is: a row of buttons or a note under the columns
        // would otherwise sit on the crease.
        let ownWidth = split.map { hinge != nil && $0.leadingWidth == hinge?.minX ? $0.leadingWidth : width } ?? width
        for part in parts {
            if part.lowerBound > 0 { y += spacing }
            if let split, part.count > 1 {
                let heights = RunHeights(
                    left: part.map { subviews[$0].sizeThatFits(ProposedViewSize(width: split.leadingWidth, height: nil)).height },
                    right: part.map { subviews[$0].sizeThatFits(ProposedViewSize(width: split.trailingWidth, height: nil)).height }
                )
                let run = keptRun(kept, at: runs.count, groups: part.count)
                    ?? Cache.Run(groups: part.count, left: levelSplit(heights))
                runs.append(run)
                let laid = columns(heights, leftCount: run.left, split: split, top: y)
                frames.replaceSubrange(part, with: laid.frames)
                y = laid.bottom
            } else {
                for index in part {
                    if index > part.lowerBound { y += spacing }
                    let height = subviews[index].sizeThatFits(ProposedViewSize(width: ownWidth, height: nil)).height
                    frames[index] = CGRect(x: 0, y: y, width: ownWidth, height: height)
                    y += height
                }
            }
        }
        if width.isFinite, split != nil { cache = Cache(split: split, runs: runs) }
        return (frames, max(0, y))
    }

    /// The split this run had, while it still has the same groups.
    private func keptRun(_ cache: Cache, at position: Int, groups: Int) -> Cache.Run? {
        guard cache.runs.indices.contains(position), cache.runs[position].groups == groups else { return nil }
        return cache.runs[position]
    }

    private func columnHeight(_ heights: ArraySlice<CGFloat>) -> CGFloat {
        heights.isEmpty ? 0 : heights.reduce(0, +) + spacing * CGFloat(heights.count - 1)
    }

    /// A run's groups' heights at each column's width.
    private struct RunHeights {
        let left: [CGFloat]
        let right: [CGFloat]
    }

    /// How many of a run's groups go down the left, the rest down the right: where the taller column is shortest.
    private func levelSplit(_ heights: RunHeights) -> Int {
        var best = 1
        var bestHeight = CGFloat.infinity
        for count in 1..<heights.left.count {
            let tallest = max(columnHeight(heights.left[..<count]), columnHeight(heights.right[count...]))
            if tallest < bestHeight {
                bestHeight = tallest
                best = count
            }
        }
        return best
    }

    /// A run of groups in the two columns from `top`, the first `leftCount` down the left and the rest down the right:
    /// each group's frame, and the bottom of the taller column.
    private func columns(
        _ heights: RunHeights,
        leftCount: Int,
        split: PlaceColumnsSplit,
        top: CGFloat
    ) -> (frames: [CGRect], bottom: CGFloat) {
        var frames: [CGRect] = []
        var leftY = top
        var rightY = top
        for index in heights.left.indices {
            if index < leftCount {
                frames.append(CGRect(x: 0, y: leftY, width: split.leadingWidth, height: heights.left[index]))
                leftY += heights.left[index] + spacing
            } else {
                frames.append(CGRect(x: split.trailingX, y: rightY, width: split.trailingWidth, height: heights.right[index]))
                rightY += heights.right[index] + spacing
            }
        }
        return (frames, max(leftY, rightY) - spacing)
    }
}

/// In two columns VoiceOver keeps the form's written order instead of reading across the columns; one column is already
/// in that order. On a phone, which never has two, the form's parts stay as they were, with no group around each.
private struct FormGroupReadingOrder: ViewModifier {
    let priority: Double

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .accessibilityElement(children: .contain)
                .accessibilitySortPriority(priority)
        } else {
            content
        }
    }
}

/// A form's content in `FormColumnsLayout` on a big screen, in the form's VStack everywhere else; one layout swapped
/// for the other, so the fields keep their identity (and what is typed) across a turn or a fold.
struct FormColumnsStack<Content: View>: View {
    let spacing: CGFloat
    /// The narrowest column of two, for groups that fit in less than a phone's width.
    var minimumColumn = FormColumns.minimumColumn
    @ViewBuilder let content: () -> Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let layout = allowed
            ? AnyLayout(FormColumnsLayout(spacing: spacing, minimumColumn: minimumColumn, hinge: hinge))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
        if #available(iOS 18.0, *) {
            Group(subviews: content()) { subviews in
                layout {
                    ForEach(Array(subviews.enumerated()), id: \.element.id) { index, subview in
                        subview
                            .modifier(FormGroupReadingOrder(priority: allowed ? Double(subviews.count - index) : 0))
                            .layoutValue(key: FormColumnGroupKey.self, value: subview.containerValues.isFormColumnGroup)
                    }
                }
                // On the open Duo, whose column has the fold in it, and in a column that can't hold two, a form with two
                // field groups side by side to show asks for the screen's width from the width that holds two.
                .readableColumnWidens(
                    from: Self.hasGroupRun(subviews) ? WideLayout.columnsWidenFrom(
                        2 * minimumColumn,
                        columnWidth: columnWidth,
                        dynamicTypeSize: dynamicTypeSize
                    ) : .infinity
                )
            }
            .readsPlaceHinge($hinge)
            // The order above is the form's own: what stands beside the form (a page's title, a button) is read before
            // or after it as written, not after all of it.
            .modifier(PlaceSectionsReadTogether())
        } else {
            layout { content() }
                .readsPlaceHinge($hinge)
        }
    }

    /// Whether two field groups follow each other among the form's own subviews (groups inside another stack are one
    /// subview, which stays whole).
    @available(iOS 18.0, *)
    private static func hasGroupRun(_ subviews: SubviewsCollection) -> Bool {
        var previous = false
        for subview in subviews {
            let isGroup = subview.containerValues.isFormColumnGroup
            if isGroup, previous { return true }
            previous = isGroup
        }
        return false
    }
}
