//
//  UnsentReplies.swift
//  Pantopus
//
//  Replies half typed on an iPad or the open iPhone Duo. The list or the map stays beside an open post or Moment there,
//  and one tap on another row or pin takes its reply box away. What was typed waits here, in memory only, and is in the
//  box again when that post or Moment is opened again; sent or cleared, it is gone. Phones and the closed Duo keep
//  nothing, as before: there the box goes only when the person leaves its screen.
//

import UIKit

@MainActor
final class UnsentReplies {
    static let shared = UnsentReplies()

    /// By post. The page's model and not only its words: whom they answer, the business or made-up name they go out
    /// under, and a send still on its way stay with them. And the window it was typed in: the page holds its menus and
    /// choosers too, so another window opens a page of its own.
    private var pages: [String: (page: PulsePostDetailViewModel, window: String?)] = [:]
    /// By Moment: the reply everyone who sees it can read, with who writes it, the same way.
    private var replies: [String: MomentRepliesModel] = [:]
    /// By Moment: the private reply to its author.
    private var words: [String: String] = [:]

    // MARK: - A post

    /// What a post's page opens with: the model a reply waits in, else a new one.
    func page(postId: String, viewerId: String?) -> PulsePostDetailViewModel {
        if let kept = pages[postId], kept.page.currentUserId == viewerId, kept.window == window { return kept.page }
        return PulsePostDetailViewModel(postId: postId, currentUserId: viewerId)
    }

    func typed(in page: PulsePostDetailViewModel) {
        if waits(page.composerText) {
            pages[page.postId] = (page, window)
        } else if pages[page.postId]?.page === page {
            pages[page.postId] = nil
        }
    }

    /// A screen of a post's page left. With none in its place once a fold or a turn would be over, the page was closed:
    /// opened again later it has the words, but not the keyboard, nor a message or a menu from the last time.
    func left(_ page: PulsePostDetailViewModel) {
        guard pages[page.postId]?.page === page else { return }
        Task {
            try? await Task.sleep(for: .seconds(PulseScreenRebuilds.moveWindow))
            guard pages[page.postId]?.page === page, !page.screens.isShowing else { return }
            page.isComposing = false
            page.toastMessage = nil
            page.showsOverflowMenu = false
            page.showsCloseAskConfirm = false
            page.repostChooser = nil
        }
    }

    /// The window the person is using.
    private var window: String? {
        AppScenes.current?.session.persistentIdentifier
    }

    // MARK: - A Moment

    /// What a Moment's replies open with, written as the person or as the business that posted it.
    func replies(toMoment id: String, businessId: String? = nil, businessName: String? = nil) -> MomentRepliesModel {
        if let model = replies[id], model.businessAuthorId == businessId { return model }
        return MomentRepliesModel(momentId: id, businessAuthorId: businessId, businessAuthorName: businessName)
    }

    func typed(in model: MomentRepliesModel) {
        if waits(model.draft) {
            replies[model.momentId] = model
        } else if replies[model.momentId] === model {
            replies[model.momentId] = nil
        }
    }

    func words(toAuthorOf id: String?) -> String {
        id.flatMap { words[$0] } ?? ""
    }

    func typed(_ text: String, toAuthorOf id: String?) {
        guard let id else { return }
        words[id] = waits(text) ? text : nil
    }

    // MARK: - All of them

    func signedOut() {
        pages = [:]
        replies = [:]
        words = [:]
    }

    /// Nothing once the session has ended: a box can still write as the signed-in screens go away.
    private func waits(_ text: String) -> Bool {
        guard case .signedIn = AuthManager.shared.state else { return false }
        return WideLayout.isBigScreen && !text.isEmpty
    }
}
