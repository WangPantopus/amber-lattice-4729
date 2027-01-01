//
//  NewGroupView.swift
//  Pantopus
//
//  Starting a group chat (docs/product/group-chats.md): its name, and who is in it. Opened from New message, for those who
//  may (`group_chats`).
//

import Observation
import SwiftUI

@Observable
@MainActor
final class NewGroupViewModel {
    static let nameLimit = 100

    private(set) var people: GroupPeople = .loading
    var name = "" {
        didSet {
            if name.count > Self.nameLimit { name = String(name.prefix(Self.nameLimit)) }
            if name != oldValue { problem = nil }
        }
    }

    var search = ""
    var chosen: [GroupPersonDTO] = [] {
        didSet { if chosen != oldValue { problem = nil } }
    }

    private(set) var isStarting = false
    private(set) var problem: String?

    /// One id per group asked for: trying again after a lost answer finds the group that was made, not a second one.
    @ObservationIgnored private var asked: (what: [String], id: String)?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    private var cleanName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var isReady: Bool {
        !cleanName.isEmpty && !chosen.isEmpty
    }

    /// Something typed or chosen, which closing the page would lose.
    var holdsWork: Bool {
        !cleanName.isEmpty || !chosen.isEmpty
    }

    var startTitle: String {
        if chosen.isEmpty { return "Choose who's in it" }
        if cleanName.isEmpty { return "Give it a name" }
        return "Start group with \(GroupWords.named(chosen))"
    }

    func load() async {
        if case .loaded = people { return }
        people = .loading
        people = await GroupPeople.read(api)
    }

    /// The group that was started, or nil with `problem` set.
    func start() async -> GroupChatRoomResponse.Room? {
        guard isReady, !isStarting else { return nil }
        isStarting = true
        problem = nil
        defer { isStarting = false }
        let members = chosen.map(\.id)
        let what = [cleanName] + members.sorted()
        let id = asked.flatMap { $0.what == what ? $0.id : nil } ?? UUID().uuidString.lowercased()
        asked = (what, id)
        do {
            let response: GroupChatRoomResponse = try await api.request(
                GroupChatEndpoints.create(id: id, name: cleanName, memberIds: members)
            )
            return response.room
        } catch {
            problem = GroupWords.problem(error)
            return nil
        }
    }
}

struct NewGroupView: View {
    @State private var viewModel: NewGroupViewModel
    @State private var isSearching = false
    @State private var isInviting = false
    /// What "Invite someone to Pantopus" shares, for someone who has nobody to add yet.
    private let inviteItems: (@MainActor () -> [Any])?
    private let onCancel: @MainActor () -> Void
    private let onStarted: @MainActor (GroupChatRoomResponse.Room) -> Void

    init(
        viewModel: NewGroupViewModel = NewGroupViewModel(),
        inviteItems: (@MainActor () -> [Any])? = nil,
        onCancel: @escaping @MainActor () -> Void,
        onStarted: @escaping @MainActor (GroupChatRoomResponse.Room) -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.inviteItems = inviteItems
        self.onCancel = onCancel
        self.onStarted = onStarted
    }

    private var invite: (@MainActor () -> Void)? {
        guard inviteItems != nil else { return nil }
        return { isInviting = true }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            GroupTopBar(title: "New group", action: "Cancel", onAction: onCancel)
            // With nobody to add there is nothing to name or start.
            if !viewModel.people.isNobody {
                PantopusTextField("Group name", text: $viewModel.name, placeholder: "Block party, Book club…", identifier: "groupName")
                    .disabled(viewModel.isStarting)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s4)
            }
            GroupPeoplePicker(
                people: viewModel.people,
                chosen: $viewModel.chosen,
                search: $viewModel.search,
                room: (viewModel.people.limit ?? 1) - 1,
                isEnabled: !viewModel.isStarting,
                onInvite: invite,
                onSearching: { isSearching = $0 },
                onRetry: { Task { await viewModel.load() } }
            )
            .frame(maxHeight: .infinity, alignment: .top)
            .systemShareSheet(isPresented: $isInviting) { inviteItems?() ?? [] }
            // While searching, the names have the room.
            if !isSearching, !viewModel.people.isNobody {
                GroupFooter(
                    title: viewModel.startTitle,
                    problem: viewModel.problem,
                    isLoading: viewModel.isStarting,
                    isEnabled: viewModel.isReady,
                    identifier: "groupStart"
                ) {
                    if let room = await viewModel.start() { onStarted(room) }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .accessibilityIdentifier("newGroup")
    }
}

/// New message's way to start a group.
struct NewGroupRow: View {
    let onTap: @MainActor () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: Spacing.s3) {
                GroupMark()
                VStack(alignment: .leading, spacing: 1) {
                    Text("New group")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Chat with several people at once")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 60)
            .contentShape(Rectangle())
            .cardLook(true, cornerRadius: Radii.xl, hairline: true)
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .wideColumnsMargins(Spacing.s4)
        .padding(.top, Spacing.s3)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("newMessageNewGroup")
    }
}

/// A title with one way out on its left, as New message has.
struct GroupTopBar: View {
    let title: String
    let action: String
    /// It took the place of another page, so VoiceOver goes to its title.
    var takesFocus = false
    let onAction: @MainActor () -> Void
    @AccessibilityFocusState private var isTitleFocused: Bool

    var body: some View {
        ZStack {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($isTitleFocused)
                .onAppear { isTitleFocused = takesFocus }
            HStack {
                Button(action: onAction) {
                    Text(action)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .padding(.horizontal, Spacing.s2)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityIdentifier("groupBack")
                Spacer(minLength: Spacing.s0)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .topBarSpansWindow()
    }
}

/// The page's one button, with what went wrong or `note` above it.
struct GroupFooter: View {
    let title: String
    var problem: String?
    var note: String?
    let isLoading: Bool
    let isEnabled: Bool
    let identifier: String
    let action: @MainActor () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let line = problem ?? note {
                Text(line)
                    .font(.system(size: 13))
                    .foregroundStyle(problem == nil ? Theme.Color.appTextSecondary : Theme.Color.error)
                    .accessibilityIdentifier(problem == nil ? "groupNote" : "groupProblem")
            }
            PrimaryButton(title: title, isLoading: isLoading, isEnabled: isEnabled) { await action() }
                .accessibilityIdentifier(identifier)
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .onChange(of: problem) { _, said in
            if let said { AccessibilityNotification.Announcement(said).post() }
        }
    }
}
