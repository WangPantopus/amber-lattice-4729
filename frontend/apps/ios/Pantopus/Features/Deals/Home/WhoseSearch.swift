//
//  WhoseSearch.swift
//  Pantopus
//
//  "Just mine" or "Our home's" (`docs/product/deal-agent/14-private-and-home-screens.html`, 46 to 48), in the sheet of a buyer's search
//  and on its owner's page; and the question for whoever starts what somebody at home shared already. Where the server says nothing
//  about the home, nothing is here, and nothing explains it.
//

import SwiftUI

struct WhoseSearch: View {
    let options: [DealHousehold.Option]
    let chosen: String
    var isOff = false
    let onChoose: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Whose search is it?")
            ForEach(options) { option in
                DealCard(
                    title: option.title,
                    line: [option.line, option.why].compactMap(\.self).joined(separator: "\n"),
                    isChosen: option.id == chosen,
                    isOff: !option.offered && option.id != chosen,
                    identifier: "whose.\(option.id)"
                ) { if !isOff, option.id != chosen { onChoose(option.id) } }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("whose")
    }
}

/// The owner's part of one that can be shared: a tap does it, at once and without reading the instructions again.
struct HomeShare: View {
    let dealId: String
    let household: DealHousehold
    let onChanged: (String?) -> Void
    /// What was tapped, until the server says how it stands.
    @State private var sending: String?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            WhoseSearch(
                options: household.options,
                chosen: sending ?? household.choice,
                isOff: sending != nil || !NetworkMonitor.shared.isOnline
            ) { choice in Task { await share(choice) } }
            if let line = household.joinedLine { DealCard(title: line, tone: .good, identifier: "homeShare.joined") }
            if let problem { DealCard(title: problem, tone: .warning, identifier: "homeShare.problem") }
        }
    }

    private func share(_ choice: String) async {
        guard sending == nil else { return }
        (sending, problem) = (choice, nil)
        defer { sending = nil }
        do {
            _ = try await APIClient.shared.request(
                DealEndpoints.shareAtHome(id: dealId, shared: choice == "home"), as: HomeShareAnswer.self
            )
            onChanged(choice == "home" ? nil : "Just yours now. Nobody at home sees it any more.")
        } catch {
            problem = DealWords.words(for: error)
            onChanged(nil)
        }
    }
}

/// Somebody at home looks for the same thing already: a step of its own before the terms, only for one that was shared. Keeping one's
/// own separate sends nothing, and nobody is told.
struct AlreadyLooking: View {
    let found: DealHousehold.Existing
    let onJoined: (String) -> Void
    let onSeparate: () -> Void
    let onClose: () -> Void
    @State private var choice: String?
    @State private var isJoining = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: found.title)
            DealCard(title: found.name, line: found.line, identifier: "alreadyLooking.search")
            ForEach(found.options) { option in
                DealCard(
                    title: option.title, line: option.line, isChosen: choice == option.id, identifier: "alreadyLooking.\(option.id)"
                ) {
                    guard !isJoining else { return }
                    (choice, problem) = (option.id, nil)
                }
            }
            if let note = found.note { DealNote(text: note) }
            if let problem {
                DealCard(title: problem, tone: .warning, identifier: "alreadyLooking.problem").id(RefusalInSight.place)
            }
            DealBottomBar(
                primary: DealAct(
                    title: "Continue",
                    isEnabled: choice != nil && (choice != "join" || NetworkMonitor.shared.isOnline),
                    isBusy: isJoining,
                    identifier: "alreadyLooking.go"
                ) { if choice == "join" { Task { await join() } } else { onSeparate() } },
                quiet: DealAct(title: "Not now", identifier: "alreadyLooking.close", run: onClose),
                why: choice == nil ? "Choose one first." : nil,
                isInline: true
            )
        }
        .onAppear { AccessibilityNotification.ScreenChanged(found.title).post() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("alreadyLooking")
    }

    private func join() async {
        isJoining = true
        defer { isJoining = false }
        do {
            let joined: HomeSearch = try await APIClient.shared.request(DealEndpoints.joinHomeSearch(id: found.id))
            onJoined(joined.id)
        } catch {
            problem = DealWords.words(for: error)
        }
    }
}
