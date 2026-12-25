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

struct FirstVisitView<Before: View, After: View, Start: View>: View {
    let choices: [FirstVisitChoice]
    let onChoose: (FirstVisitChoice) -> Void
    let onAsk: () -> Void
    /// What can't wait, before the question.
    @ViewBuilder let before: () -> Before
    /// What else there is, after the choices.
    @ViewBuilder let after: () -> After
    /// What Today can start from; at the end, or under the question where there are two columns.
    @ViewBuilder let start: () -> Start
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            WideColumns {
                before()
                    .placeColumn(.trailing, order: -1)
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
                FirstVisitChoices(choices: choices, onChoose: onChoose)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s1)
                TodayAskBar(words: "Or say it in your own words", onAsk: onAsk)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 3)
                after()
                    .placeColumn(.trailing, order: 4)
                start()
                    .placeColumn(.leading, order: 5)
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

extension FirstVisitView where Before == EmptyView, After == EmptyView, Start == EmptyView {
    init(choices: [FirstVisitChoice], onChoose: @escaping (FirstVisitChoice) -> Void, onAsk: @escaping () -> Void) {
        self.init(
            choices: choices,
            onChoose: onChoose,
            onAsk: onAsk,
            before: { EmptyView() },
            after: { EmptyView() },
            start: { EmptyView() }
        )
    }
}

/// The same four on a Today that already shows the person's city: under its Ask bar, which asks the question.
struct FirstVisitChoices: View {
    let choices: [FirstVisitChoice]
    let onChoose: (FirstVisitChoice) -> Void
    @Environment(\.workingChoice) private var working

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(choices) { choice in
                if choice.id != choices.first?.id { TakenCareDivider() }
                TakenCareRow(
                    look: choice.look,
                    title: choice.title,
                    isWorking: working == choice.id,
                    identifier: "firstVisit.\(choice.id)"
                ) { onChoose(choice) }
            }
        }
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
                    .fill(RadialGradient(
                        colors: [Theme.Color.warningLight.opacity(0.7), Theme.Color.warningLight.opacity(0)],
                        center: .center,
                        startRadius: 14,
                        endRadius: 52
                    ))
                    .frame(width: 104, height: 104)
                    .position(x: size.width * 0.62, y: size.height * 0.24)
                Circle()
                    .fill(Theme.Color.warningLight)
                    .frame(width: 34, height: 34)
                    .position(x: size.width * 0.62, y: size.height * 0.24)
                cloud.opacity(0.35).position(x: size.width * 0.42, y: size.height * 0.14)
                cloud.position(x: size.width * 0.81, y: size.height * 0.2)
                hill(size, top: 0.74, lift: 0.1).fill(Theme.Color.home.opacity(0.55))
                hill(size, top: 0.86, lift: 0.05).fill(Theme.Color.home)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        // A picture of a day: it keeps its colors in the dark.
        .environment(\.colorScheme, .light)
        .accessibilityHidden(true)
    }

    private var cloud: some View {
        ZStack(alignment: .bottom) {
            Capsule().frame(width: 50, height: 16)
            Circle().frame(width: 24, height: 24).offset(x: 3, y: -4)
            Circle().frame(width: 16, height: 16).offset(x: -11, y: -4)
        }
        .foregroundStyle(Theme.Color.appTextInverse)
        .compositingGroup()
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
                    OneAnswerMap(answer: answer, isAlone: true)
                        .placeColumn(.leading, order: 0)
                    OneAnswerCard(answer: answer, onYes: onYes, onAnother: onAnother)
                        .placeColumn(.trailing, order: 1)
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
}

/// Its words and buttons, under the map in one card on a phone; beside the map where two columns fit.
private struct OneAnswerCard: View {
    let answer: OneAnswer
    let onYes: () -> Void
    let onAnother: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s0) {
            OneAnswerMap(answer: answer, isAlone: false)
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
            .padding(.horizontal, Spacing.s4)
            .padding(.top, 18)
            .padding(.bottom, Spacing.s3)
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }
}

/// The place on a map: alone in its column where there are two, else the top of the card. Only one of the two draws.
private struct OneAnswerMap: View {
    let answer: OneAnswer
    let isAlone: Bool
    @Environment(\.wideColumnsSplit) private var isSplit

    var body: some View {
        if isAlone == isSplit {
            let shape = RoundedRectangle(cornerRadius: isAlone ? Radii.xl : 0, style: .continuous)
            map
                .frame(height: 320)
                .clipShape(shape)
                .overlay(shape.strokeBorder(isAlone ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
                .accessibilityLabel("Map of \(answer.title)")
        }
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
    }
}
