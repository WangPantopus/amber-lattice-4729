//
//  AddressSuggestions.swift
//  Pantopus
//
//  Address suggestions under a street field. Typing asks
//  `GET /api/geo/autocomplete` (debounced); picking one resolves it with
//  `POST /api/geo/resolve` so the form can fill its street, city, state
//  and ZIP. The field itself stays the screen's own, so every form keeps
//  its look; this adds the list under it. A failed lookup says so in one
//  line with Try again: the field still takes a typed address.
//  Parity: Android `AddressSuggestions` (ui/components/AddressSuggestions.kt).
//

import SwiftUI

@Observable
@MainActor
final class AddressSuggestions {
    private(set) var suggestions: [GeoSuggestion] = []
    private(set) var isResolving = false
    /// Why the last search, or the address just picked, didn't come: said under the field with Try again.
    private(set) var problem: String?
    /// Favor suggestions near this point, e.g. the person's own home when
    /// they type a neighbor's address.
    var near: (latitude: Double, longitude: Double)?
    /// One of the person's homes' point, used while `near` isn't set (`findNear`).
    private let homeArea = HomeSearchArea()

    private let streetOnly: Bool
    private let api: APIClient
    private var searchTask: Task<Void, Never>?
    /// The address a pick wrote into the field: an answer, not a new question.
    private var pickedText: String?
    /// The words last typed.
    private var asked = ""

    init(streetOnly: Bool = true, api: APIClient = .shared) {
        self.streetOnly = streetOnly
        self.api = api
    }

    /// Call on every change of the street field's text.
    func textChanged(_ text: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // Some fields write their text back when typing ends: not a new question.
        guard words != asked else { return }
        searchTask?.cancel()
        problem = nil
        asked = words
        guard words.count >= 3, text != pickedText else {
            suggestions = []
            return
        }
        pickedText = nil
        search()
    }

    private func search() {
        let query = asked
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, let self else { return }
            await fetch(query)
        }
    }

    private func fetch(_ query: String) async {
        do {
            let response: GeoAutocompleteResponse = try await api.request(
                GeoEndpoints.autocomplete(query: query, near: near ?? homeArea.point ?? Self.knownPoint, streetOnly: streetOnly)
            )
            guard !Task.isCancelled else { return }
            suggestions = response.suggestions
        } catch {
            guard !Task.isCancelled else { return }
            suggestions = []
            problem = SearchFailure.words(for: error, or: "Couldn't look up addresses. Try again, or type the whole address.")
        }
    }

    /// Resolves a picked suggestion into its parts; nil when it can't be
    /// resolved (`problem` says so) or the words changed meanwhile, and the
    /// typed text stays as it was.
    func choose(_ suggestion: GeoSuggestion) async -> NormalizedAddress? {
        guard suggestions.contains(suggestion), !isResolving else { return nil }
        searchTask?.cancel()
        problem = nil
        let words = asked
        isResolving = true
        defer { isResolving = false }
        do {
            let result: GeoResolveResponse = try await api.request(GeoEndpoints.resolve(suggestionId: suggestion.suggestionId))
            guard words == asked else { return nil }
            suggestions = []
            pickedText = result.normalized.address
            return result.normalized
        } catch {
            guard words == asked else { return nil }
            problem = SearchFailure.words(for: error, or: "Couldn't load that address. Try again.")
            return nil
        }
    }

    /// "Try again" under a search that didn't come; an address that didn't is picked again from the list.
    func searchAgain() {
        problem = nil
        search()
    }

    func dismiss() {
        searchTask?.cancel()
        suggestions = []
        problem = nil
    }

    /// Takes a suggestion as it reads, for a free-text location field that keeps the whole line (no resolve).
    func accept(_ suggestion: GeoSuggestion) {
        searchTask?.cancel()
        pickedText = suggestion.label
        suggestions = []
        problem = nil
    }

    /// The best point this phone already holds, asking nobody: one of your homes', else where the phone last was while
    /// its location is allowed.
    static var knownPoint: (latitude: Double, longitude: Double)? {
        if let homes = HomesStoreReads.peekMyHomes()?.value, let point = point(in: homes, homeId: nil) { return point }
        return DeviceLocationProvider.shared.lastKnown().map { ($0.latitude, $0.longitude) }
    }

    /// Favors suggestions near one of your homes (`homeId` nil: your default Home) without holding the screen up:
    /// asked once, beside the screen's own reads, and used by the searches that come after the answer.
    func findNear(homeId: String? = nil) {
        guard near == nil else { return }
        homeArea.find(homeId: homeId)
    }

    /// Your default Home's map point (else any of your homes'), for `near` on a screen that has no address of its
    /// own yet; nil when none is known.
    static func anyHomePoint() async -> (latitude: Double, longitude: Double)? {
        guard let response = try? await HomesStoreReads.myHomes().value else { return nil }
        return point(in: response, homeId: nil)
    }

    /// One of your homes' map point, for `near`; nil when it isn't known.
    static func homePoint(homeId: String) async -> (latitude: Double, longitude: Double)? {
        guard let response = try? await HomesStoreReads.myHomes().value else { return nil }
        return point(in: response, homeId: homeId)
    }

    /// That home's point in a list of your homes; with no `homeId`, your default Home's, else any home's.
    fileprivate static func point(in response: MyHomesResponse, homeId: String?) -> (latitude: Double, longitude: Double)? {
        let homes = response.homes
        if let homeId {
            guard let point = homes.first(where: { $0.home.id == homeId })?.location else { return nil }
            return (point.latitude, point.longitude)
        }
        let preferred = response.defaultHomeId.flatMap { id in homes.first { $0.home.id == id } }
        guard let point = preferred?.location ?? homes.compactMap(\.location).first else { return nil }
        return (point.latitude, point.longitude)
    }
}

extension GeoSuggestion {
    /// Return on `typed` means this one: every word typed begins one of its words ("123 main st" and "123 Main Street,
    /// Camas"), and the house number is the same.
    func isNamed(by typed: String) -> Bool {
        let words = typed.split { $0.isWhitespace || $0 == "," || $0 == "." }
        guard let first = words.first, SearchWords(words.joined(separator: " ")).begin(label) else { return false }
        return first.first?.isNumber != true
            || primaryText.split(separator: " ").first?.caseInsensitiveCompare(String(first)) == .orderedSame
    }
}

/// One of the person's homes' point as a search area, for a screen's address search. Nothing waits for it:
/// `find` answers from the list of your homes the app already holds, and otherwise asks for that list beside the
/// search, so `point` is nil until it is known and a search before that goes out without an area. Asked once
/// per screen: "none" (no home with a point, or the list couldn't be read) is kept as the answer.
@MainActor
final class HomeSearchArea {
    private(set) var point: (latitude: Double, longitude: Double)?
    private var asked = false

    nonisolated init() {}

    /// `homeId` nil: your default Home (else any of your homes).
    func find(homeId: String? = nil) {
        guard !asked else { return }
        asked = true
        if let held = HomesStoreReads.peekMyHomes()?.value, let known = AddressSuggestions.point(in: held, homeId: homeId) {
            point = known
            return
        }
        Task { [weak self] in
            let found: (latitude: Double, longitude: Double)? = if let homeId {
                await AddressSuggestions.homePoint(homeId: homeId)
            } else {
                await AddressSuggestions.anyHomePoint()
            }
            self?.point = found
        }
    }
}

/// The suggestions under a street field; tapping one hands it to `onChoose`.
struct AddressSuggestionList: View {
    let suggestions: AddressSuggestions
    /// Prefix for each row's accessibility identifier (`<prefix>.<index>`).
    let identifier: String
    let onChoose: (GeoSuggestion) -> Void

    var body: some View {
        if let problem = suggestions.problem {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(problem)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                // An address that didn't load is still in the list, to pick again.
                if suggestions.suggestions.isEmpty {
                    Button { suggestions.searchAgain() } label: { Text("Try again").pantopusTextStyle(.small) }
                        .foregroundStyle(Theme.Color.primaryInk)
                        .buttonStyle(.plain)
                        .frame(minHeight: 44)
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("\(identifier).retry")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("\(identifier).problem")
        }
        if !suggestions.suggestions.isEmpty {
            VStack(spacing: Spacing.s0) {
                ForEach(Array(suggestions.suggestions.enumerated()), id: \.element.id) { index, suggestion in
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    }
                    Button { onChoose(suggestion) } label: { row(suggestion).pointerRowHover() }
                        .buttonStyle(.plain)
                        .disabled(suggestions.isResolving)
                        .accessibilityLabel(
                            [suggestion.primaryText, suggestion.secondaryText].compactMap { $0 }.joined(separator: ", ")
                        )
                        .accessibilityIdentifier("\(identifier).\(index)")
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }

    private func row(_ suggestion: GeoSuggestion) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(.mapPin, size: 15, color: Theme.Color.appTextSecondary)
                .frame(width: 32, height: 32)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(suggestion.primaryText)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(1)
                if let secondary = suggestion.secondaryText, !secondary.isEmpty {
                    Text(secondary)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 48)
        .contentShape(Rectangle())
    }
}

/// Suggestions under a free-text location field ("Where?", a meeting address): it asks as the text changes,
/// nearby first, and a pick puts the suggestion's whole line in the field. The field stays the screen's own.
struct LocationSuggestionList: View {
    let text: String
    /// Prefix for each row's accessibility identifier (`<prefix>.<index>`).
    let identifier: String
    let onPick: (String) -> Void
    @State private var suggestions = AddressSuggestions(streetOnly: false)

    var body: some View {
        AddressSuggestionList(suggestions: suggestions, identifier: identifier) { suggestion in
            suggestions.accept(suggestion)
            onPick(suggestion.label)
        }
        .onChange(of: text) { _, value in suggestions.textChanged(value) }
        .task { if suggestions.near == nil { suggestions.near = await AddressSuggestions.anyHomePoint() } }
    }
}
