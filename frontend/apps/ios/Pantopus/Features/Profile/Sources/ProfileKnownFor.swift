//
//  ProfileKnownFor.swift
//  Pantopus
//
//  Known for's full list (CONTRACT P3.2, board 14): every shown line, with who wrote it, what they did and what it is
//  tied to. The person sees every line they have and chooses Show it, Keep it hidden, hide it later or put it on
//  top; nothing shows until they say so. A writer sees their own line with "Take it back", and "Write a line about
//  Maria" only where the server says they may. The page's own Known for and the write form: ProfileKnownForWrite.
//

import SwiftUI

/// Something on the page changed (a line shown or written, a card answered, the doors or the shelf saved): the
/// page reads again.
extension Notification.Name {
    static let profilePageChanged = Notification.Name("profilePageChanged")
}

enum ProfilePageChange {
    @MainActor static func post() {
        NotificationCenter.default.post(name: .profilePageChanged, object: nil)
    }
}

// MARK: - The list (board 14)

@Observable
@MainActor
final class ProfileKnownForModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed
    }

    let identifier: String
    let username: String?
    let firstName: String
    let isOwner: Bool
    /// "Write a line about Maria", when the page offered it.
    private(set) var write: ProfileKnownForWriteDTO?
    /// The writer's own line from the page: a waiting or hidden one isn't in the shown list.
    private let ownLines: [ProfileKnownForLineDTO]
    private(set) var state: State = .loading
    private(set) var lines: [ProfileKnownForLineDTO] = []
    private(set) var onTop: [String] = []
    private(set) var working: String?
    var problem: String?
    /// The writer has just signed a line: the sentence box is gone (the server sends no `write` once they have one).
    private(set) var wrote = false

    init(
        identifier: String,
        username: String?,
        firstName: String,
        isOwner: Bool,
        write: ProfileKnownForWriteDTO?,
        ownLines: [ProfileKnownForLineDTO]
    ) {
        self.identifier = identifier
        self.username = username
        self.firstName = firstName
        self.isOwner = isOwner
        self.write = write
        self.ownLines = ownLines
    }

    func load() async {
        problem = nil
        do {
            if isOwner {
                let mine: ProfileMyKnownForDTO = try await APIClient.shared.request(ProfilePageEndpoints.myKnownFor())
                onTop = mine.onTop
                lines = mine.lines.sorted { order($0) < order($1) }
            } else {
                var shown: [ProfileKnownForLineDTO] = []
                do {
                    let answer: ProfileKnownForListDTO = try await APIClient.shared.request(
                        ProfilePageEndpoints.knownFor(identifier: identifier)
                    )
                    shown = answer.lines
                } catch APIError.notFound {
                    // No shown line reaches this viewer (yet): the list is empty, not broken.
                    shown = []
                }
                let extra = ownLines.filter { own in !shown.contains { $0.lineId != nil && $0.lineId == own.lineId } }
                lines = shown + extra
            }
            state = .loaded
        } catch is CancellationError {
            return
        } catch {
            if state != .loaded { state = .failed }
        }
    }

    private func order(_ line: ProfileKnownForLineDTO) -> Int {
        switch line.status {
        case "waiting": 0
        case "hidden": 3
        default: onTop.contains(line.lineId ?? "") ? 1 : 2
        }
    }

    var canPutOnTop: Bool {
        onTop.count < 2
    }

    func setShown(_ line: ProfileKnownForLineDTO, shown: Bool) async {
        guard let id = line.lineId else { return }
        await run(id, failure: "Couldn't change that. Try again.") {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.setLineShown(id: id, shown: shown), as: EmptyResponse.self)
        }
    }

    func setOnTop(_ line: ProfileKnownForLineDTO, top: Bool) async {
        guard let id = line.lineId else { return }
        let next = top ? Array((onTop.filter { $0 != id } + [id]).suffix(2)) : onTop.filter { $0 != id }
        await run(id, failure: "Couldn't change that. Try again.") {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.setLinesOnTop(next), as: EmptyResponse.self)
        }
    }

    func takeBack(_ line: ProfileKnownForLineDTO) async {
        guard let id = line.lineId else { return }
        await run(id, failure: "Couldn't take it back. Try again.") {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.takeBackLine(id: id), as: EmptyResponse.self)
        }
    }

    /// The writer signed a line: no more sentence box here, and the page reads again.
    func didWrite() {
        wrote = true
        write = nil
        ProfilePageChange.post()
        Task { await load() }
    }

    private func run(_ id: String, failure: String, _ body: () async throws -> Void) async {
        working = id
        problem = nil
        defer { working = nil }
        do {
            try await body()
            ProfilePageChange.post()
            await load()
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: failure)
        }
    }
}

/// The sheet's routes: the write form is pushed inside it (an editor is never presented from a cover).
enum ProfileKnownForRoute: Hashable {
    case write
}

/// Every shown line (board 14), the person's own lines with their choices, and "Write a line" where offered.
struct ProfileKnownForScreen: View {
    @State var model: ProfileKnownForModel
    @State var path: [ProfileKnownForRoute]
    let onOpenLink: (ProfilePageLinkDTO) -> Void
    let onClose: () -> Void

    init(model: ProfileKnownForModel, writeFirst: Bool, onOpenLink: @escaping (ProfilePageLinkDTO) -> Void, onClose: @escaping () -> Void) {
        _model = State(initialValue: model)
        _path = State(initialValue: writeFirst && model.write != nil ? [.write] : [])
        self.onOpenLink = onOpenLink
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    intro
                    switch model.state {
                    case .loading:
                        ProfileCardColumns(items: [0, 1], id: \.self) { _ in Shimmer(height: 140, cornerRadius: 20) }
                    case .failed:
                        VStack(spacing: Spacing.s3) {
                            Text("Couldn't open the lines.").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                            GhostButton(title: "Try again") { await model.load() }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, Spacing.s6)
                    case .loaded:
                        list
                    }
                    if let problem = model.problem {
                        Text(problem).scaledFont(13).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
                    }
                    writeArea
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .profileColumn()
            .navigationTitle("Known for")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onClose).accessibilityIdentifier("profileKnownForClose")
                }
            }
            .closesOnEscape(enabled: model.working == nil, perform: onClose)
            .navigationDestination(for: ProfileKnownForRoute.self) { _ in
                ProfileWriteLineView(model: model)
            }
        }
        .task { await model.load() }
        .accessibilityIdentifier("profileKnownForScreen")
    }

    private static let ownerEmpty = "No lines yet. When someone you did something with writes one, it waits here for you."

    private var intro: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("What people who were there say")
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(
                "One sentence each, written by someone who did something with \(model.firstName), tied to what they did. "
                    + "\(model.firstName) can hide a line, but can't change one or write one."
            )
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            // As wide as words read well in a page-wide sheet.
            .frame(maxWidth: 680, alignment: .leading)
        }
        .padding(.horizontal, Spacing.s1)
    }

    @ViewBuilder private var list: some View {
        if model.lines.isEmpty {
            Text(model.isOwner ? Self.ownerEmpty : "No lines to show yet.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Spacing.s1)
        } else {
            ProfileCardColumns(items: model.lines, id: \.id) { line in
                ProfileKnownForLineCard(line: line, onOpenTied: line.tiedLink.map { link in { onOpenLink(link) } }) {
                    if model.isOwner {
                        ProfileLineChoices(
                            status: line.status ?? "shown",
                            onTop: model.onTop.contains(line.lineId ?? ""),
                            canPutOnTop: model.canPutOnTop,
                            working: model.working == line.lineId,
                            onShow: { await model.setShown(line, shown: true) },
                            onHide: { await model.setShown(line, shown: false) },
                            setTop: { top in await model.setOnTop(line, top: top) }
                        )
                    } else if line.canTakeBack {
                        ProfileTakeBackRow(firstName: model.firstName, working: model.working == line.lineId) {
                            await model.takeBack(line)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private var writeArea: some View {
        if model.wrote {
            ProfileBlockCard {
                Text("Signed and added. \(model.firstName) sees it first and chooses whether it shows.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else if let write = model.write {
            PrimaryButton(title: write.text) { path = [.write] }
                .accessibilityIdentifier("profileKnownForWrite")
            Text(
                "Each person has \(write.of ?? 12) lines to give in a year, so a line carries weight. "
                    + "You can only write about someone you did something with on Pantopus."
            )
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }
}

// MARK: - One line, as a card

/// A Known-for line (board 14): the sentence, who wrote it and what they did, what it is tied to, then the
/// viewer's own actions on it.
struct ProfileKnownForLineCard<Actions: View>: View {
    let line: ProfileKnownForLineDTO
    var onOpenTied: (() -> Void)?
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(line.line.text)
                    .scaledFont(17)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ProfileKnownForWho(line: line)
                tied
                actions()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileKnownForLine")
    }

    @ViewBuilder private var tied: some View {
        if let text = line.tiedTo?.text, !text.isEmpty {
            let box = HStack(spacing: Spacing.s2) {
                Text(text)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if onOpenTied != nil {
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
            if let onOpenTied {
                Button(action: onOpenTied) { box }
                    .buttonStyle(.plain)
                    .pointerCardHover(cornerRadius: 12)
                    .accessibilityAddTraits(.isButton)
            } else {
                box
            }
        }
    }
}

/// "Signed · Dan R. · hired Maria · August 2026": the ink's word first, then who as the server names them (the web's
/// WhoRow: the writer's face at 28 pt on All lines, 22 on the first tab).
struct ProfileKnownForWho: View {
    let line: ProfileKnownForLineDTO
    var size: CGFloat = 28

    var body: some View {
        let ink = ProfileInk(serverValue: line.line.ink)
        let who = line.line.who
        let words = [ink.word, who?.name, who?.did, line.line.when]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
        HStack(spacing: Spacing.s2) {
            if let name = who?.name, !name.isEmpty {
                ProfileCreditAvatar(name: name, url: who?.portraitURL.flatMap(URL.init(string:)))
                    .scaleEffect(size / 40)
                    .frame(width: size, height: size)
            } else {
                ProfileInkGlyph(ink: ink)
            }
            Text(words)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(words)
    }
}

/// The person's choices on one of their lines: show it or keep it hidden, hide or show it later, up to two on top.
struct ProfileLineChoices: View {
    let status: String
    let onTop: Bool
    let canPutOnTop: Bool
    let working: Bool
    let onShow: () async -> Void
    let onHide: () async -> Void
    let setTop: (Bool) async -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    private var layout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
    }

    private var note: String {
        switch status {
        case "waiting": "Waiting for you. Only you and the writer see it."
        case "hidden": "Hidden. Only you see it."
        default: onTop ? "Shown, on top." : "Shown."
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(note)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            layout {
                switch status {
                case "waiting":
                    PrimaryButton(title: "Show it", isEnabled: !working) { await onShow() }
                        .accessibilityIdentifier("profileLineShow")
                    GhostButton(title: "Keep it hidden", isEnabled: !working) { await onHide() }
                        .accessibilityIdentifier("profileLineKeepHidden")
                case "hidden":
                    GhostButton(title: "Show it", isEnabled: !working) { await onShow() }
                        .accessibilityIdentifier("profileLineShow")
                default:
                    GhostButton(title: "Hide it", isEnabled: !working) { await onHide() }
                        .accessibilityIdentifier("profileLineHide")
                    if onTop || canPutOnTop {
                        GhostButton(title: onTop ? "Take it off the top" : "Put it on top", isEnabled: !working) { await setTop(!onTop) }
                            .accessibilityIdentifier("profileLineTop")
                    }
                }
            }
        }
    }
}

/// The writer's own line: "Take it back", after asking. It leaves everywhere at once and still counts this year.
struct ProfileTakeBackRow: View {
    let firstName: String
    let working: Bool
    let onTakeBack: () async -> Void

    @State private var asking = false

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Text("Your line")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextMuted)
            Button { asking = true } label: {
                Text(working ? "Taking it back…" : "Take it back")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .disabled(working)
            .accessibilityIdentifier("profileLineTakeBack")
            Spacer(minLength: 0)
        }
        // An alert, so "Cancel" always shows (a confirmation dialog drawn as a popover leaves it out).
        .alert("Take back your line about \(firstName)?", isPresented: $asking) {
            Button("Take it back", role: .destructive) { Task { await onTakeBack() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It leaves \(firstName)'s page at once, and it still counts in your lines for this year.")
        }
    }
}
