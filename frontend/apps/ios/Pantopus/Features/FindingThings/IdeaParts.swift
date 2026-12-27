//
//  IdeaParts.swift
//  Pantopus
//
//  The pieces "Finding things" is drawn with, on its own page, on Today, at the top of Around you and in Ask Pantopus: the
//  idea with where its facts come from, the server's words where there is none, the small map, the field for a town, and
//  what shows while it looks.
//

import MapKit
import SwiftUI

/// The few sentences the app holds itself (contract, sections 8 and 9); every other word is the server's.
enum IdeaSentences {
    static let ownWords = "Or say it in your own words"
    static let another = "Another idea"
    static let change = "Change"
    static let rightNow = "Right now"
    static let notToday = "Not today"
    static let looking = "Looking nearby\u{2026}"
    static let stop = "Stop"
    static let town = "Town or ZIP code"
    static let typePlace = "Type a place"
    static let find = "Look there"
    static let noLocation = "We can\u{2019}t see where you are. Type a town or ZIP code instead."
    static let noLocationForFriends = "We can\u{2019}t see where you are, so we can\u{2019}t look for plans near you."
    static let tryAgain = "Try again"
    static let openSettings = "Open Settings"
    static let startPlan = "Start a plan"
    static let anotherOrder = "Show me something else"
    static let offlineOrder = "You\u{2019}re offline, so you can\u{2019}t order right now."
    static let lookAgain = "Look again"
    static let orderPassed = IdeaAnswerDTO.Message(
        title: "The price and times may have changed",
        line: "We can look again.",
        note: nil
    )

    static let `where` = IdeaAnswerDTO.Message(
        title: "Where are you?",
        line: "So we can find something close.",
        note: "Used for this answer, then forgotten."
    )
    static let passed = IdeaAnswerDTO.Message(
        title: "This idea has passed",
        line: "It may have closed or started by now.",
        note: nil
    )
    static let failed = IdeaAnswerDTO.Message(
        title: "We couldn\u{2019}t look just now",
        line: "It may be your connection, or it may be us.",
        note: nil
    )
    static let offline = IdeaAnswerDTO.Message(
        title: "You\u{2019}re offline",
        line: "We can\u{2019}t look for something nearby right now.",
        note: nil
    )
    static let tooMany = IdeaAnswerDTO.Message(
        title: "That\u{2019}s a lot of ideas for now",
        line: "Try again in a little while.",
        note: nil
    )

    static func words(for trouble: OneIdeaModel.Trouble) -> IdeaAnswerDTO.Message {
        switch trouble {
        case .offline: offline
        case .tooMany: tooMany
        case .failed: failed
        }
    }

    /// "Lunch nearby" by the hour, as the server's own heading follows it (contract, section 6).
    static func eat(at date: Date = Date(), calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        let minutes = (parts.hour ?? 12) * 60 + (parts.minute ?? 0)
        return switch minutes {
        case 300..<630: "Breakfast nearby"
        case 630..<900: "Lunch nearby"
        case 1020..<1290: "Dinner nearby"
        default: "Something to eat nearby"
        }
    }
}

extension NeedsYouLook {
    /// An idea's picture, by the server's `look`; one this build doesn't know gets the general one.
    static func idea(_ look: String) -> NeedsYouLook {
        switch look {
        case "food": NeedsYouLook(.utensils, Theme.Color.warning, Theme.Color.warmAmberBg)
        case "coffee": NeedsYouLook(.coffee, Theme.Color.warning, Theme.Color.warmAmberBg)
        case "park", "trail": NeedsYouLook(.trees, Theme.Color.home, Theme.Color.homeBg)
        case "shop": NeedsYouLook(.shoppingBag, Theme.Color.warning, Theme.Color.warmAmberBg)
        case "library": NeedsYouLook(.bookmark, Theme.Color.primaryInk, Theme.Color.primary100)
        case "event": NeedsYouLook(.calendarDays, Theme.Color.primaryInk, Theme.Color.primary100)
        case "people": NeedsYouLook(.users, Theme.Color.primaryInk, Theme.Color.primary100)
        case "home": NeedsYouLook(.home, Theme.Color.home, Theme.Color.homeBg)
        default: NeedsYouLook(.mapPin, Theme.Color.home, Theme.Color.homeBg)
        }
    }
}

/// An idea's words: its name, one line, its facts, and always where they come from.
struct IdeaWords: View {
    let idea: IdeaDTO
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: 14) {
                if !typeSize.isAccessibilitySize { NeedsYouPicture(look: .idea(idea.look), size: 46) }
                VStack(alignment: .leading, spacing: 4) {
                    Text(idea.title)
                        .scaledFont(20, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    if let line = idea.line {
                        Text(line)
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    ForEach((idea.facts ?? []).prefix(3), id: \.self) { fact in
                        Text(fact)
                            .scaledFont(15, weight: .medium)
                            .foregroundStyle(Theme.Color.appText)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let source = idea.source { IdeaSource(source: source) }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// "Listed hours, as of November 5. They may have changed." and the licence's credit, which opens its page.
struct IdeaSource: View {
    let source: IdeaDTO.Source

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let line = source.line {
                Text(line)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let credit = source.credit {
                if let url = source.url.flatMap(URL.init(string:)), url.scheme == "https" {
                    // Aligned inside the link: one with a title centers its second line.
                    Link(destination: url) { Text(credit).multilineTextAlignment(.leading) }
                        .foregroundStyle(Theme.Color.primaryInk)
                } else {
                    Text(credit)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .scaledFont(13)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("idea.source")
    }
}

/// "Near Camas, WA · Change": where the answer is for, and the way to another place.
struct NearLine: View {
    let label: String
    var isEnabled = true
    /// Nil for an answer that isn't about a place.
    let onChange: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s0))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s1))
        layout {
            Text(label)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let onChange {
                if !typeSize.isAccessibilitySize {
                    Text("\u{00B7}")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                }
                Button(action: onChange) {
                    Text(IdeaSentences.change)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .padding(.trailing, Spacing.s3)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .disabled(!isEnabled)
                .opacity(isEnabled ? 1 : 0.45)
                // A whole finger's height in a line of small words.
                .padding(.vertical, typeSize.isAccessibilitySize ? 0 : -Spacing.s3)
                .accessibilityLabel("Change the place")
                .accessibilityIdentifier("idea.changePlace")
            }
        }
    }
}

/// An idea's buttons: where it leads, beside "Another idea". Every other one is quiet, under those two.
struct IdeaButtons: View {
    let idea: IdeaDTO
    var isOnline = true
    let onRun: (IdeaActionDTO) -> Void
    let onAnother: (() -> Void)?

    var body: some View {
        let actions = IdeaActs.shown(idea.actions)
        VStack(spacing: Spacing.s1) {
            if onAnother == nil, let first = actions.first {
                // As the server says: "See where it is" is plain on a place we aren't sure of.
                DecisionButton(act: IdeaActs.act(first)) { onRun(first) }
            } else {
                NeedsYouActs(acts: main(actions.first))
            }
            ForEach(actions.dropFirst(), id: \.self) { action in
                DecisionButton(act: IdeaActs.act(action, isQuiet: true)) { onRun(action) }
            }
        }
    }

    private func main(_ first: IdeaActionDTO?) -> [NeedsYouActLabel] {
        [
            first.map { action in
                NeedsYouActLabel(
                    title: action.label,
                    isMain: true,
                    identifier: "decision.act.\(action.kind)",
                    maps: action.mapsPlace
                ) { onRun(action) }
            },
            onAnother.map {
                NeedsYouActLabel(
                    title: IdeaSentences.another,
                    isMain: first == nil,
                    rests: !isOnline,
                    identifier: "decision.act.another",
                    action: $0
                )
            }
        ].compactMap(\.self)
    }
}

/// The idea on its own page: the map on top on a phone, its words and its buttons.
struct IdeaCard: View {
    let idea: IdeaDTO
    var showsMap = true
    var showsButtons = true
    var isOnline = true
    let onRun: (IdeaActionDTO) -> Void
    /// "Another idea", where there may be one.
    var onAnother: (() -> Void)?

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s0) {
            if showsMap, let point = idea.point { IdeaMap(point: point, name: idea.title, isAlone: false) }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                IdeaWords(idea: idea)
                    .padding(.bottom, Spacing.s2)
                if showsButtons { IdeaButtons(idea: idea, isOnline: isOnline, onRun: onRun, onAnother: onAnother) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, 18)
            .padding(.bottom, Spacing.s3)
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("idea.card")
    }
}

/// The place on a small map with one pin: alone in its column where there are two, else on top of the card. Only one of
/// the two draws. It never shows where the person is.
struct IdeaMap: View {
    let point: CLLocationCoordinate2D
    let name: String
    let isAlone: Bool
    @Environment(\.wideColumnsSplit) private var isSplit

    var body: some View {
        if isAlone == isSplit {
            let shape = RoundedRectangle(cornerRadius: isAlone ? Radii.xl : 0, style: .continuous)
            Map(
                initialPosition: .region(MKCoordinateRegion(center: point, latitudinalMeters: 900, longitudinalMeters: 900)),
                interactionModes: [.pan, .zoom]
            ) {
                Marker(name, coordinate: point)
                    .tint(Theme.Color.primary600)
            }
            .id("\(point.latitude),\(point.longitude)")
            .frame(height: isAlone ? 320 : 200)
            .clipShape(shape)
            .overlay(shape.strokeBorder(isAlone ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
            .accessibilityLabel("Map of \(name)")
        }
    }
}

/// The server's words where there is no idea, with its note and its buttons.
struct IdeaMessageCard<Buttons: View>: View {
    let message: IdeaAnswerDTO.Message
    @ViewBuilder let buttons: () -> Buttons

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(message.title)
                        .scaledFont(20, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    if let line = message.line {
                        Text(line)
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                buttons()
                if let note = message.note {
                    Text(note)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 18)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("idea.message")
    }
}

/// "Looking nearby…", after a second, with Stop.
struct IdeaLooking: View {
    let onStop: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack(spacing: Spacing.s3) {
                ProgressView().controlSize(.small)
                Text(IdeaSentences.looking)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .accessibilityElement(children: .combine)
            DecisionButton(act: Decision.Act(id: "stop", title: IdeaSentences.stop, style: .outlined), action: onStop)
        }
        .padding(.top, Spacing.s4)
        .accessibilityIdentifier("idea.looking")
    }
}

/// Under what shows: the last try for more got nowhere.
struct IdeaTroubleLine: View {
    let trouble: OneIdeaModel.Trouble

    var body: some View {
        let words = IdeaSentences.words(for: trouble)
        Text([words.title, words.line].compactMap(\.self).map { $0.hasSuffix(".") ? $0 : "\($0)." }.joined(separator: " "))
            .scaledFont(14)
            .foregroundStyle(Theme.Color.warning)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("idea.trouble")
    }
}
