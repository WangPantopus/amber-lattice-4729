//
//  ActiveChatThreadTracker.swift
//  Pantopus
//
//  Tracks which chat rooms the user is currently viewing so the push
//  layer can suppress in-app banners for messages the user is already
//  reading. The conversation view-model registers its active room ids
//  (a person thread aggregates every shared room) and withdraws them on
//  teardown; `AppDelegate.willPresent` consults `isViewingRoom` for the
//  `room_id` the backend attaches to chat pushes
//  (`backend/routes/chats.js:1837`).
//

import UIKit

/// Registry of room ids visible in currently-mounted conversation
/// screens. Entries are keyed per owner (the VM instance) because
/// NavigationStack delivers the next screen's `onAppear` before the
/// previous screen's `onDisappear` — a flat set cleared on teardown
/// would wipe the new thread's registration.
@MainActor
public final class ActiveChatThreadTracker {
    public static let shared = ActiveChatThreadTracker()

    private var roomIdsByOwner: [ObjectIdentifier: Set<String>] = [:]
    private var topicIdsByOwner: [ObjectIdentifier: String] = [:]
    /// The window (`\.appSceneID`) an owner's screen is in, once known.
    private var sceneIdsByOwner: [ObjectIdentifier: String] = [:]

    public init() {}

    /// Replace the set of rooms an owner (one conversation VM) is viewing.
    public func setActiveRooms(_ roomIds: Set<String>, owner: ObjectIdentifier, topicId: String? = nil) {
        roomIdsByOwner[owner] = roomIds
        topicIdsByOwner[owner] = topicId
    }

    /// The window an owner's screen is in: a chat in a window that was put away or closed isn't being read.
    public func setWindow(_ sceneId: String, owner: ObjectIdentifier) {
        sceneIdsByOwner[owner] = sceneId
    }

    /// Withdraw an owner's registration (conversation screen torn down).
    public func clear(owner: ObjectIdentifier) {
        roomIdsByOwner[owner] = nil
        topicIdsByOwner[owner] = nil
        sceneIdsByOwner[owner] = nil
    }

    /// Whether any mounted conversation screen is showing this room.
    public func isViewingRoom(_ roomId: String, topicId: String? = nil) -> Bool {
        roomIdsByOwner.contains { owner, rooms in
            rooms.contains(roomId) && (topicIdsByOwner[owner] == nil || topicIdsByOwner[owner] == topicId) && !isPutAway(owner)
        }
    }

    /// The app is in use in another window, and this owner's is in the background or closed. With one window a push is
    /// shown in the app only while that window is up, so the answer stays as it was.
    private func isPutAway(_ owner: ObjectIdentifier) -> Bool {
        guard let sceneId = sceneIdsByOwner[owner] else { return false }
        guard let scene = AppScenes.scene(withID: sceneId) else { return true }
        return scene.activationState == .background || scene.activationState == .unattached
    }
}
