//
//  ProfileCards.swift
//  Pantopus
//
//  Cards (CONTRACT P3.3, board 20). "Leave your card": a signed-in visitor leaves a plain hello, with a few words if
//  they like; the card shows them as the person will see them, and nothing else is sent. "Cards left for you": the
//  person's own page only, with write back (once), remove, and block as today. Cards are never shown to anyone else
//  and never counted, and Pantopus never shows who looked at a profile.
//

import SwiftUI

// MARK: - Leave your card (board 20)

@Observable
@MainActor
final class ProfileLeaveCardModel {
    enum State: Equatable {
        case loading
        case ready(ProfileCardSheetDTO)
        case failed(String, refused: Bool)
        case left
    }

    let username: String
    let firstName: String
    private(set) var state: State = .loading
    var text = ""
    private(set) var sending = false
    var problem: String?

    init(username: String, firstName: String) {
        self.username = username
        self.firstName = firstName
    }

    func load() async {
        state = .loading
        do {
            let sheet: ProfileCardSheetDTO = try await APIClient.shared.request(ProfilePageEndpoints.cardSheet(username: username))
            state = .ready(sheet)
            // A card already left means the page drew an old button: it reads again behind the sheet.
            if sheet.leftAt != nil { ProfilePageChange.post() }
        } catch is CancellationError {
            return
        } catch APIError.notFound {
            state = .failed("You can't leave a card here.", refused: true)
            ProfilePageChange.post()
        } catch {
            state = .failed(ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't open your card. Try again."), refused: false)
        }
    }

    func leave() async {
        sending = true
        problem = nil
        defer { sending = false }
        let words = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try await APIClient.shared.request(
                ProfilePageEndpoints.leaveCard(username: username, text: words.isEmpty ? nil : words),
                as: EmptyResponse.self
            )
            state = .left
            ProfilePageChange.post()
        } catch APIError.notFound {
            // Cards were closed (or a block came) after the sheet opened: the same refusal as opening it, which
            // trying again never changes.
            state = .failed("You can't leave a card here.", refused: true)
            ProfilePageChange.post()
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't leave your card. Try again.")
        }
    }
}

/// "Leave your card for Maria": a plain hello. The card shows the visitor as the person will see them; nothing else
/// is sent. The server's refusal is shown as it is.
struct ProfileLeaveCardSheet: View {
    @State var model: ProfileLeaveCardModel
    let viewerId: String?
    let onClose: () -> Void

    @FocusState private var focused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var buttons: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Leave your card for \(model.firstName)")
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                content
            }
            .padding(Spacing.s5)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.appBg)
        // "Not now", or Close and Done once there is nothing left to say.
        .mailClosesOnEscape(dropsWords: isReady && (model.sending || !model.text.isEmpty), perform: onClose)
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(isReady && !model.text.isEmpty, isBusy: model.sending)
        .task { await model.load() }
        .accessibilityIdentifier("profileLeaveCardSheet")
    }

    @ViewBuilder private var content: some View {
        switch model.state {
        case .left:
            sentence("Your card is with \(model.firstName). \(model.firstName) can write back.")
            PrimaryButton(title: "Done") { onClose() }
        case let .failed(words, refused):
            sentence(words)
            buttons {
                GhostButton(title: refused ? "Close" : "Not now") { onClose() }
                if !refused {
                    PrimaryButton(title: "Try again") { await model.load() }
                }
            }
        case let .ready(sheet) where sheet.leftAt != nil:
            sentence("You left a card on \(ProfileDayText.text(sheet.leftAt) ?? "a day this month").")
            GhostButton(title: "Close") { onClose() }
        case .loading, .ready:
            Text("A plain hello. \(model.firstName) finds your card and can write back. Nothing else is sent.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            card
            if let problem = model.problem {
                Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
            }
            buttons {
                GhostButton(title: "Not now", isEnabled: !model.sending) { onClose() }
                PrimaryButton(title: model.sending ? "Leaving…" : "Leave card", isLoading: model.sending, isEnabled: isReady) {
                    await leave()
                }
                .sendsOnCommandReturn("Leave card", enabled: isReady, isSending: model.sending) { Task { await leave() } }
                .accessibilityIdentifier("profileLeaveCardSend")
            }
            Text("Pantopus never shows who looked at a profile. A card is the only way to say you stopped by.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
        }
    }

    private var isReady: Bool {
        if case .ready = model.state { return true }
        return false
    }

    private func leave() async {
        focused = false
        await model.leave()
    }

    private func sentence(_ text: String) -> some View {
        Text(text)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// The visitor as the person will see them, and their few words.
    private var readySheet: ProfileCardSheetDTO? {
        if case let .ready(sheet) = model.state { return sheet }
        return nil
    }

    private var card: some View {
        let sheet = readySheet
        let max = sheet?.maxChars ?? 120
        return ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let sheet {
                    let name = sheet.you?.name?.trimmingCharacters(in: .whitespaces).nilIfEmpty ?? "You"
                    HStack(spacing: Spacing.s3) {
                        ProfileCreditAvatar(name: name, url: sheet.you?.portraitURL.flatMap(URL.init(string:)))
                            .profileMarkRing(of: viewerId)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                            if let seenAs = sheet.you?.seenAs {
                                Text(seenAs)
                                    .scaledFont(13)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .accessibilityElement(children: .combine)
                } else {
                    // Until the visitor's card arrives, a quiet placeholder rather than "You" changing into a name.
                    HStack(spacing: Spacing.s3) {
                        Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 40, height: 40)
                        Shimmer(height: 16, cornerRadius: 4).frame(width: 110)
                    }
                    .accessibilityHidden(true)
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).accessibilityHidden(true)
                HStack(alignment: .firstTextBaseline) {
                    Text("A few words, if you like")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s2)
                    Text("\(model.text.count) of \(max)")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .accessibilityLabel("\(model.text.count) of \(max) characters")
                }
                TextField(
                    "",
                    text: Binding(
                        get: { model.text },
                        set: { model.text = String($0.replacingOccurrences(of: "\n", with: " ").prefix(max)) }
                    ),
                    axis: .vertical
                )
                .lineLimit(2...5)
                .profileSaidFont(17)
                .focused($focused)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 10)
                .typesInFieldOnTap($focused)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .accessibilityLabel("A few words, if you like")
                .accessibilityIdentifier("profileLeaveCardText")
            }
        }
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}

// MARK: - Cards left for you

/// "Cards left for you", the person's own page only, while there are cards: who left each, as their page shows them
/// to the person, their words in quotes, and write back (once), remove, or block as today.
struct ProfileCardsForYouBlock: View {
    let title: String
    let cards: [ProfileCardDTO]
    let context: ProfileBlockContext

    /// The block's cards carry no `seen_as`; `GET /me/cards` fills it.
    @State private var full: [String: ProfileCardDTO] = [:]
    @State private var working: String?
    @State private var problem: (id: String, text: String)?
    @State private var removing: ProfileCardDTO?
    @State private var blocking: ProfileCardDTO?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ProfileBlockTitle(title: title)
                .padding(.horizontal, Spacing.s1)
            ForEach(cards) { base in
                card(full[base.id] ?? base)
            }
        }
        .task(id: cards.map(\.id).joined(separator: ",")) {
            if let answer: ProfileCardsDTO = try? await APIClient.shared.request(ProfilePageEndpoints.myCards()) {
                full = Dictionary(answer.cards.map { ($0.id, $0) }) { first, _ in first }
            }
        }
        .alert(
            "Remove \(name(removing))'s card?",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })
        ) {
            Button("Remove", role: .destructive) {
                guard let card = removing else { return }
                Task { await remove(card) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It can't be brought back.")
        }
        // Today's block, with today's words (the profile's ⋯ → Block).
        .alert(
            "Block \(name(blocking))?",
            isPresented: Binding(get: { blocking != nil }, set: { if !$0 { blocking = nil } })
        ) {
            Button("Cancel", role: .cancel) {}
            Button("Block", role: .destructive) {
                guard let card = blocking else { return }
                Task { await block(card) }
            }
        } message: {
            Text("You won't be able to message each other or see each other's posts.")
        }
    }

    private func name(_ card: ProfileCardDTO?) -> String {
        card?.from?.name?.trimmingCharacters(in: .whitespaces).nilIfEmpty ?? "Someone on Pantopus"
    }

    private func card(_ card: ProfileCardDTO) -> some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(spacing: Spacing.s3) {
                    ProfileCreditAvatar(name: card.from?.name, url: card.from?.portraitURL.flatMap(URL.init(string:)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name(card))
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let seenAs = card.from?.seenAs {
                            Text(seenAs)
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        // At the largest sizes the day goes under the name, so it never breaks mid-word.
                        if typeSize.isAccessibilitySize, let day = ProfileDayText.text(card.leftAt) {
                            Text(day).scaledFont(12).foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !typeSize.isAccessibilitySize, let day = ProfileDayText.text(card.leftAt) {
                        Text(day).scaledFont(12).foregroundStyle(Theme.Color.appTextMuted).fixedSize()
                    }
                }
                .accessibilityElement(children: .combine)
                // The visitor's own words, in quotes under their name: never Pantopus speaking.
                if let text = card.text {
                    Text("\u{201C}\(text)\u{201D}")
                        .profileSaidFont(17)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ProfileCardActions(
                    writtenBack: card.writtenBack,
                    working: working == card.id,
                    canBlock: card.from?.userId != nil,
                    onWriteBack: { await writeBack(card) },
                    onRemove: { removing = card },
                    onBlock: { blocking = card }
                )
                if let problem, problem.id == card.id {
                    Text(problem.text).scaledFont(13).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileCard")
    }

    private func writeBack(_ card: ProfileCardDTO) async {
        working = card.id
        problem = nil
        defer { working = nil }
        do {
            let answer: ProfileWriteBackDTO = try await APIClient.shared.request(ProfilePageEndpoints.writeBack(cardId: card.id))
            ProfilePageChange.post()
            var to = card.from?.userId
            if case let .message(userId, _) = answer.link { to = userId }
            if let to { context.openConversation?(to, card.from?.name) }
        } catch {
            problem = (card.id, ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't open a reply. Try again."))
        }
    }

    private func remove(_ card: ProfileCardDTO) async {
        working = card.id
        problem = nil
        defer { working = nil }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.removeCard(id: card.id), as: EmptyResponse.self)
            ProfilePageChange.post()
        } catch {
            problem = (card.id, ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't remove it. Try again."))
        }
    }

    private func block(_ card: ProfileCardDTO) async {
        guard let userId = card.from?.userId else { return }
        working = card.id
        problem = nil
        defer { working = nil }
        do {
            _ = try await APIClient.shared.request(BlocksEndpoints.block(userId: userId), as: EmptyResponse.self)
            ReinventedViewerPresenter.shared.authorChanged()
            ProfilePageChange.post()
        } catch {
            problem = (card.id, ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't block. Try again."))
        }
    }
}

/// Write back (or "You wrote back."), Remove and Block, side by side; one a line at the largest text sizes.
private struct ProfileCardActions: View {
    let writtenBack: Bool
    let working: Bool
    let canBlock: Bool
    let onWriteBack: () async -> Void
    let onRemove: () -> Void
    let onBlock: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    private var layout: AnyLayout {
        typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
    }

    var body: some View {
        layout {
            if writtenBack {
                Text("You wrote back.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            } else {
                PrimaryButton(title: "Write back", isLoading: working) { await onWriteBack() }
                    .accessibilityIdentifier("profileCardWriteBack")
            }
            GhostButton(title: "Remove", isEnabled: !working) { onRemove() }
                .accessibilityIdentifier("profileCardRemove")
            if canBlock {
                Button(action: onBlock) {
                    Text("Block")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .padding(.horizontal, Spacing.s2)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .disabled(working)
                .accessibilityIdentifier("profileCardBlock")
            }
        }
    }
}
