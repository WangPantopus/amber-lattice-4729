//
//  GroupDetailsViewModel.swift
//  Pantopus
//
//  Who is in a group chat, and what its page (GroupDetailsView) is doing about it.
//

import Observation
import SwiftUI

/// Someone in the group, as its page lists them.
struct GroupMember: Identifiable, Hashable {
    let id: String
    let name: String
    let handle: String?
    let avatarURL: String?
    let isOwner: Bool
}

extension ChatRoomDetailResponse.Room {
    /// Who is in the group now: you first, then the owner, then everyone by name.
    func members(currentUserId: String) -> [GroupMember] {
        (participants ?? []).compactMap { person -> GroupMember? in
            guard person.isActive != false, let id = person.userId else { return nil }
            let name = person.user?.displayName.flatMap { $0.isEmpty ? nil : $0 } ?? "Pantopus member"
            return GroupMember(
                id: id,
                name: name,
                handle: GroupWords.handle(person.user?.handle),
                avatarURL: person.user?.avatarUrl,
                isOwner: person.role == "owner"
            )
        }
        .sorted { one, other in
            if (one.id == currentUserId) != (other.id == currentUserId) { return one.id == currentUserId }
            if one.isOwner != other.isOwner { return one.isOwner }
            return one.name.localizedCaseInsensitiveCompare(other.name) == .orderedAscending
        }
    }

    /// The line under a group's name in its conversation: how many are in it, or why that is over.
    var groupLine: String {
        if isActive == false { return "Closed" }
        guard let group, group.role != nil else { return "You're no longer in it" }
        return GroupWords.people(group.memberCount)
    }
}

@Observable
@MainActor
final class GroupDetailsViewModel {
    let roomId: String
    /// What is being done now, in words ("Removing Priya…"); nil while nothing is.
    private(set) var doing: String?
    private(set) var problem: String?
    /// The name being typed; nil while it isn't.
    var typedName: String?
    @ObservationIgnored private var nameBefore = ""
    var search = ""

    /// Adding people: who can be added, and who is chosen.
    var isAdding = false
    private(set) var people: GroupPeople = .loading
    var chosen: [GroupPersonDTO] = []
    var peopleSearch = ""

    @ObservationIgnored private let api: APIClient
    /// Reads the group again: its page changed it.
    @ObservationIgnored private let onChanged: @MainActor () async -> Void

    init(roomId: String, api: APIClient = .shared, onChanged: @escaping @MainActor () async -> Void) {
        self.roomId = roomId
        self.api = api
        self.onChanged = onChanged
    }

    var isBusy: Bool {
        doing != nil
    }

    /// A name typed or people chosen, which closing the page would lose.
    var holdsWork: Bool {
        (typedName != nil && typedName != nameBefore) || (isAdding && !chosen.isEmpty)
    }

    /// Whoever was chosen before going back is still chosen, unless they are in the group by now.
    func openAdding() async {
        peopleSearch = ""
        problem = nil
        people = .loading
        isAdding = true
        people = await GroupPeople.read(api, roomId: roomId)
        if case let .loaded(_, all) = people {
            chosen = chosen.filter { person in all.contains { $0.id == person.id && $0.inGroup != true } }
        }
    }

    func closeAdding() {
        isAdding = false
        problem = nil
    }

    /// Esc: leaves what was opened inside the page first. False when only the page itself is left to close.
    func stepsBack() -> Bool {
        if isBusy { return true }
        if typedName != nil {
            stopRenaming()
            return true
        }
        if isAdding { closeAdding() } else { return false }
        return true
    }

    /// The page closed: a name typed or people chosen wait in it, nothing else does.
    func closed() {
        problem = nil
        search = ""
        guard !holdsWork else { return }
        typedName = nil
        isAdding = false
        chosen = []
    }

    func saveName(current: String) async {
        let name = (typedName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != current else {
            typedName = nil
            return
        }
        let rename = GroupChatEndpoints.rename(roomId: roomId, name: String(name.prefix(NewGroupViewModel.nameLimit)))
        if await change(rename, doing: "Saving…", failed: "The name wasn't saved.") {
            typedName = nil
            say("The group is now called \(name)")
        }
    }

    func add() async {
        let added = chosen
        guard !added.isEmpty else { return }
        let add = GroupChatEndpoints.add(roomId: roomId, memberIds: added.map(\.id))
        if await change(add, doing: "Adding…", failed: "Nobody was added.") {
            isAdding = false
            chosen = []
            say("\(GroupWords.named(added)) added")
        }
    }

    func remove(_ member: GroupMember) async {
        let remove = GroupChatEndpoints.remove(roomId: roomId, userId: member.id)
        if await change(remove, doing: "Removing \(member.name)…", failed: "\(member.name) wasn't removed.") {
            say("\(member.name) was removed")
        }
    }

    func leave(userId: String) async -> Bool {
        let leave = GroupChatEndpoints.remove(roomId: roomId, userId: userId)
        return await change(leave, doing: "Leaving…", failed: "Leaving didn't work.", readsAgain: false)
    }

    func close() async {
        let close = GroupChatEndpoints.close(roomId: roomId)
        if await change(close, doing: "Closing the group…", failed: "The group wasn't closed.") {
            say("The group is closed")
        }
    }

    func startRenaming(_ name: String) {
        problem = nil
        nameBefore = name
        typedName = name
    }

    func stopRenaming() {
        problem = nil
        typedName = nil
    }

    /// Makes a change; `doing` stands under the group's name meanwhile, and `failed` begins what is said if it fails.
    private func change(_ endpoint: Endpoint, doing words: String, failed: String, readsAgain: Bool = true) async -> Bool {
        guard !isBusy else { return false }
        doing = words
        problem = nil
        defer { doing = nil }
        do {
            _ = try await api.request(endpoint, as: EmptyResponse.self)
        } catch {
            problem = "\(failed) \(GroupWords.problem(error))"
            // The page for adding says it itself.
            if !isAdding { say(problem ?? "") }
            return false
        }
        if readsAgain { await onChanged() }
        return true
    }

    /// The button that did it is often gone, so VoiceOver hears what happened.
    private func say(_ words: String) {
        AccessibilityNotification.Announcement(words).post()
    }
}
