//
//  CrewDayAddressField.swift
//  Pantopus
//
//  An address picked from a list as it is typed (`/api/geo/autocomplete`, then `/resolve`): a household's own home, or any
//  address on a crew's street. Words that were typed and never picked say so, since only a picked one has a place.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayAddressSearch {
    private(set) var suggestions: [GeoSuggestion] = []
    private(set) var isWorking = false
    private(set) var problem: String?
    private var search: Task<Void, Never>?

    func look(for words: String) {
        search?.cancel()
        problem = nil
        let query = words.trimmingCharacters(in: .whitespaces)
        guard query.count >= 3 else { return suggestions = [] }
        search = Task {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            let answer: GeoAutocompleteResponse? = try? await APIClient.shared.request(
                GeoEndpoints.autocomplete(query: query, streetOnly: true)
            )
            if !Task.isCancelled { suggestions = answer?.suggestions ?? [] }
        }
    }

    func resolve(_ suggestion: GeoSuggestion) async -> NormalizedAddress? {
        isWorking = true
        defer { isWorking = false }
        do {
            let answer: GeoResolveResponse = try await APIClient.shared.request(GeoEndpoints.resolve(suggestionId: suggestion.suggestionId))
            suggestions = []
            return answer.normalized
        } catch {
            problem = "We couldn't find that address. Pick it from the list again."
            return nil
        }
    }

    func close() {
        search?.cancel()
        suggestions = []
    }
}

struct CrewDayAddressField: View {
    let label: String
    var hint: String?
    var placeholder = "House number and street"
    /// Said once the person has typed and not picked.
    let unpicked: String
    /// Pressed on without an address: says it even while nothing is typed.
    var isMissing = false
    @Binding var typed: String
    let isPicked: Bool
    let identifier: String
    let onPick: (NormalizedAddress) -> Void
    let onEdit: () -> Void
    @State private var search = CrewDayAddressSearch()
    /// What was typed by a pick, not by the person.
    @State private var settled: String?
    @FocusState private var isTyping: Bool
    @Environment(\.crewDayShowAtTop) private var showAtTop

    private var saysUnpicked: Bool {
        guard !isPicked else { return false }
        return isMissing || (!isTyping && typed.trimmingCharacters(in: .whitespaces).count > 2)
    }

    var body: some View {
        CrewDayField(label: label, hint: hint, problem: search.problem ?? (saysUnpicked ? unpicked : nil)) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    TextField(placeholder, text: $typed)
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appText)
                        .textContentType(.fullStreetAddress)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .focused($isTyping)
                        .accessibilityLabel(label)
                        .accessibilityIdentifier(identifier)
                    if search.isWorking {
                        ProgressView().controlSize(.small)
                    } else if isPicked {
                        Icon(.checkCircle, size: 18, color: Theme.Color.success).accessibilityLabel("Address found")
                    }
                }
                .crewDayBox(isTyping: $isTyping, isWrong: saysUnpicked)
                if !search.suggestions.isEmpty { list }
            }
        }
        .id(identifier)
        // The list opens under the words, where the keyboard may stand: they go up together.
        .onChange(of: search.suggestions.isEmpty) { _, isEmpty in
            if !isEmpty { showAtTop(identifier) }
        }
        .onChange(of: typed) { _, words in
            guard words != settled else { return }
            settled = nil
            onEdit()
            search.look(for: words)
        }
        .onAppear { if isPicked { settled = typed } }
        .onDisappear { search.close() }
    }

    private var list: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(search.suggestions) { suggestion in
                if suggestion.id != search.suggestions.first?.id { Divider().overlay(Theme.Color.appBorderSubtle) }
                Button {
                    Task {
                        guard let address = await search.resolve(suggestion) else { return }
                        settled = address.address ?? suggestion.primaryText
                        typed = settled ?? ""
                        isTyping = false
                        onPick(address)
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(suggestion.primaryText).scaledFont(15, weight: .medium).foregroundStyle(Theme.Color.appText)
                        if let line = suggestion.secondaryText {
                            Text(line).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s2)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("\(identifier).suggestion")
            }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

extension EnvironmentValues {
    /// Scrolls the page to the part with this id.
    @Entry var crewDayShowAtTop: @MainActor (String) -> Void = { _ in }
}

extension View {
    /// Lets a part of the scroll view inside ask for the top of it, and goes to what was `missing` at a press.
    func crewDayShowsPartsAtTop(press: Int = 0, missing: String? = nil) -> some View {
        ScrollViewReader { proxy in
            environment(\.crewDayShowAtTop) { part in
                withAnimation { proxy.scrollTo(part, anchor: .top) }
            }
            .onChange(of: press) {
                if let missing { withAnimation { proxy.scrollTo(missing, anchor: .top) } }
            }
        }
    }
}
