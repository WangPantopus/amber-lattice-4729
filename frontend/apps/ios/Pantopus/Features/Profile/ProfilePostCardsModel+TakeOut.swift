//
//  ProfilePostCardsModel+TakeOut.swift
//  Pantopus
//
//  "Hide this post" and "Mute" in a card's "Post options", for a list that
//  can let a post go (the new Pulse): the older Pulse's calls, words and
//  Undo. `FeedModerationStore` holds both for the whole app, so the card
//  leaves at once, the rows around it stay where they are, and Undo puts it
//  back in its place.
//

import Foundation

/// What a list does once a post is out of it.
struct ProfilePostTakeOut {
    /// "Post hidden.", with Undo.
    var said: @MainActor (String) -> Void = { _ in }
    /// A post was hidden, or shown again: the map reads its pins again.
    let hidden: @MainActor () -> Void
    /// Somebody was muted: their Moments leave too, with everything read again.
    let muted: @MainActor () -> Void
}

extension ProfilePostCardsModel {
    /// Somebody else's post, in a list that offers it.
    func canHide(_ card: PulsePostCardContent) -> Bool {
        takeOut != nil && card.actions.canReport
    }

    /// A made-up name is muted as that name: who it is stays unknown.
    func canMute(_ card: PulsePostCardContent) -> Bool {
        takeOut != nil && card.actions.canMuteAuthor
    }

    /// The name in "Mute …?".
    var mutingName: String {
        cards.first { $0.id == mutingPostId }?.actions.muteEntityName ?? "this author"
    }

    /// `POST /api/posts/hide/:id`.
    func hide(postId: String) async {
        FeedModerationStore.shared.addHiddenPost(postId)
        do {
            _ = try await client.request(FeedActionsEndpoints.hidePost(id: postId), as: PostActionAckResponse.self)
            takeOut?.said(postId)
            takeOut?.hidden()
        } catch {
            FeedModerationStore.shared.removeHiddenPost(postId)
            onToast?("Couldn't hide that post.")
        }
    }

    /// Undo on "Post hidden.": `DELETE /api/posts/hide/:id`.
    func undoHide(postId: String) async {
        do {
            _ = try await client.request(FeedActionsEndpoints.unhidePost(id: postId), as: PostActionAckResponse.self)
            FeedModerationStore.shared.removeHiddenPost(postId)
            takeOut?.hidden()
        } catch {
            onToast?("Couldn't undo. Try again.")
        }
    }

    /// `POST /api/posts/mute` for the post's author, a person or a business; undone in Settings, Blocked users.
    func muteAuthor(postId: String) async {
        guard let actions = cards.first(where: { $0.id == postId })?.actions, actions.canMuteAuthor,
              let type = actions.muteEntityType, let id = actions.muteEntityId else { return }
        FeedModerationStore.shared.addMute(entityType: type, entityId: id)
        do {
            _ = try await client.request(
                FeedActionsEndpoints.mute(entityType: type, entityId: id),
                as: PostActionAckResponse.self
            )
            onToast?("Muted \(actions.muteEntityName).")
            takeOut?.muted()
        } catch {
            FeedModerationStore.shared.removeMute(entityType: type, entityId: id)
            onToast?("Couldn't mute \(actions.muteEntityName).")
        }
    }
}
