//
//  SuggestedTimesBeside.swift
//  Pantopus
//
//  Suggested times on a big screen (the big screens build, 2026-12-20): the ranked times on the left and, on the right,
//  who is free at the one picked, with its Book button. Phones open a time in the list itself.
//

import SwiftUI

/// The list, and beside it the picked time where the window holds two phone-wide columns (on the open iPhone Duo held
/// sideways, one each side of the fold). `list` is told whether a tap shows the time beside it. Both scroll on their
/// own, so the list stays lazy and the picked time stays in view.
struct SuggestedTimesSplit<ListContent: View, Panel: View>: View {
    @ViewBuilder let list: (_ beside: Bool) -> ListContent
    @ViewBuilder let panel: () -> Panel

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    /// Two columns inside the page's margins, as `WideColumns` lays a page of sections out.
    private var split: PlaceColumnsSplit? {
        guard WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize) else { return nil }
        let margin = WideLayout.margin
        let fold = hinge.map { PlaceHinge(minX: $0.minX - margin, maxX: $0.maxX - margin) }
        return WideLayout.columns(width: width - 2 * margin, hinge: fold)
    }

    var body: some View {
        let split = split
        HStack(alignment: .top, spacing: split.map { $0.trailingX - $0.leadingWidth } ?? Spacing.s0) {
            list(split != nil)
                .frame(width: split?.leadingWidth)
            if let split {
                ScrollView {
                    panel().padding(.vertical, Spacing.s3)
                }
                .frame(width: split.trailingWidth)
            }
        }
        .padding(.horizontal, split == nil ? Spacing.s0 : WideLayout.margin)
        // Zero, not the two fixed widths, is the least it can be: `width` is the room given, so the two follow a window
        // that gets narrower.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        // As `WideColumns`: the open Duo's reading column holds only one of the two, so they ask it for the window's
        // width; on an iPad the screen asks (`wideColumnsScreen()`).
        .readableColumnWidens(from: asksForWidth ? WideLayout.minimumScreenWidth : .infinity)
    }

    private var asksForWidth: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && columnWidth < WideLayout.minimumScreenWidth
    }
}

/// The picked time: when it is, who is free then, and Book.
struct SuggestedTimeCard: View {
    let slot: SuggestedSlot
    let tz: String
    let durationMin: Int
    let isBest: Bool
    /// "Ava covers", for a time one member takes.
    let covererName: String?
    let isBooking: Bool
    let onBook: () async -> Void

    var body: some View {
        FindATimeCard {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                HStack(spacing: Spacing.s2) {
                    Text(FindATimeFormat.dayLabel(utcISO: slot.slot.start, tz: tz))
                        .font(.system(size: 19, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    if isBest { FindATimeBestBadge() }
                }
                Text("\(FindATimeFormat.timeRangeLabel(startUTC: slot.slot.start, endUTC: slot.slot.end, tz: tz)) · \(durationMin) min")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.homeDark)
                if let covererName {
                    FindATimeCoversPill(name: covererName).padding(.top, Spacing.s1)
                }
            }
            SuggestedTimeMembers(slot: slot)
            FindATimePrimaryButton(title: "Book it", icon: .check, isLoading: isBooking) { await onBook() }
                .padBottomActionWidth()
        }
    }
}

/// Each member, free or not at a suggested time.
struct SuggestedTimeMembers: View {
    let slot: SuggestedSlot

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(slot.coverageLabel)
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(slot.allFree ? Theme.Color.homeDark : Theme.Color.appTextSecondary)
            ForEach(slot.members) { member in
                let free = slot.freeMemberIds.contains(member.id)
                HStack(spacing: Spacing.s2) {
                    MemberAvatarBadge(member: member, size: 28, dimmed: !free, showsBorder: false)
                    Text(member.displayName)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(free ? Theme.Color.appText : Theme.Color.appTextSecondary)
                        .lineLimit(1)
                    Spacer(minLength: Spacing.s2)
                    // Not "Busy": it may be someone who has set no hours.
                    Text(free ? "Free" : "Not free")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(free ? Theme.Color.homeDark : Theme.Color.appTextSecondary)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 3)
                        .background(free ? Theme.Color.homeBg : Theme.Color.appSurfaceSunken)
                        .clipShape(Capsule())
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Beside the one time that works, who is free then; nothing in one column, where the card's dots say it.
struct SuggestedTimeMembersBeside: View {
    let slot: SuggestedSlot
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            FindATimeCard { SuggestedTimeMembers(slot: slot) }
        }
    }
}

struct FindATimeBestBadge: View {
    var body: some View {
        HStack(spacing: 3) {
            Icon(.star, size: 9, color: Theme.Color.homeDark)
            Text("BEST")
        }
        .font(.system(size: 9, weight: .bold))
        .foregroundStyle(Theme.Color.homeDark)
        .padding(.horizontal, Spacing.s1)
        .padding(.vertical, 2)
        .background(Theme.Color.homeBg)
        .clipShape(Capsule())
    }
}

/// "Ava covers": the one member a round-robin time goes to.
struct FindATimeCoversPill: View {
    let name: String

    var body: some View {
        HStack(spacing: 3) {
            Icon(.userCheck, size: 10, color: Theme.Color.business)
            Text("\(name) covers")
        }
        .font(.system(size: 9.5, weight: .bold))
        .foregroundStyle(Theme.Color.business)
        .padding(.horizontal, Spacing.s1)
        .padding(.vertical, 2)
        .background(Theme.Color.businessBg)
        .clipShape(Capsule())
    }
}
