//
//  FirstVisitView.swift
//  Pantopus
//
//  The first visit (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 4): one question, four choices, or the
//  person's own words. No weather and no place until they have said where they are. Then one answer, never a list, and
//  "Another idea" gives the next. Two columns where they fit.
//

import MapKit
import SwiftUI

/// One of the four.
struct FirstVisitChoice: Identifiable, Equatable {
    let id: String
    let look: NeedsYouLook
    let title: String
}

struct FirstVisitView: View {
    let choices: [FirstVisitChoice]
    let onChoose: (FirstVisitChoice) -> Void
    let onAsk: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            WideColumns {
                if !typeSize.isAccessibilitySize {
                    QuietSky()
                        .frame(height: 130)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.leading, order: 0, trimsTop: Spacing.s3)
                }
                Text(TodayAskBar.words)
                    .scaledFont(27, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, 2)
                    .padding(.top, Spacing.s5)
                    .placeColumn(.leading, order: 1)
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(choices) { choice in
                        if choice.id != choices.first?.id { TakenCareDivider() }
                        TakenCareRow(look: choice.look, title: choice.title, identifier: "firstVisit.\(choice.id)") { onChoose(choice) }
                    }
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 2, trimsTop: Spacing.s1)
                TodayAskBar(words: "Or say it in your own words", onAsk: onAsk)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 3)
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("firstVisit.screen")
    }
}

/// A day's sky over hills, with nobody's house and no weather: nothing is known yet.
struct QuietSky: View {
    var body: some View {
        let sky = SkyPalette.sky(.day, .clear)
        GeometryReader { proxy in
            let size = proxy.size
            ZStack {
                LinearGradient(colors: [sky.top.color, sky.mid.color, sky.bottom.color], startPoint: .top, endPoint: .bottom)
                Circle()
                    .fill(Theme.Color.warningLight)
                    .frame(width: 34, height: 34)
                    .position(x: size.width * 0.62, y: size.height * 0.24)
                hill(size, top: 0.74, lift: 0.1).fill(Theme.Color.home.opacity(0.55))
                hill(size, top: 0.86, lift: 0.05).fill(Theme.Color.home)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityHidden(true)
    }

    private func hill(_ size: CGSize, top: CGFloat, lift: CGFloat) -> Path {
        Path { path in
            path.move(to: CGPoint(x: 0, y: size.height * top))
            path.addCurve(
                to: CGPoint(x: size.width, y: size.height * (top - lift * 0.3)),
                control1: CGPoint(x: size.width * 0.3, y: size.height * (top + lift)),
                control2: CGPoint(x: size.width * 0.65, y: size.height * (top - lift * 1.6))
            )
            path.addLine(to: CGPoint(x: size.width, y: size.height))
            path.addLine(to: CGPoint(x: 0, y: size.height))
            path.closeSubpath()
        }
    }
}

/// One good answer: where it is, what it takes, and two buttons.
struct OneAnswer: Equatable {
    struct Point: Equatable {
        let latitude: Double
        let longitude: Double
    }

    /// "Something to do".
    let heading: String
    /// "Near Waterfront Way, Vancouver".
    let near: String
    let title: String
    let line: String
    /// The way there, or the loop itself; the first is where it starts.
    let path: [Point]
    let yes: String
    let another: String
}

struct OneAnswerView: View {
    let answer: OneAnswer
    let onBack: () -> Void
    let onYes: () -> Void
    let onAnother: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TakenCareTopBar(title: answer.heading, subtitle: answer.near, onBack: onBack)
            ScrollView {
                WideColumns {
                    map
                        .placeColumn(.leading, order: 0)
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Text(answer.title)
                                .scaledFont(21, weight: .bold)
                                .foregroundStyle(Theme.Color.appText)
                                .accessibilityAddTraits(.isHeader)
                            Text(answer.line)
                                .scaledFont(16)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .padding(.bottom, Spacing.s2)
                            DecisionButton(act: Decision.Act(id: "yes", title: answer.yes), action: onYes)
                            DecisionButton(act: Decision.Act(id: "another", title: answer.another, style: .quiet), action: onAnother)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 18)
                        .padding(.bottom, Spacing.s3)
                    }
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .wideColumnsScreen()
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("oneAnswer.screen")
    }

    private var map: some View {
        let points = answer.path.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        return Map(interactionModes: [.pan, .zoom]) {
            MapPolyline(coordinates: points)
                .stroke(Theme.Color.primary600, lineWidth: 5)
            if let start = points.first {
                Annotation("", coordinate: start) {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 18, height: 18)
                        .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 3))
                }
            }
        }
        .frame(height: 320)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityLabel("Map of \(answer.title)")
    }
}
