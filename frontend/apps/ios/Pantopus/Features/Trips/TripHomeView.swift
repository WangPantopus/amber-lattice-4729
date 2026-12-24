//
//  TripHomeView.swift
//  Pantopus
//
//  A trip, in the Plans tab (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 9): its days, then "Home while
//  you're away": who has the dog, who has the packages, what is off until when, and who has been told. Two columns where
//  they fit. Plain values: where they come from is the caller's.
//

import SwiftUI

struct TripHome: Equatable {
    struct Moment: Identifiable, Equatable {
        let id: String
        /// "TUE".
        let day: String
        let number: Int
        let title: String
        let line: String
    }

    struct Care: Identifiable, Equatable {
        let id: String
        let look: NeedsYouLook
        let title: String
        let line: String
    }

    let title: String
    /// "March 9 to 12".
    let dates: String
    let moments: [Moment]
    let care: [Care]
    /// "We've told only Sam and Priya."
    let whoKnows: String
}

struct TripHomeView: View {
    let trip: TripHome
    let onBack: () -> Void
    let onOpen: (String) -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: trip.title, subtitle: trip.dates, onBack: onBack)
            ScrollView {
                WideColumns {
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        ForEach(trip.moments) { moment in
                            if moment.id != trip.moments.first?.id { TakenCareDivider() }
                            DatedRow(day: moment.day, number: moment.number, title: moment.title, line: moment.line) { onOpen(moment.id) }
                        }
                    }
                    .padding(.top, Spacing.s1)
                    .placeColumn(.leading, order: 0)
                    VStack(alignment: .leading, spacing: 0) {
                        TakenCareHeading(title: "Home while you\u{2019}re away")
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            ForEach(trip.care) { care in
                                if care.id != trip.care.first?.id { TakenCareDivider() }
                                TakenCareRow(look: care.look, title: care.title, line: care.line, identifier: "trip.care") {
                                    onOpen(care.id)
                                }
                            }
                        }
                        HStack(spacing: Spacing.s2) {
                            Icon(.lock, size: 15, color: Theme.Color.appTextSecondary)
                                .accessibilityHidden(true)
                            Text(trip.whoKnows)
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.horizontal, 2)
                        .padding(.top, Spacing.s3)
                        .accessibilityElement(children: .combine)
                    }
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s5)
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .wideColumnsScreen()
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("trip.screen")
    }
}

/// A day at the start of a row: "TUE 9", then what is on it.
struct DatedRow: View {
    let day: String
    let number: Int
    let title: String
    let line: String
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize {
                    VStack(spacing: 0) {
                        Text(day)
                            .scaledFont(12, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text("\(number)")
                            .scaledFont(19, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .frame(width: 38)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(typeSize.isAccessibilitySize ? "\(day.capitalized) \(number). \(line)" : line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("datedRow")
    }
}
