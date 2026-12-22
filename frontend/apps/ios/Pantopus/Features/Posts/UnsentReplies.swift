//
//  UnsentReplies.swift
//  Pantopus
//
//  Replies half typed on an iPad or the open iPhone Duo. The list or the map stays beside an open post or Moment there,
//  and one tap on another row or pin takes its reply box away. What was typed waits here, in memory only, and is in the
//  box again when that post or Moment is opened again; sent or cleared, it is gone. Phones and the closed Duo keep
//  nothing, as before: there the box goes only when the person leaves its screen.
//

import Foundation

@MainActor
final class UnsentReplies {
    static let shared = UnsentReplies()

    /// By post. The page's model and not only its words: whom they answer, the business or made-up name they go out
    /// under, and a send still on its way stay with them.
    private var pages: [String: PulsePostDetailViewModel] = [:]
    /// By Moment: the reply everyone who sees it can read, with who writes it, the same way.
    private var replies: [String: MomentRepliesModel] = [:]
    /// By Moment: the private reply to its author.
    private var words: [String: String] = [:]

    // MARK: - A post

    /// What a post's page opens with: the model a reply waits in, else a new one.
    func page(postId: String, viewerId: String?) -> PulsePostDetailViewModel {
        if let page = pages[postId], page.currentUserId == viewerId { return page }
        return PulsePostDetailViewModel(postId: postId, currentUserId: viewerId)
    }

    func typed(in page: PulsePostDetailViewModel) {
        if waits(page.composerText) {
            pages[page.postId] = page
        } else if pages[page.postId] === page {
            pages[page.postId] = nil
        }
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

    private func waits(_ text: String) -> Bool {
        WideLayout.isBigScreen && !text.isEmpty
    }
}
