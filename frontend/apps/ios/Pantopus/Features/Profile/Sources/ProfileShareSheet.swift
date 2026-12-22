//
//  ProfileShareSheet.swift
//  Pantopus
//
//  "Share your profile" with its parts (board 21, CONTRACT.md §6): the main
//  link with Copy link, Send (the system share sheet, as today) and Show code,
//  then a switch for each part a link shows. On means anyone with the link; off
//  means people signed in to Pantopus. A part that is off simply isn't on the
//  link. Each switch saves at once. A made-up username is never shared: the
//  username prompt comes first. "Who sees what" (board 15, P5.1) chooses how
//  far each part travels, in ProfileWhoSeesWhat.swift.
//

import Observation
import SwiftUI

// swiftlint:disable file_length

@Observable
@MainActor
final class ProfileShareModel {
    enum State: Equatable {
        case loading
        case loaded(ProfileShareDTO)
        case failed
    }

    private(set) var state: State = .loading
    /// A part whose save is on its way: its switch waits.
    private(set) var saving: Set<String> = []
    var toast: String?

    /// Picks on Who sees what's tracks (board 15) not saved yet: shown at once, saved together a moment after the last.
    private(set) var waitingReach: [String: String] = [:]
    /// A pick the server refused, in its words: Who sees what shows it above the tracks, as the web does.
    private(set) var reachError: String?

    /// Each part's setting as first read, so switching one off again goes back to what it was (never wider). A stop
    /// picked on a track becomes what off returns to.
    @ObservationIgnored private var firstSettings: [String: String] = [:]
    @ObservationIgnored private var reachSave: Task<Void, Never>?
    @ObservationIgnored private var saveRound = 0
    @ObservationIgnored private let client: APIClient

    init(client: APIClient = .shared) {
        self.client = client
    }

    var share: ProfileShareDTO? {
        if case let .loaded(share) = state { return share }
        return nil
    }

    func load() async {
        do {
            let share: ProfileShareDTO = try await client.request(ProfilePageEndpoints.share)
            for part in share.parts where firstSettings[part.key] == nil {
                firstSettings[part.key] = part.setting
            }
            state = .loaded(share)
        } catch {
            if case .loaded = state { return }
            state = .failed
        }
    }

    func isOn(_ key: String) -> Bool {
        setting(key) == "anyone"
    }

    /// A part's setting as shown: a pick still waiting to be saved, else the server's.
    func setting(_ key: String) -> String? {
        waitingReach[key] ?? share?.parts.first { $0.key == key }?.setting
    }

    /// A stop picked on a track (board 15): shown at once, saved with any other picks made in the next moment.
    func setReach(_ key: String, to setting: String) {
        guard self.setting(key) != setting else { return }
        waitingReach[key] = setting
        reachError = nil
        reachSave?.cancel()
        reachSave = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(450))
            guard !Task.isCancelled, let self else { return }
            let parts = waitingReach
            // Its own task: a pick made while this save is on its way waits for its own save, never cancels this one.
            Task { @MainActor in await self.saveReach(parts) }
        }
    }

    private func saveReach(_ parts: [String: String]) async {
        guard !parts.isEmpty else { return }
        saveRound += 1
        let round = saveRound
        saving.insert("reach")
        defer { saving.remove("reach") }
        do {
            let share: ProfileShareDTO = try await client.request(ProfilePageEndpoints.saveShare(parts: parts, searchEngines: nil))
            for (key, value) in parts where waitingReach[key] == value {
                waitingReach[key] = nil
            }
            // Only a saved pick becomes what off returns to: one the server refused never widens a part later.
            for (key, value) in parts where value != "anyone" {
                firstSettings[key] = value
            }
            // An older save's answer never replaces a newer one's.
            if round == saveRound { state = .loaded(share) }
            NotificationCenter.default.post(name: .pantopusProfileDidChange, object: nil)
            AccessibilityNotification.Announcement("Saved.").post()
        } catch {
            // Back to what the server last said, with its own sentence ("Your city shows only to people who are signed in.").
            for (key, value) in parts where waitingReach[key] == value {
                waitingReach[key] = nil
            }
            reachError = Self.sentence(error, fallback: "Your change wasn't saved. Try again.")
            AccessibilityNotification.Announcement(reachError ?? "").post()
        }
    }

    /// On: anyone with the link. Off: back to what it was when first read, or people signed in to Pantopus.
    func set(_ key: String, on: Bool) async {
        guard !saving.contains(key) else { return }
        let setting = if on {
            "anyone"
        } else if let first = firstSettings[key], first != "anyone" {
            first
        } else {
            "members"
        }
        await save(key: key, parts: [key: setting], searchEngines: nil)
    }

    func setLinksEnabled(_ on: Bool) async {
        await saveSwitch("links_enabled", ProfilePageEndpoints.setLinksEnabled(on))
    }

    /// "Let people name me on their work" (P2.5).
    func setTiesEnabled(_ on: Bool) async {
        await saveSwitch("ties_enabled", ProfilePageEndpoints.setTiesEnabled(on))
    }

    /// One of the person's own switches; the page under the sheet reads again.
    func saveSwitch(_ key: String, _ endpoint: Endpoint) async {
        guard !saving.contains(key) else { return }
        saving.insert(key)
        defer { saving.remove(key) }
        do {
            let share: ProfileShareDTO = try await client.request(endpoint)
            state = .loaded(share)
            ProfilePageChange.post()
        } catch {
            toast = "Couldn't save that. Try again."
        }
    }

    /// Makes a link; the server's sentence when it can't (ten working links at most).
    func createLink(_ body: ProfileShareLinkBody) async -> String? {
        do {
            _ = try await client.request(ProfilePageEndpoints.createLink(body), as: ProfileShareLinkDTO.self)
            await load()
            return nil
        } catch {
            return Self.sentence(error)
        }
    }

    func updateLink(_ id: String, _ body: ProfileShareLinkBody) async -> String? {
        do {
            _ = try await client.request(ProfilePageEndpoints.updateLink(id: id, body), as: ProfileShareLinkDTO.self)
            await load()
            return nil
        } catch {
            return Self.sentence(error)
        }
    }

    func deleteLink(_ id: String) async -> Bool {
        do {
            _ = try await client.request(ProfilePageEndpoints.deleteLink(id: id), as: EmptyResponse.self)
            await load()
            return true
        } catch {
            toast = "Couldn't delete that link. Try again."
            return false
        }
    }

    private static func sentence(_ error: any Error, fallback: String = "Couldn't save that. Try again.") -> String {
        // The server's own sentence from its `{ error }` body, never the raw JSON.
        if case let APIError.clientError(_, message) = error, let text = APIError.friendlyClientMessage(message) { return text }
        return fallback
    }

    func setSearchEngines(_ on: Bool) async {
        await save(key: "search_engines", parts: nil, searchEngines: on)
    }

    private func save(key: String, parts: [String: String]?, searchEngines: Bool?) async {
        saving.insert(key)
        defer { saving.remove(key) }
        do {
            let share: ProfileShareDTO = try await client.request(
                ProfilePageEndpoints.saveShare(parts: parts, searchEngines: searchEngines)
            )
            state = .loaded(share)
            // Your own page and everyone's next read show the change.
            NotificationCenter.default.post(name: .pantopusProfileDidChange, object: nil)
        } catch {
            toast = "Couldn't save that. Try again."
        }
    }
}

struct ProfileShareSheet: View {
    @State var model: ProfileShareModel
    let name: String
    let avatarURL: URL?
    let avatarColor: ProfileAvatarColor
    let userId: String
    let onClose: () -> Void
    /// The username prompt, for a link that still has the made-up name.
    let onPickUsername: () -> Void
    /// The page exactly as someone signed out sees it.
    let onSeeAsVisitor: () -> Void
    /// Who sees what's "See your profile as" (board 15): Preview as at a distance or as a connection.
    var onPreviewAs: ((ProfileAudience) -> Void)?
    /// The City track's "Change it": Edit profile, where this app keeps "Who sees your city".
    var onChangeCity: (() -> Void)?

    @State private var isSending = false
    /// Who sees what (board 15), pushed over the sheet.
    @State private var whoSeesWhat = false
    @State private var showCode = false
    @State private var copied = false
    /// The link for one purpose being made (nil inside) or looked after.
    @State private var editing: ProfileShareLinkEditing?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    switch model.state {
                    case .loading:
                        // In the loaded page's columns, so nothing moves when it arrives.
                        PadSectionStack {
                            Shimmer(height: 120, cornerRadius: 20)
                                .padSectionColumn(.leading, order: 0)
                            Shimmer(height: 260, cornerRadius: 20)
                                .padding(.top, Spacing.s3)
                                .padSectionColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                        }
                    case .failed:
                        EmptyState(
                            icon: .alertCircle,
                            headline: "Couldn't load your sharing",
                            subcopy: "Check your connection and try again.",
                            cta: EmptyState.CTA(title: "Try again") { await model.load() }
                        )
                    case let .loaded(share):
                        loaded(share)
                    }
                }
                .padding(Spacing.s4)
            }
            // A page-sized sheet on an iPad: the link and card beside the parts and links where they fit, else the
            // profile's column.
            .padSectionScreen()
            .profileColumn()
            .background(Theme.Color.appBg)
            .navigationDestination(isPresented: $whoSeesWhat) {
                ProfileWhoSeesWhat(model: model, onPreviewAs: onPreviewAs, onChangeCity: onChangeCity)
                    .profileColumn()
            }
            .navigationTitle("Share your profile")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(action: onClose) {
                        Icon(.x, size: 20, color: Theme.Color.appText)
                    }
                    .accessibilityLabel("Close")
                }
            }
            .closesOnEscape(perform: onClose)
        }
        .task { await model.load() }
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .padding(.bottom, Spacing.s10)
                    .dismissToast(after: toast, minimum: 2) { model.toast = nil }
            }
        }
        .sheet(item: $editing) { item in
            if let share = model.share {
                ProfileShareLinkEditor(model: model, share: share, link: item.link) { editing = nil }
                    .presentationSizingPageOnIPad() // A system form: page-sized on an iPad, in a reading column.
            }
        }
        .fullScreenCover(isPresented: $showCode) {
            if let url = model.share.flatMap(Self.appURL) { ProfileLinkCode(url: url, name: name) { showCode = false } }
        }
        .accessibilityIdentifier("profileShareSheet")
    }

    // MARK: - The link

    /// The link, its code and card, then the parts and links. On a wide iPad the link, card and "See it as a visitor"
    /// on the left and the parts and links beside them; a phone and the iPhone Duo keep the one stack, 12 pt apart.
    private func loaded(_ share: ProfileShareDTO) -> some View {
        PadSectionStack {
            linkCard(share)
                .padSectionColumn(.leading, order: 0)
            ProfileShareCardRow(share: share)
                .padding(.top, Spacing.s3)
                .padSectionColumn(.leading, order: 1, trimsTop: Spacing.s3)
            Text(Self.partsNote)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .padding(.top, Spacing.s3)
                .padSectionColumn(.trailing, order: 2, trimsTop: Spacing.s3)
            if share.parts.contains(where: { $0.choices != nil }) {
                ProfileShareWhoSeesWhatRow { whoSeesWhat = true }
                    .padding(.top, Spacing.s3)
                    .padSectionColumn(.trailing, order: 3, trimsTop: Spacing.s3)
            }
            parts(share)
                .padding(.top, Spacing.s3)
                .padSectionColumn(.trailing, order: 4, trimsTop: Spacing.s3)
            ProfileShareLinksSection(model: model, share: share) { link in
                editing = ProfileShareLinkEditing(link: link)
            }
            .padding(.top, Spacing.s3)
            .padSectionColumn(.trailing, order: 5, trimsTop: Spacing.s3)
            Button(action: onSeeAsVisitor) {
                ProfileActionButton(title: "See it as a visitor", icon: .eye, style: .secondary)
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.lg)
            .padding(.top, Spacing.s3 + Spacing.s2)
            .accessibilityIdentifier("profileShareSeeAsVisitor")
            .padSectionColumn(.leading, order: 6, trimsTop: Spacing.s3)
        }
    }

    private func linkCard(_ share: ProfileShareDTO) -> some View {
        let appURL = Self.appURL(share)
        let shown = appURL.map { Self.shown($0) } ?? share.username
        return ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(spacing: Spacing.s3) {
                    ProfileAvatarDisc(name: name, showsInitials: !name.isEmpty, imageURL: avatarURL, color: avatarColor, size: 40)
                        .momentsRing(of: userId, spoken: false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(share.usernameIsMadeUp ? "Pick a username first" : shown)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(share.usernameIsMadeUp
                            ? "Your link uses a name Pantopus made up. Choose your own before you share it."
                            : "Anyone with this link can open it. No account needed.")
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if share.usernameIsMadeUp {
                    Button(action: onPickUsername) {
                        ProfileActionButton(title: "Pick a username", icon: .atSign)
                    }
                    .buttonStyle(.plain)
                    .pointerLift(cornerRadius: Radii.lg)
                    .accessibilityIdentifier("profileSharePickUsername")
                } else if let url = appURL {
                    let layout = typeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(spacing: Spacing.s2))
                        : AnyLayout(HStackLayout(spacing: Spacing.s2))
                    layout {
                        ProfileActionButton(title: copied ? "Copied" : "Copy link", icon: nil)
                            .button {
                                UIPasteboard.general.url = url
                                copied = true
                                Task { @MainActor in
                                    try? await Task.sleep(for: .seconds(2))
                                    copied = false
                                }
                            }
                            .accessibilityIdentifier("profileShareCopy")
                        ProfileActionButton(title: "Send", icon: nil, style: .secondary)
                            .button { isSending = true }
                            .accessibilityIdentifier("profileShareSend")
                            .systemShareSheet(isPresented: $isSending) { [url] }
                        ProfileActionButton(title: "Show code", icon: nil, style: .secondary)
                            .button(spoken: "Show a code for your link") { showCode = true }
                            .accessibilityIdentifier("profileShareCode")
                    }
                }
            }
        }
    }

    // MARK: - Parts

    private static let partsNote =
        "A part you switch off simply isn't there. Nothing on the page says it exists, and the page closes up around it."

    private struct PartRow {
        let key: String
        let title: String
        let detail: String?
    }

    private func parts(_ share: ProfileShareDTO) -> some View {
        let present = Dictionary(share.parts.map { ($0.key, $0) }) { first, _ in first }
        /// A part with nothing in it has no switch yet (CONTRACT §6).
        func shown(_ rows: [PartRow]) -> [PartRow] {
            rows.filter { present[$0.key]?.hasContent == true }
        }
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            let about = shown([
                PartRow(key: "says", title: "Says", detail: "Your one line"),
                PartRow(key: "prompts", title: "Get to know", detail: "Your answers"),
                PartRow(key: "shelf", title: "Shelf", detail: nil),
                PartRow(key: "city", title: "City", detail: cityDetail(share))
            ])
            section("About you", always: "Portrait, name and rings", rows: about, share: share)
            let done = shown([
                PartRow(key: "work", title: "Work", detail: workDetail(share)),
                PartRow(key: "known_for", title: "Known for", detail: "Writers show by name only if they allow it."),
                PartRow(key: "reviews", title: "Reviews", detail: "All of them or none"),
                PartRow(key: "record_work", title: "Record: work and learning", detail: nil),
                PartRow(key: "record_home", title: "Record: home", detail: "That your home is verified. Never the address."),
                PartRow(key: "record_others", title: "Record: with others", detail: nil),
                PartRow(key: "met", title: "Met in person", detail: "A count. Names are never on a shared page.")
            ])
            section("What you've done", always: nil, rows: done, share: share)
            ProfileBlockCard(padded: false) {
                sectionTitle("Reaching you")
                ForEach(shown([PartRow(key: "doors", title: "Doors", detail: "A visitor signs in to use one.")]), id: \.key) { row in
                    partSwitch(row, share: share)
                    ProfileRowDivider(inset: 0)
                }
                ProfileTileRow(title: "Phone and email", detail: "Never on a link. Connections only.")
            }
            ProfileBlockCard(padded: false) {
                Toggle(isOn: Binding(
                    get: { share.searchEngines },
                    set: { on in Task { await model.setSearchEngines(on) } }
                )) {
                    rowText(
                        "Let search engines list this page",
                        detail: share.linksEnabled == nil
                            ? "On unless you switch it off."
                            : "On unless you switch it off. Links for one purpose are never listed."
                    )
                }
                .tint(Theme.Color.primarySolid)
                .disabled(model.saving.contains("search_engines"))
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityIdentifier("profileSharePart_search_engines")
            }
            ProfileShareTiesRow(model: model, share: share)
        }
    }

    @ViewBuilder
    private func section(_ title: String, always: String?, rows: [PartRow], share: ProfileShareDTO) -> some View {
        if always != nil || !rows.isEmpty {
            ProfileBlockCard(padded: false) {
                sectionTitle(title)
                if let always {
                    ProfileTileRow(title: always, detail: "Always shown")
                }
                ForEach(Array(rows.enumerated()), id: \.element.key) { index, row in
                    if index > 0 || always != nil { ProfileRowDivider(inset: 0) }
                    partSwitch(row, share: share)
                }
            }
        }
    }

    private func sectionTitle(_ title: String) -> some View {
        ProfileBlockTitle(title: title)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, 14)
            .padding(.bottom, 2)
    }

    /// On: anyone with the link; off: back to where the part was (ProfileSharePartRow). With distances a part that
    /// can't reach the link opens Who sees what.
    private func partSwitch(_ row: PartRow, share: ProfileShareDTO) -> some View {
        let change = row.key == "city" ? onChangeCity : nil
        return ProfileSharePartRow(model: model, share: share, key: row.key, title: row.title, detail: row.detail, onChangeCity: change) {
            whoSeesWhat = true
        }
    }

    private func rowText(_ title: String, detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let detail {
                Text(detail)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// "12 of your 18 pieces", counted by the server from each piece's "Who sees it" (phase 2).
    private func workDetail(_ share: ProfileShareDTO) -> String {
        guard let pieces = share.workPieces, pieces.total > 0 else { return "What you can do and your pieces" }
        return "\(pieces.shown) of your \(pieces.total) \(pieces.total == 1 ? "piece" : "pieces")"
    }

    /// The city follows "Who sees your city": a link shows it only where that allows anyone (the web's words; the
    /// row adds "Change it" when the city is held).
    private func cityDetail(_ share: ProfileShareDTO) -> String {
        switch share.cityLimit {
        case "anyone": model.isOn("city") ? "Your city and state, never more" : "Off, the page names no place"
        case "none": "Your privacy settings keep your city to you."
        default: "Your privacy settings keep your city to connections."
        }
    }
}
