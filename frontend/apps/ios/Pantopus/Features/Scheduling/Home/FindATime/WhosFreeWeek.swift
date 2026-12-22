//
//  WhosFreeWeek.swift
//  Pantopus
//
//  Who's free on a big screen: the whole week at once, a card for each day with the phone's grid in it (the big screens
//  build, 2026-12-20), so the household sees which day works without going back and forth. As many days across as fit;
//  on the open iPhone Duo held sideways two, one each side of the fold.
//

import SwiftUI

/// A tapped free block: whose, which two hours, and on a big screen which day.
struct WhosFreeSelection: Identifiable, Hashable {
    let member: FindATimeMember
    let bucketIndex: Int
    /// Nil in the phone's one grid.
    var day: WhosFreeViewModel.WeekDay?

    var id: String {
        "\(member.id)-\(day?.offset ?? 0)-\(bucketIndex)"
    }
}

/// The seven days from today, each with its members × hours grid.
struct WhosFreeWeek<Options: View>: View {
    let days: [WhosFreeViewModel.WeekDay]
    let columnLabels: [String]
    /// The tapped free block; its options open from where it was tapped.
    @Binding var selection: WhosFreeSelection?
    @ViewBuilder let options: (WhosFreeSelection) -> Options

    /// Where the open options' block was tapped, in its day's grid.
    @State private var tapped = CGRect.zero

    var body: some View {
        WhosFreeDayColumns {
            ForEach(days) { day in
                FindATimeCard {
                    Text(day.title)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(day.offset == 0 ? Theme.Color.homeDark : Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    WhosFreeGrid(rows: day.rows, columnLabels: columnLabels, dayLabel: day.title) { member, index, location in
                        tapped = CGRect(x: location.x, y: location.y, width: 1, height: 1)
                        selection = WhosFreeSelection(member: member, bucketIndex: index, day: day)
                    }
                    .popover(item: selection(on: day), attachmentAnchor: .rect(.rect(tapped))) { selected in
                        options(selected)
                            .dismissesOnEscape()
                            .presentationCompactAdaptation(.popover)
                    }
                }
                .accessibilityElement(children: .contain)
            }
        }
    }

    private func selection(on day: WhosFreeViewModel.WeekDay) -> Binding<WhosFreeSelection?> {
        Binding(get: { selection?.day?.offset == day.offset ? selection : nil }, set: { selection = $0 })
    }
}

/// The week while it loads: seven day cards.
struct WhosFreeWeekLoading: View {
    var body: some View {
        WhosFreeDayColumns {
            ForEach(0..<7, id: \.self) { _ in
                FindATimeCard {
                    Shimmer(width: 90, height: 13, cornerRadius: Radii.xs)
                    ForEach(0..<4, id: \.self) { _ in
                        HStack(spacing: Spacing.s2) {
                            Shimmer(width: 18, height: 18, cornerRadius: Radii.pill)
                            Shimmer(width: 30, height: 9, cornerRadius: Radii.xs)
                            ForEach(0..<6, id: \.self) { _ in
                                Shimmer(height: 26, cornerRadius: Radii.sm)
                            }
                        }
                    }
                }
            }
        }
    }
}

/// Day cards in a grid: as many across as fit at about a phone's grid width, or two where the Duo's fold runs down the
/// screen, one each side of it.
private struct WhosFreeDayColumns<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.s3) { content() }
            // The room given, also when it gets narrower than two fixed columns.
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
    }

    private var columns: [GridItem] {
        if hinge != nil, let split = WideLayout.columns(width: width, hinge: hinge) {
            return [
                GridItem(.fixed(split.leadingWidth), spacing: split.trailingX - split.leadingWidth, alignment: .top),
                GridItem(.fixed(split.trailingWidth), alignment: .top)
            ]
        }
        return WideLayout.gridColumns(phone: 1, minimum: 300, spacing: Spacing.s3, alignment: .top)
    }
}
