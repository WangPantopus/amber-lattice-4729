import Foundation

extension PulsePostDetailViewModel {
    var canSharePost: Bool {
        if conversation != nil { return canShareConversation }
        guard case let .loaded(content) = state, !content.post.isRemovedByModerator,
              content.post.allowExternalShare != false,
              content.post.moderationState == nil || content.post.moderationState == "live" else { return false }
        return PostShareAudience.isOpen(
            readScope: content.post.readScope, visibility: content.post.visibility, audience: content.post.audience
        )
    }

    /// Whether it could go in a chat: a post for its author's connections has no link to share, but they may open it.
    /// The server says who can before anything is sent.
    var canSendInChat: Bool {
        guard case let .loaded(content) = state else { return canSharePost }
        return canSharePost || (!content.post.isRemovedByModerator && ["connections", "followers"].contains(content.post.audience ?? ""))
    }

    func authorizeShare() async -> Bool {
        guard canSharePost, !isPreparingShare, pendingConversationActions.isEmpty,
              case let .signedIn(user) = AuthManager.shared.state else { return false }
        let sessionId = AuthManager.shared.sessionId
        isPreparingShare = true
        defer { isPreparingShare = false }
        do {
            let response: PostShareResponse = try await client.request(PostsEndpoints.share(id: postId, checkOnly: true))
            guard response.canShare == true, !Task.isCancelled, canSharePost,
                  sessionId == AuthManager.shared.sessionId,
                  case let .signedIn(currentUser) = AuthManager.shared.state,
                  user.id == currentUser.id else { return false }
            return true
        } catch {
            showToast(Self.refusal(in: error) ?? "Couldn't share this post. Try again.")
            if conversation != nil { await reconcileAfterRefusal(error) }
            return false
        }
    }

    func recordCompletedShare(sessionId: String?) async {
        guard sessionId == AuthManager.shared.sessionId, canSharePost else { return }
        do {
            let _: PostShareResponse = try await client.request(PostsEndpoints.share(id: postId))
        } catch {
            showToast("The link was shared, but its count couldn't update.")
        }
    }

    var canNarrowAudience: Bool {
        isOwner && ["public", "verified_town"].contains(conversation?.post.readScope ?? "")
    }

    func narrowConversation(readScope: String, areaId: String? = nil) async -> Bool {
        let current = conversation?.post.readScope
        let validTown = current == "public" && readScope == "verified_town" && areaId == nil
        let validArea = current == "verified_town" && readScope == "verified_area" && areaId.flatMap(UUID.init(uuidString:)) != nil
        guard canNarrowAudience, validTown || validArea, !isPreparingShare,
              beginConversationAction("readScope") else { return false }
        toastMessage = nil
        defer { finishConversationAction("readScope") }
        do {
            let response: PulseConversationResponse = try await client.request(
                PulseEndpoints.narrowReadScope(postId: postId, readScope: readScope, areaId: areaId)
            )
            store.remove(conversationEndpoint)
            store.remove(PostsEndpoints.detail(id: postId))
            guard let post = response.post, post.id == postId, post.readScope == readScope,
                  areaId == nil || post.about?.areaId == areaId else {
                state = .error(message: "Couldn't confirm who can read this post. Refresh to check.", retryable: true)
                PulsePostsRefresh.notifyPostsDidChange()
                return false
            }
            if var content = conversation {
                content.post = post
                state = .conversation(content)
            }
            await refreshConversationAfterMutation()
            PulsePostsRefresh.notifyPostsDidChange()
            return true
        } catch {
            showToast(Self.refusal(in: error) ?? "Couldn't change who can read this post. Try again.")
            await reconcileAfterRefusal(error)
            return false
        }
    }
}
