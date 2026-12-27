//
//  UnsentReplies.swift
//  Pantopus
//
//  Replies half typed on an iPad or the open iPhone Duo. The list or the map stays beside an open post or Moment there,
//  and one tap on another row or pin takes its reply box away. What was typed waits here, in memory only, and is in the
//  box again when the same person opens that post or Moment again in the same window; sent or cleared, it is gone. Words
//  typed on the closed Duo wait once it has opened. Phones and the closed Duo keep nothing, as before: there the box
//  goes only when the person leaves its screen.
//

import UIKit

@MainActor
final class UnsentReplies {
    static let shared = UnsentReplies()

    /// Who types, and in which of the app's windows.
    struct Writer: Hashable {
        let person: String?
        let window: String?
    }

    private struct Place: Hashable {
        /// The post or the Moment.
        let id: String
        let writer: Writer
    }

    /// A post's page: its model and not only its words. Whom they answer, the business or made-up name they go out under,
    /// and a send still on its way stay with them. It holds its menus and choosers too, so each window has a page of its
    /// own.
    private var pages: [Place: PulsePostDetailViewModel] = [:]
    /// The reply everyone who sees a Moment can read, with who writes it, the same way.
    private var replies: [Place: MomentRepliesModel] = [:]
    /// The private reply to a Moment's author.
    private var words: [Place: String] = [:]

    /// The person signed in, in the window they are using. A Moment's viewer asks once, as it opens: it plays on to the
    /// next Moment while the person types in another window.
    static var writer: Writer {
        inWindowInUse(signedIn)
    }

    private static func inWindowInUse(_ person: String?) -> Writer {
        Writer(person: person, window: AppScenes.current?.session.persistentIdentifier)
    }

    private static var signedIn: String? {
        if case let .signedIn(user) = AuthManager.shared.state { user.id } else { nil }
    }

    /// On a big screen, and only for the person signed in: a box can still write as its screens go away, and a reply can
    /// fail to go because the session ended. The next account must never find the last one's words.
    private func waits(_ text: String, of person: String?) -> Bool {
        WideLayout.isBigScreen && !text.isEmpty && person != nil && person == Self.signedIn
    }

    // MARK: - A post

    /// What a post's page opens with: the model a reply waits in, else a new one.
    func page(postId: String, viewerId: String?, client: APIClient = .shared) -> PulsePostDetailViewModel {
        pages[Place(id: postId, writer: Self.inWindowInUse(viewerId))]
            ?? PulsePostDetailViewModel(postId: postId, currentUserId: viewerId, client: client)
    }

    func typed(in page: PulsePostDetailViewModel) {
        if waits(page.composerText, of: page.currentUserId) {
            keep(page)
        } else if isKept(page) {
            pages = pages.filter { $0.value !== page }
        }
    }

    /// A screen of a post's page left. With none in its place once a fold or a turn would be over, the page closed.
    func left(_ page: PulsePostDetailViewModel) {
        // Words typed on the closed Duo before it opened are not kept yet.
        keep(page)
        guard isKept(page) else { return }
        Task {
            try? await Task.sleep(for: .seconds(PulseScreenRebuilds.moveWindow))
            if !page.screens.isShowing { closed(page) }
        }
    }

    /// A post's page closed: opened again later it has the words, but not the keyboard, nor a message or a menu from the
    /// last time.
    func closed(_ page: PulsePostDetailViewModel) {
        keep(page)
        guard isKept(page) else { return }
        page.isComposing = false
        page.toastMessage = nil
        page.showsOverflowMenu = false
        page.showsCloseAskConfirm = false
        page.repostChooser = nil
    }

    /// A reply went, but its box was written in after the tap that sent it. With its page closed, only what came after
    /// the words that went still waits: they can't be in the box again, to go twice.
    func went(_ sent: String, from page: PulsePostDetailViewModel) {
        guard isKept(page), !page.screens.isShowing else { return }
        page.selectedReplyAttachment = nil
        page.composerText = Self.rest(of: page.composerText, after: sent)
    }

    /// Kept for the window in use, which is the one it is typed in.
    private func keep(_ page: PulsePostDetailViewModel) {
        guard waits(page.composerText, of: page.currentUserId), !isKept(page) else { return }
        pages[Place(id: page.postId, writer: Self.inWindowInUse(page.currentUserId))] = page
    }

    private func isKept(_ page: PulsePostDetailViewModel) -> Bool {
        pages.values.contains { $0 === page }
    }

    // MARK: - A Moment

    /// What a Moment's replies open with, written as the person or as the business that posted it.
    func replies(
        toMoment id: String,
        businessId: String? = nil,
        businessName: String? = nil,
        by writer: Writer? = nil
    ) -> MomentRepliesModel {
        let writer = writer ?? Self.writer
        if let model = replies[Place(id: id, writer: writer)], model.businessAuthorId == businessId { return model }
        return MomentRepliesModel(momentId: id, businessAuthorId: businessId, businessAuthorName: businessName, writer: writer)
    }

    func typed(in model: MomentRepliesModel) {
        let place = Place(id: model.momentId, writer: model.writer)
        if waits(model.draft, of: model.writer.person) {
            replies[place] = model
        } else if replies[place] === model {
            replies[place] = nil
        }
    }

    func words(toAuthorOf id: String?, by writer: Writer) -> String {
        id.flatMap { words[Place(id: $0, writer: writer)] } ?? ""
    }

    func typed(_ text: String, toAuthorOf id: String?, by writer: Writer) {
        guard let id else { return }
        words[Place(id: id, writer: writer)] = waits(text, of: writer.person) ? text : nil
    }

    /// The private reply went while another Moment was up: as with a post, only what came after it still waits.
    func went(_ sent: String, toAuthorOf id: String, by writer: Writer) {
        typed(Self.rest(of: words(toAuthorOf: id, by: writer), after: sent), toAuthorOf: id, by: writer)
    }

    // MARK: - All of them

    func signedOut() {
        pages = [:]
        replies = [:]
        words = [:]
    }

    /// What was written after `sent`, from the next word on: the keyboard finishing or correcting the last word adds
    /// nothing to say (`corrects`). Other words are a reply of their own, and wait whole.
    private static func rest(of text: String, after sent: String) -> String {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let sent = sent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.hasPrefix(sent) else {
            let words = text.split(whereSeparator: \.isWhitespace)
            let sentWords = sent.split(whereSeparator: \.isWhitespace)
            let isCorrected = words.count == sentWords.count && words.dropLast() == sentWords.dropLast()
                && corrects(words.last, sentWords.last)
            return isCorrected ? "" : text
        }
        let rest = text.dropFirst(sent.count)
        return rest.first?.isWhitespace == true ? rest.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    }

    /// The keyboard made `word` of what was typed: no more than two letters went in or out ("hte", "yhe", "dont"), and some of
    /// it is still there ("no" after "ok" is another word).
    private static func corrects(_ word: Substring?, _ typed: Substring?) -> Bool {
        guard let word = word?.lowercased(), let typed = typed?.lowercased() else { return false }
        let changes = word.difference(from: typed).count
        return changes <= 2 && changes < max(word.count, typed.count)
    }
}
