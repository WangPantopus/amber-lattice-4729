//
//  TodayNowParts.swift
//  Pantopus
//
//  The simpler Today before it has loaded, when it can't, and how old it is while a refresh takes its time
//  (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 14).
//

import SwiftUI

/// "Updating. This is from 6:58 AM.", above the sky.
struct TodayAgeLine: View {
    let words: String
    let isUpdating: Bool

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if isUpdating {
                ProgressView().controlSize(.small)
            } else {
                Icon(.wifiOff, size: 15, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            Text(words)
                .scaledFont(14, weight: .medium)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .center)
        .padding(.top, Spacing.s2)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.age")
    }
}

/// The sky's shape while the page loads, as tall as the sky will be: the Ask bar under it stays where it is.
private struct SkyShape: View {
    @Environment(\.placeColumnsSplit) private var twoColumns
    @Environment(\.todayScreenSpace) private var screenSpace

    var body: some View {
        let isLow = TodaySkyHero.isLow(on: screenSpace, twoColumns: twoColumns)
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            .fill(Theme.Color.appSurfaceSunken)
            .frame(height: isLow ? TodaySkyHero.lowHeight : TodaySkyHero.height)
            .overlay(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Shimmer(width: 78, height: isLow ? 32 : 44, cornerRadius: Radii.md)
                    Shimmer(width: 96, height: 14, cornerRadius: Radii.sm)
                }
                .padding(18)
            }
            .accessibilityHidden(true)
    }
}

/// The page's shape the first time. The Ask bar works already.
struct TodayNowSkeleton: View {
    let onAsk: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            PlaceColumns(groupsOnPhones: true) {
                if typeSize.isAccessibilitySize {
                    needs.placeColumn(.leading, order: 0)
                }
                VStack(spacing: Spacing.s4) {
                    if !typeSize.isAccessibilitySize {
                        SkyShape()
                    }
                    TodayAsk(onAsk: onAsk)
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.leading, order: 1)
                if !typeSize.isAccessibilitySize {
                    needs.placeColumn(.trailing, order: 2, trimsTop: Spacing.s2)
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        .placeColumnsWiden()
        .accessibilityIdentifier("today.loading")
    }

    private var needs: some View {
        NeedsYouSkeleton()
            .padding(.top, Spacing.s5)
    }
}

/// The day itself couldn't be read. Asking works, and so does what needs the person, which is read by itself.
struct TodayCouldNotLoad: View {
    let now: TodayNowExtras
    let onAsk: () -> Void
    let onTryAgain: () async -> Void
    @State private var isTrying = false

    var body: some View {
        ScrollView {
            PlaceColumns(groupsOnPhones: true) {
                VStack(spacing: Spacing.s4) {
                    // A read that failed doesn't take a link away: its page says what is missing.
                    TodayAsk(hasHome: TodayAsk.hasHome ?? true, onAsk: onAsk)
                    PlaceGroupSurface(horizontalPadding: 18) {
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Text(NeedsYouSentences.dayTitle)
                                .scaledFont(19, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(NeedsYouSentences.dayLine)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            TakenCareWideButton(
                                title: NeedsYouSentences.tryAgain,
                                style: .filled,
                                isEnabled: !isTrying,
                                identifier: "today.tryAgain"
                            ) {
                                isTrying = true
                                Task {
                                    await onTryAgain()
                                    isTrying = false
                                }
                            }
                            .padding(.top, Spacing.s2)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, 18)
                    }
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.leading, order: 0)
                // What needs them is read by itself: it shows if it could be, and only then.
                if now.model.lead != nil {
                    TodayNowSection(now: now)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s2)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .placeColumnsWiden()
        .accessibilityIdentifier("today.couldNotLoad")
    }
}

/// "Today" and the date at the accessibility text sizes. They stay in view over the page, so they stop growing before
/// they would take its room.
struct TodayLargestTitle: View {
    let timeZone: TimeZone

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Today")
                .scaledFont(22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            TimelineView(.everyClockMinute) { minute in
                Text(minute.date.formatted(Date.FormatStyle(timeZone: timeZone).weekday(.wide).month(.wide).day()))
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.title.large")
    }
}
