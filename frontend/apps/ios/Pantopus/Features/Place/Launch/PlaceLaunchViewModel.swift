//
//  PlaceLaunchViewModel.swift
//  Pantopus
//
//  Drives the signed-out acquisition funnel (A1 → A2 → C0 → A6): the
//  address typeahead (GET /api/geo/autocomplete, keyless), the anonymous
//  T0 preview (GET /api/public/place), and the non-US "coming to your
//  region" branch. The selected place is stashed (PlacePendingStore) so
//  the funnel's "Create account" wall can save it after sign-up.
//

import SwiftUI

@Observable
@MainActor
final class PlaceLaunchViewModel {
    enum Step: Equatable {
        case hero
        case preview(PlacePreview)
        case region(message: String)
    }

    private(set) var step: Step = .hero
    private(set) var suggestions: [GeoSuggestion] = []
    private(set) var isLoadingPreview = false
    var query = "" {
        didSet {
            // The field writes its text back when typing ends: not a new question.
            guard query != oldValue else { return }
            selected = nil
            errorMessage = nil
            lookupTask?.cancel()
            isLoadingPreview = false
            scheduleAutocomplete()
        }
    }

    private var selected: GeoSuggestion?
    /// The address the showing preview was looked up with: the record page
    /// asks for the same one.
    private(set) var lookedUpAddress: String?
    var errorMessage: String?

    private let api: APIClient
    private var autocompleteTask: Task<Void, Never>?
    private var lookupTask: Task<Void, Never>?

    init(api: APIClient = .shared) {
        self.api = api
    }

    var isTyping: Bool {
        !query.trimmingCharacters(in: .whitespaces).isEmpty
    }

    // MARK: - Autocomplete (debounced)

    private func scheduleAutocomplete() {
        autocompleteTask?.cancel()
        let q = query.trimmingCharacters(in: .whitespaces)
        // The last suggestions stay up until the next answer.
        guard q.count >= 3 else { suggestions = []
            return
        }
        autocompleteTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(220))
            guard !Task.isCancelled, let self else { return }
            await fetchSuggestions(q)
        }
    }

    private func fetchSuggestions(_ q: String) async {
        do {
            let response: GeoAutocompleteResponse = try await api.request(
                GeoEndpoints.autocomplete(query: q, near: AddressSuggestions.knownPoint, streetOnly: true)
            )
            guard !Task.isCancelled, q == query.trimmingCharacters(in: .whitespaces) else { return }
            suggestions = response.suggestions
        } catch {
            guard !Task.isCancelled, q == query.trimmingCharacters(in: .whitespaces) else { return }
            suggestions = []
            // Out of suggestions for today (or everyone's are busy): a typed
            // address still works through See your place.
            errorMessage = Self.isLimit(error)
                ? "Address suggestions aren’t available right now. Type the full address, then tap See your place."
                : "We couldn’t look up addresses right now. Try again or enter the full address."
        }
    }

    /// A 429: the server's own sentence (today's lookups are used, or
    /// lookups are busy) is what the screen should say.
    private static func isLimit(_ error: Error) -> Bool {
        guard case let .clientError(status, _) = error as? APIError else { return false }
        return status == 429
    }

    // MARK: - Selection → preview

    /// Return, or "See your place": the suggestion the words name, else the address as it was typed.
    func lookUp() {
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return }
        if selected == nil, let named = suggestions.first(where: { $0.isNamed(by: typed) }) {
            select(named)
            return
        }
        autocompleteTask?.cancel()
        suggestions = []
        loadPreview(address: selected?.label ?? typed)
    }

    func select(_ suggestion: GeoSuggestion) {
        query = suggestion.label
        autocompleteTask?.cancel()
        suggestions = []
        selected = suggestion
        loadPreview(address: suggestion.label)
    }

    func loadPreview(address: String) {
        lookupTask?.cancel()
        errorMessage = nil
        isLoadingPreview = true
        lookupTask = Task { [weak self] in
            guard let self else { return }
            defer { if !Task.isCancelled { self.isLoadingPreview = false } }
            do {
                let preview: PlacePreview = try await api.request(PlaceEndpoints.publicPreview(address: address))
                guard !Task.isCancelled else { return }
                switch preview.status {
                case .ready, .partial:
                    lookedUpAddress = address
                    step = .preview(preview)
                case .unsupportedRegion:
                    step = .region(message: preview.message ?? "Home features are coming to your region.")
                case .couldNotPlace:
                    step = .hero
                    errorMessage = preview.message ?? "We couldn’t find that address. Try adding the city and state."
                case .unknown:
                    step = .hero
                    errorMessage = "We couldn’t load this address. Please try again."
                }
            } catch {
                guard !Task.isCancelled else { return }
                errorMessage = Self.isLimit(error)
                    ? error.localizedDescription
                    : "We couldn’t load this address. Please try again."
            }
        }
    }

    func retryPreview() {
        guard !isLoadingPreview, let lookedUpAddress else { return }
        loadPreview(address: lookedUpAddress)
    }

    func prepareForAuth() -> Bool {
        keepsPreview(orSays: "Look up your address again to keep it through sign-in.")
    }

    /// Signed-in "Save a place": keeps the chosen preview for the private
    /// save confirmation (`PendingPlaceView`).
    func prepareForSave() -> Bool {
        keepsPreview(orSays: "Look up the address again to save it.")
    }

    /// Keeps the address the preview shows: the suggestion picked, else the preview's own address and point (the words
    /// typed, where it names none).
    private func keepsPreview(orSays problem: String) -> Bool {
        if let selected, PlacePendingStore.stash(selected) { return true }
        if case let .preview(preview) = step, let lookedUpAddress, PlacePendingStore.stash(
            label: preview.place?.oneLine ?? lookedUpAddress,
            latitude: preview.place?.latitude,
            longitude: preview.place?.longitude
        ) { return true }
        step = .hero
        errorMessage = problem
        return false
    }

    func backToHero() {
        lookupTask?.cancel()
        isLoadingPreview = false
        PlacePendingStore.clear()
        step = .hero
    }
}
