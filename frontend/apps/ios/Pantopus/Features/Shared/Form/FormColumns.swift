//
//  FormColumns.swift
//  Pantopus
//
//  A form's field groups in two columns on a big screen (the big screens
//  build, 2026-12-20): where the form holds two phone-wide columns, its runs
//  of `FormFieldGroup`s flow down the left column and on into the right one,
//  in their written order, balanced so the columns end level; anything else in
//  the form (a banner, a note, a picture) keeps the whole width where it is.
//  On the open iPhone Duo held sideways each column keeps to its own side of
//  the fold. Phones, the closed Duo, narrow windows and the accessibility text
//  sizes keep the one stack exactly as before. The groups are the same views
//  either way, so turning or folding keeps what is typed.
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
    var hinge: PlaceHinge?

    private func split(width: CGFloat) -> PlaceColumnsSplit? {
        PlaceColumnsSplit(
            width: width,
            hinge: hinge,
            gap: 0,
            minimumColumn: hinge == nil ? FormColumns.minimumColumn : PlaceColumnsSplit.minimumColumn
        )
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? FormColumns.minimumColumn
        return CGSize(width: width, height: frames(subviews, width: width).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(subviews, width: bounds.width).frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: frame.width, height: nil)
            )
        }
    }

    /// Each subview's frame and the form's height. One column is a stack with `spacing` between subviews, as the
    /// form's VStack; two columns split each run of field groups where the columns come out most level.
    private func frames(_ subviews: Subviews, width: CGFloat) -> (frames: [CGRect], height: CGFloat) {
        var frames = [CGRect](repeating: .zero, count: subviews.count)
        var y: CGFloat = 0
        var started = false
        let split = split(width: width)
        var index = 0
        while index < subviews.count {
            let isGroup = subviews[index][FormColumnGroupKey.self]
            var end = index + 1
            if isGroup, split != nil {
                while end < subviews.count, subviews[end][FormColumnGroupKey.self] {
                    end += 1
                }
            }
            if started { y += spacing }
            started = true
            if let split, isGroup, end - index > 1 {
                y = placeRun(subviews, index..<end, split: split, top: y, into: &frames)
            } else {
                let height = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
                frames[index] = CGRect(x: 0, y: y, width: width, height: height)
                y += height
                end = index + 1
            }
            index = end
        }
        return (frames, max(0, y))
    }

    /// Lays a run of groups out in the two columns from `top`, the first ones down the left and the rest down the
    /// right, split where the taller column is shortest. Returns the bottom of the taller column.
    private func placeRun(
        _ subviews: Subviews,
        _ run: Range<Int>,
        split: PlaceColumnsSplit,
        top: CGFloat,
        into frames: inout [CGRect]
    ) -> CGFloat {
        let left = run.map { subviews[$0].sizeThatFits(ProposedViewSize(width: split.leadingWidth, height: nil)).height }
        let right = run.map { subviews[$0].sizeThatFits(ProposedViewSize(width: split.trailingWidth, height: nil)).height }
        func columnHeight(_ heights: ArraySlice<CGFloat>) -> CGFloat {
            heights.isEmpty ? 0 : heights.reduce(0, +) + spacing * CGFloat(heights.count - 1)
        }
        var best = 1
        var bestHeight = CGFloat.infinity
        for count in 1..<run.count {
            let tallest = max(columnHeight(left[..<count]), columnHeight(right[count...]))
            if tallest < bestHeight {
                bestHeight = tallest
                best = count
            }
        }
        var leftY = top
        var rightY = top
        for (offset, index) in run.enumerated() {
            if offset < best {
                frames[index] = CGRect(x: 0, y: leftY, width: split.leadingWidth, height: left[offset])
                leftY += left[offset] + spacing
            } else {
                frames[index] = CGRect(x: split.trailingX, y: rightY, width: split.trailingWidth, height: right[offset])
                rightY += right[offset] + spacing
            }
        }
        return max(leftY, rightY) - spacing
    }
}

/// A form's content in `FormColumnsLayout` on a big screen, in the form's VStack everywhere else; one layout swapped
/// for the other, so the fields keep their identity (and what is typed) across a turn or a fold.
struct FormColumnsStack<Content: View>: View {
    let spacing: CGFloat
    @ViewBuilder let content: () -> Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @State private var hinge: PlaceHinge?

    var body: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let layout = allowed
            ? AnyLayout(FormColumnsLayout(spacing: spacing, hinge: hinge))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
        if #available(iOS 18.0, *) {
            Group(subviews: content()) { subviews in
                layout {
                    ForEach(Array(subviews.enumerated()), id: \.element.id) { index, subview in
                        subview
                            // In two columns VoiceOver keeps the form's written order instead of reading across the
                            // columns; one column is already in that order.
                            .accessibilityElement(children: .contain)
                            .accessibilitySortPriority(allowed ? Double(subviews.count - index) : 0)
                            .layoutValue(key: FormColumnGroupKey.self, value: subview.containerValues.isFormColumnGroup)
                    }
                }
                // Where the reading column can't hold two columns (the open Duo's), a form with two field groups side
                // by side to show asks it for the screen's width from the width that holds two.
                .readableColumnWidens(
                    from: allowed && Self.hasGroupRun(subviews) && columnWidth < FormColumns.minimumWidth
                        ? FormColumns.minimumWidth : .infinity
                )
            }
            .readsPlaceHinge($hinge)
            // The order above is the form's own: what stands beside the form (a page's title, a button) is read before
            // or after it as written, not after all of it.
            .accessibilityElement(children: .contain)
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
