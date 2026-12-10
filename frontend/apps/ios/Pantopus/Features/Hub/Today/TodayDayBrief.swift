//
//  TodayDayBrief.swift
//  Pantopus
//
//  Today's long brief (founder, 2026-12-04) in At home's top card, where the
//  web draws it in place of the one-line summary: "Your day" in groups, each
//  line one fetched fact followed by its source (an Around you line links to
//  its page, opened in the app's own browser sheet). The once-only question,
//  "What should your brief watch for?", shows under it while the server says
//  to ask, and opens again from the brief's last line. The brief comes from
//  `GET /api/hub/today/brief`; the answer goes to
//  `PUT /api/hub/preferences` (`brief_interests`). Parity twin of the web's
//  `TodayDayBrief`.
//

import Observation
import SwiftUI

/// The place the Today tab shows, which its brief is about.
enum TodayBriefPlace: Hashable {
    case home(id: String)
    case savedPlace(id: String)

    var endpoint: Endpoint {
        switch self {
        case let .home(id): HubEndpoints.todayBrief(homeId: id)
        case let .savedPlace(id): HubEndpoints.todayBrief(savedPlaceId: id)
        }
    }
}

/// The Today tab's brief: read on its own for the place Today shows, kept per account and place, and the question's
/// answer.
@Observable
@MainActor
final class TodayDayBriefModel {
    /// The brief while it has something to say; nil before the first read, or from a server without it.
    private(set) var brief: HubMorningBrief?
    /// The Around you stories the brief lists (lowercased ids): "Top local briefs around you" leaves them out.
    private(set) var listedStoryIds: Set<String> = []
    /// Answered here: the question hides at once, before Today's next read says so.
    private(set) var answered = false
    /// "Choose what your brief watches for" opened the question again.
    private(set) var reopened = false
    private(set) var saving = false
    private(set) var saveFailed = false
    private var viewerId: String?
    private var place: TodayBriefPlace?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The brief has groups to draw.
    var shows: Bool {
        brief?.groups.isEmpty == false
    }

    /// The question shows under the brief.
    var asking: Bool {
        guard let question = brief?.question else { return false }
        return reopened || (question.ask && !answered)
    }

    /// The saved copy at once, then the server's (inside Today's fresh window the copy answers; `force` always asks).
    /// No place (a city kept on the phone, a claim in review): no brief, and nothing asked.
    func load(viewerId: String?, place: TodayBriefPlace?, force: Bool = false) async {
        if viewerId != self.viewerId || place != self.place {
            // Another account or another place starts blank: never another place's brief.
            brief = nil
            listedStoryIds = []
            answered = false
            reopened = false
            saveFailed = false
            self.viewerId = viewerId
            self.place = place
        }
        guard viewerId != nil, let place else { return }
        let store = ScreenStore.store(for: api)
        // The copy is kept per place (the store keys it by the place's id in the query).
        let endpoint = place.endpoint
        if brief == nil, let saved = store.peek(endpoint, as: HubTodayBriefResponse.self) {
            show(saved.value)
        }
        do {
            // Inside Today's fresh window (10 minutes) the saved copy answers.
            let fresh = try await store.load(endpoint, as: HubTodayBriefResponse.self, kind: .today, force: force)
            guard self.viewerId == viewerId, self.place == place else { return }
            show(fresh.value)
        } catch {
            // Offline, a server error or a sign-in change: what shows stays (or nothing).
        }
    }

    private func show(_ response: HubTodayBriefResponse) {
        brief = response.morningBrief
        listedStoryIds = response.listedStoryIds
    }

    /// "Choose what your brief watches for": the question again, with what was saved.
    func reopen() {
        reopened = true
        saveFailed = false
    }

    /// Saves the chosen chips (an empty answer is "Not now"), hides the question and reads Today again.
    func save(_ chosen: Set<String>?) async {
        guard !saving, let choices = brief?.question?.choices else { return }
        saving = true
        saveFailed = false
        defer { saving = false }
        do {
            let answer = chosen.map { Self.answer(choices: choices, chosen: $0) } ?? [:]
            try await api.request(NotificationPreferencesEndpoints.update(["brief_interests": .object(answer)]))
            answered = true
            reopened = false
            await load(viewerId: viewerId, place: place, force: true)
        } catch {
            saveFailed = true
        }
    }

    /// The chosen chips as the answer `PUT /api/hub/preferences` takes.
    static func answer(choices: [HubMorningBrief.Choice], chosen: Set<String>) -> [String: JSONValue] {
        let picked = choices.map(\.id).filter(chosen.contains)
        let kids = picked.filter { $0.hasPrefix("kids:") }.map { JSONValue.string(String($0.dropFirst(5))) }
        let roads = picked.filter { $0.hasPrefix("roads:") }.map { JSONValue.string(String($0.dropFirst(6))) }
        return [
            "kids": .array(kids),
            "roads": .array(roads),
            "outdoors": .bool(chosen.contains("outdoors")),
            "pets": .bool(chosen.contains("pets")),
            "government": .bool(chosen.contains("government"))
        ]
    }
}

/// "Your day" and its question, at the top of At home's briefs card (`TodayLocalBriefsCard`).
struct TodayDayBriefSection: View {
    let model: TodayDayBriefModel

    var body: some View {
        if let brief = model.brief, model.shows {
            VStack(alignment: .leading, spacing: 0) {
                TodayDayBriefLines(brief: brief, offersQuestion: !model.asking) { model.reopen() }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s3)
                    // The way back to the question is 44 pt tall and brings its own room.
                    .padding(.bottom, brief.question != nil && !model.asking ? 0 : Spacing.s3)
                if model.asking, let question = brief.question {
                    TodayDayBriefQuestion(model: model, choices: question.choices)
                        // A new answer from the server starts the chips again.
                        .id(question.choices.map { "\($0.id)\($0.selected ? "+" : "")" }.joined(separator: "|"))
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("todayDayBrief")
        }
    }
}

/// The brief's label and day, its groups and lines, and the way back to the question.
private struct TodayDayBriefLines: View {
    let brief: HubMorningBrief
    /// "Choose what your brief watches for" at the end, while the question isn't showing.
    let offersQuestion: Bool
    let onChoose: () -> Void
    @Environment(\.postPresentationHost) private var host
    @State private var opened: PostSource?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(brief.title.isEmpty ? "Your day" : brief.title, style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if let day = Self.day(brief.date) {
                    Text(day)
                        .scaledFont(11, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            ForEach(brief.groups) { group in
                VStack(alignment: .leading, spacing: 6) {
                    Text(group.title)
                        .scaledFont(13, weight: .bold, relativeTo: .footnote)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Array(group.lines.enumerated()), id: \.element.id) { index, line in
                        Text(Self.text(line, showsSource: Self.showsSource(group.lines, at: index)))
                            .scaledFont(15, relativeTo: .subheadline)
                            .foregroundStyle(Theme.Color.appText)
                            .tint(Theme.Color.primaryInk)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("todayBriefGroup_\(group.id)")
            }
            if brief.question != nil, offersQuestion {
                PlaceInlineAction(title: "Choose what your brief watches for", identifier: "todayBrief.choose", action: onChoose)
                    .padding(.top, -Spacing.s2)
            }
        }
        // A source's page opens in the app's own browser sheet, as a post's "Read at" link does.
        .environment(\.openURL, OpenURLAction { url in
            guard let source = PostSource(url: url.absoluteString, name: nil) else { return .discarded }
            if let host { host.source = source } else { opened = source }
            return .handled
        })
        .postSourceBrowser($opened)
    }

    /// A source without a page is named once, after the last of its lines in a row.
    static func showsSource(_ lines: [HubMorningBrief.Line], at index: Int) -> Bool {
        let line = lines[index]
        guard line.source?.url == nil, index + 1 < lines.count else { return true }
        let next = lines[index + 1]
        return next.source?.url != nil || next.source?.label != line.source?.label
    }

    /// The line, then its source: a link where it has a page, muted words where it doesn't.
    static func text(_ line: HubMorningBrief.Line, showsSource: Bool) -> AttributedString {
        var text = AttributedString(line.text)
        guard showsSource, let label = line.source?.label?.trimmingCharacters(in: .whitespacesAndNewlines),
              !label.isEmpty else { return text }
        let url = ExternalLink.webURL(line.source?.url)
        // Kept on one line, as the web's `whitespace-nowrap`.
        let words = label.replacingOccurrences(of: " ", with: "\u{00A0}")
        var source = AttributedString(url == nil ? words : "\(words)\u{00A0}↗")
        source.font = .caption.weight(url == nil ? .regular : .semibold)
        source.foregroundColor = url == nil ? Theme.Color.appTextMuted : Theme.Color.primaryInk
        source.link = url
        text += AttributedString(" ")
        text += source
        return text
    }

    /// "Friday, Dec 4" for the brief's `YYYY-MM-DD` (the place's day, so read in UTC at noon).
    static func day(_ date: String?) -> String? {
        guard let date, let noon = ISO8601DateFormatter().date(from: "\(date)T12:00:00Z") else { return nil }
        let utc = TimeZone(identifier: "UTC") ?? .gmt
        return noon.formatted(Date.FormatStyle(timeZone: utc).weekday(.wide).month(.abbreviated).day())
    }
}

/// "What should your brief watch for?": the chips, "Not now" and "Save".
private struct TodayDayBriefQuestion: View {
    let model: TodayDayBriefModel
    @State private var chosen: Set<String>
    private let options: [ChipPicker.Option]

    init(model: TodayDayBriefModel, choices: [HubMorningBrief.Choice]) {
        self.model = model
        _chosen = State(initialValue: Set(choices.filter(\.selected).map(\.id)))
        options = choices.map { ChipPicker.Option(id: $0.id, label: $0.label) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("What should your brief watch for?")
                    .scaledFont(15, weight: .bold, relativeTo: .subheadline)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("Asked once. You can change it here any time.")
                    .scaledFont(12, relativeTo: .caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ChipPicker(options: options, selection: $chosen, identifier: "todayBriefChoice")
                .accessibilityElement(children: .contain)
                .accessibilityLabel("What your brief watches for")
            if model.saveFailed {
                Text("Couldn't save that. Try again.")
                    .scaledFont(12, weight: .semibold, relativeTo: .caption)
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("todayBrief.saveError")
            }
            HStack(spacing: Spacing.s2) {
                GhostButton(title: "Not now", isEnabled: !model.saving) { await model.save(nil) }
                    .accessibilityIdentifier("todayBrief.notNow")
                PrimaryButton(title: "Save", isLoading: model.saving) { await model.save(chosen) }
                    .accessibilityIdentifier("todayBrief.save")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Square, edge to edge: the card's own corners round it where it ends.
        .background(Theme.Color.appSurfaceSunken, in: Rectangle())
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todayBriefQuestion")
    }
}
