//
//  GroupDetailsView.swift
//  Pantopus
//
//  A group chat's own page, over or beside its conversation (docs/product/group-chats.md): its name, who is in it, and what
//  this person may do about either, as the server's `room.group` says.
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
        typedName != nil || (isAdding && !chosen.isEmpty)
    }

    func openAdding() async {
        chosen = []
        peopleSearch = ""
        problem = nil
        people = .loading
        isAdding = true
        people = await GroupPeople.read(api, roomId: roomId)
    }

    func closeAdding() {
        isAdding = false
        problem = nil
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
        typedName = name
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
            say(problem ?? "")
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

struct GroupDetailsView: View {
    @Bindable var viewModel: GroupDetailsViewModel
    let room: ChatRoomDetailResponse.Room
    let rights: GroupChatRights
    let currentUserId: String
    let onOpenProfile: @MainActor (String) -> Void
    /// They left: the conversation is off their list.
    let onLeft: @MainActor () -> Void
    let onClose: @MainActor () -> Void

    /// From this many people on, the list has a search.
    private static let searchFrom = 20

    private enum Question: Identifiable {
        case remove(GroupMember)
        case leave
        case close

        var id: String {
            switch self {
            case let .remove(member): "remove-\(member.id)"
            case .leave: "leave"
            case .close: "close"
            }
        }
    }

    @State private var question: Question?
    @FocusState private var isNaming: Bool
    @State private var isSearching = false
    @Environment(\.isInPanel) private var isInPanel

    private var title: String {
        room.name.flatMap { $0.isEmpty ? nil : $0 } ?? "Group chat"
    }

    private var isClosed: Bool {
        room.isActive == false
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if viewModel.isAdding, rights.canAdd {
                adding
            } else {
                page
            }
        }
        .background(Theme.Color.appSurface)
        .alert(
            questionTitle,
            isPresented: Binding(get: { question != nil }, set: { if !$0 { question = nil } }),
            presenting: question
        ) { asked in
            Button("Cancel", role: .cancel) {}
            Button(yes(asked), role: .destructive) { answer(asked) }
        } message: { asked in
            Text(explanation(asked))
        }
        .keepsTypedWords(viewModel.holdsWork, isBusy: viewModel.isBusy)
        .closesOnEscape(enabled: !isInPanel && !viewModel.holdsWork && !viewModel.isBusy, perform: onClose)
        .accessibilityIdentifier("groupDetails")
    }

    // MARK: - Adding people

    private var adding: some View {
        VStack(spacing: Spacing.s0) {
            GroupTopBar(title: "Add people", action: "Back") { viewModel.closeAdding() }
            GroupPeoplePicker(
                people: viewModel.people,
                chosen: $viewModel.chosen,
                search: $viewModel.peopleSearch,
                room: (viewModel.people.limit ?? rights.memberCount) - rights.memberCount,
                isEnabled: !viewModel.isBusy,
                onSearching: { isSearching = $0 },
                onRetry: { Task { await viewModel.openAdding() } }
            )
            .frame(maxHeight: .infinity, alignment: .top)
            // While searching, the names have the room.
            if !isSearching {
                GroupFooter(
                    title: viewModel.chosen.isEmpty ? "Choose who to add" : "Add \(GroupWords.named(viewModel.chosen))",
                    problem: viewModel.problem,
                    note: "New people see only what's said after they join.",
                    isLoading: viewModel.isBusy,
                    isEnabled: !viewModel.chosen.isEmpty,
                    identifier: "groupAdd"
                ) { await viewModel.add() }
            }
        }
    }

    // MARK: - The page

    private var page: some View {
        VStack(spacing: Spacing.s0) {
            // A sheet has its handle above the name.
            heading.padding(.top, isInPanel ? Spacing.s0 : Spacing.s2)
            line
            list
            // Nothing red stands over the keyboard, a finger away from its keys.
            if !isNaming, !isSearching {
                line
                waysOut
            }
        }
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
    }

    /// How many are in it, what is being done, or what went wrong.
    private var headingLine: some View {
        let count = !isClosed && rights.memberCount >= rights.limit ? "\(room.groupLine) · Full" : room.groupLine
        return Text(viewModel.doing ?? viewModel.problem ?? count)
            .font(.system(size: 13))
            .foregroundStyle(viewModel.problem == nil ? Theme.Color.appTextSecondary : Theme.Color.error)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("groupLine")
    }

    @ViewBuilder private var heading: some View {
        if viewModel.typedName != nil {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                PantopusTextField(
                    "Group name",
                    text: Binding(get: { viewModel.typedName ?? "" }, set: { viewModel.typedName = $0 }),
                    identifier: "groupRenameField"
                )
                .focused($isNaming)
                .submitLabel(.done)
                .onSubmit { Task { await viewModel.saveName(current: title) } }
                .disabled(viewModel.isBusy)
                HStack(spacing: Spacing.s4) {
                    Button("Save") { Task { await viewModel.saveName(current: title) } }
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("groupRenameSave")
                    Button("Cancel") { viewModel.typedName = nil }
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .buttonStyle(.plain)
                .frame(minHeight: 44)
                .disabled(viewModel.isBusy)
                if viewModel.isBusy || viewModel.problem != nil { headingLine.padding(.bottom, Spacing.s3) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
            .onAppear { isNaming = true }
        } else {
            HStack(spacing: Spacing.s3) {
                GroupMark(size: 48)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    headingLine
                }
                Spacer(minLength: Spacing.s2)
                if rights.canRename {
                    Button("Rename") { viewModel.startRenaming(title) }
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .buttonStyle(.plain)
                        .frame(minHeight: 44)
                        .disabled(viewModel.isBusy)
                        .accessibilityIdentifier("groupRename")
                }
                Button(action: onClose) {
                    Icon(.x, size: 16, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Close")
                .accessibilityIdentifier("groupDetailsClose")
            }
            .padding(.leading, Spacing.s4)
            .padding(.trailing, Spacing.s2)
            .padding(.vertical, Spacing.s3)
        }
    }

    private var list: some View {
        let members = room.members(currentUserId: currentUserId)
        let typed = SearchWords(viewModel.search)
        let shown = members.filter { typed.match($0.name, $0.handle) }
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s0) {
                Text(isClosed ? "Who was in it" : "People")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityAddTraits(.isHeader)
                if members.count > Self.searchFrom {
                    GroupSearchField(text: $viewModel.search) { isSearching = $0 }.padding(.bottom, Spacing.s2)
                }
                if rights.canAdd {
                    action(.userPlus, "Add people", color: Theme.Color.primaryInk, identifier: "groupAddPeople") {
                        Task { await viewModel.openAdding() }
                    }
                }
                if shown.isEmpty { GroupNote(text: "Nobody in the group by that name.").frame(maxWidth: .infinity) }
                ForEach(shown) { member in memberRow(member) }
            }
            .padding(.bottom, Spacing.s2)
        }
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("groupMembers")
    }

    private func memberRow(_ member: GroupMember) -> some View {
        let isYou = member.id == currentUserId
        let row = GroupPersonRow(
            name: isYou ? "You" : member.name,
            detail: member.isOwner ? "Owner" : isYou ? member.name : member.handle,
            avatarURL: member.avatarURL,
            faceName: member.name
        ) { EmptyView() }
        return HStack(spacing: Spacing.s0) {
            if isYou {
                row.accessibilityElement(children: .combine)
            } else {
                Button { onOpenProfile(member.id) } label: { row }
                    .buttonStyle(.plain)
                    .pointerRowHover()
                    .accessibilityHint("Opens their profile")
            }
            if rights.canRemove, !isYou {
                Button("Remove") { question = .remove(member) }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .buttonStyle(.plain)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .disabled(viewModel.isBusy)
                    .accessibilityLabel("Remove \(member.name)")
                    .accessibilityIdentifier("groupRemove_\(member.id)")
            }
        }
    }

    private var waysOut: some View {
        VStack(spacing: Spacing.s0) {
            if rights.canLeave {
                action(
                    .doorOpen,
                    isClosed ? "Take it off my list" : "Leave group",
                    color: isClosed ? Theme.Color.appText : Theme.Color.error,
                    identifier: "groupLeave"
                ) { question = .leave }
            }
            if rights.canClose {
                action(.xCircle, "Close group for everyone", color: Theme.Color.error, identifier: "groupClose") { question = .close }
            }
        }
        .padding(.vertical, Spacing.s1)
    }

    private func action(
        _ icon: PantopusIcon,
        _ words: String,
        color: Color,
        identifier: String,
        perform: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: perform) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 20, color: color).frame(width: 40)
                Text(words).font(.system(size: 15, weight: .semibold)).foregroundStyle(color)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover()
        .disabled(viewModel.isBusy)
        .accessibilityIdentifier(identifier)
    }

    // MARK: - What it asks first

    private var questionTitle: String {
        switch question {
        case let .remove(member): "Remove \(member.name)?"
        case .leave: isClosed ? "Take “\(title)” off your list?" : "Leave “\(title)”?"
        case .close: "Close “\(title)” for everyone?"
        case nil: ""
        }
    }

    private func explanation(_ asked: Question) -> String {
        switch asked {
        case .remove: return "They won't get new messages, but keep the earlier ones. Only you can add them back."
        case .leave where isClosed: return "You won't find it in Messages any more."
        case .leave:
            let heir = rights.role == "owner" && rights.memberCount > 1 ? " Whoever has been in it longest becomes its owner." : ""
            return "You won't get its messages any more, and it goes off your list.\(heir)"
        case .close: return "Nobody can write in it any more. Its people can still read it. This can't be undone."
        }
    }

    private func yes(_ asked: Question) -> String {
        switch asked {
        case .remove: "Remove"
        case .leave: isClosed ? "Take it off" : "Leave"
        case .close: "Close group"
        }
    }

    private func answer(_ asked: Question) {
        Task {
            switch asked {
            case let .remove(member): await viewModel.remove(member)
            case .leave: if await viewModel.leave(userId: currentUserId) { onLeft() }
            case .close: await viewModel.close()
            }
        }
    }
}
