//
//  GroupPeoplePicker.swift
//  Pantopus
//
//  The people someone may put in a group chat (their connections and the people in their home), with a search and any
//  number of them chosen. For New group and for adding people to one.
//

import SwiftUI

/// The people someone may put in a group, as they are read.
enum GroupPeople: Equatable {
    case loading
    case loaded(limit: Int, people: [GroupPersonDTO])
    case failed(message: String)

    /// The most people a group can have; nil until it is read.
    var limit: Int? {
        if case let .loaded(limit, _) = self { limit } else { nil }
    }

    /// Read, and there is nobody this person may add.
    var isNobody: Bool {
        if case let .loaded(_, people) = self { people.isEmpty } else { false }
    }

    /// Whether this person may start a group (`group_chats`). False when it can't be read.
    static func mayStart(_ api: APIClient = .shared) async -> Bool {
        let flag: FeatureFlagDTO? = try? await api.request(PlansEndpoints.flag("group_chats"))
        return flag?.enabled == true
    }

    static func read(_ api: APIClient, roomId: String? = nil) async -> GroupPeople {
        do {
            let response: GroupPeopleResponse = try await api.request(GroupChatEndpoints.people(roomId: roomId))
            return .loaded(limit: response.limit, people: response.people)
        } catch {
            return .failed(message: GroupWords.problem(error))
        }
    }
}

/// The words the group screens share.
enum GroupWords {
    static func people(_ count: Int) -> String {
        count == 1 ? "1 person" : "\(count) people"
    }

    /// "Priya", or "3 people".
    static func named(_ people: [GroupPersonDTO]) -> String {
        people.count == 1 ? people[0].name : self.people(people.count)
    }

    /// The server's own sentence, or that it couldn't be reached.
    static func problem(_ error: any Error) -> String {
        (error as? APIError)?.errorDescription ?? "That didn't work. Try again."
    }

    static func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined()
    }

    static func handle(_ username: String?) -> String? {
        MadeUpUsername.chosen(username).map { "@\($0)" }
    }
}

struct GroupPeoplePicker: View {
    let people: GroupPeople
    @Binding var chosen: [GroupPersonDTO]
    @Binding var search: String
    /// How many more the group can take.
    let room: Int
    let isEnabled: Bool
    /// Offered to someone who has nobody to add yet.
    var onInvite: (@MainActor () -> Void)?
    var onSearching: @MainActor (Bool) -> Void = { _ in }
    let onRetry: @MainActor () -> Void

    var body: some View {
        switch people {
        case .loading:
            VStack(spacing: Spacing.s4) {
                ForEach(0..<6, id: \.self) { _ in
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 40, height: 40, cornerRadius: Radii.pill)
                        Shimmer(width: 160, height: 14)
                        Spacer(minLength: Spacing.s0)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading people")
        case let .failed(message):
            VStack(spacing: Spacing.s3) {
                GroupNote(text: "The people you can add didn't load. \(message)")
                GroupWordsButton("Try again", size: 15, identifier: "groupPeopleRetry", action: onRetry)
            }
            .centeredClearOfFold()
        case let .loaded(limit, all):
            if all.isEmpty {
                EmptyState(
                    icon: .users,
                    headline: "Nobody to add yet",
                    subcopy: "A group is made of your connections and the people in your home. Connect with someone first.",
                    cta: onInvite.map { invite in EmptyState.CTA(title: "Invite someone to Pantopus") { invite() } }
                )
                .centeredClearOfFold()
            } else {
                VStack(spacing: Spacing.s0) {
                    chosenStrip
                    GroupSearchField(text: $search, onFocus: onSearching)
                    if chosen.count >= room {
                        Text("A group can have up to \(limit) people.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.top, Spacing.s2)
                    }
                    list(all)
                }
            }
        }
    }

    /// One row, there from the start: names added to it never move the list under a finger.
    private var chosenStrip: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    if chosen.isEmpty {
                        Text("Nobody chosen yet")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    ForEach(chosen) { person in
                        Button { toggle(person) } label: {
                            HStack(spacing: Spacing.s1) {
                                Text(person.name).lineLimit(1)
                                Icon(.x, size: 12, strokeWidth: 2.5, color: Theme.Color.primaryInk)
                            }
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .padding(.leading, Spacing.s3)
                            .padding(.trailing, Spacing.s2)
                            .frame(minHeight: 36)
                            .background(Theme.Color.primary50)
                            .clipShape(Capsule())
                            .hitArea(horizontal: 0, vertical: 4)
                        }
                        .buttonStyle(.plain)
                        .disabled(!isEnabled)
                        .accessibilityLabel("Take \(person.name) off")
                        .id(person.id)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .frame(minHeight: 52)
            }
            // Whoever was chosen last is in sight.
            .onChange(of: chosen.last?.id) { _, last in
                if let last { withAnimation { proxy.scrollTo(last, anchor: .trailing) } }
            }
        }
    }

    private func list(_ all: [GroupPersonDTO]) -> some View {
        let typed = SearchWords(search)
        let shown = all.filter { typed.match($0.name, $0.username) }
        let picked = Set(chosen.map(\.id))
        return ScrollView {
            LazyVStack(spacing: Spacing.s0) {
                if shown.isEmpty {
                    GroupNote(text: "Nobody by that name. You can add your connections and the people in your home.")
                }
                ForEach(shown) { person in
                    let isIn = person.inGroup == true
                    let isOn = picked.contains(person.id)
                    Button { toggle(person) } label: {
                        GroupPersonRow(
                            name: person.name,
                            detail: isIn ? "In the group" : GroupWords.handle(person.username),
                            avatarURL: person.avatarURL
                        ) {
                            tick(isOn: isOn, isIn: isIn)
                        }
                    }
                    .buttonStyle(.plain)
                    .pointerRowHover()
                    .disabled(!isEnabled || isIn || (!isOn && chosen.count >= room))
                    .accessibilityAddTraits(isOn || isIn ? .isSelected : [])
                    .accessibilityIdentifier("groupPerson_\(person.id)")
                }
            }
            .padding(.vertical, Spacing.s2)
        }
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("groupPeople")
    }

    private func tick(isOn: Bool, isIn: Bool) -> some View {
        ZStack {
            if isIn {
                Circle().fill(Theme.Color.appSurfaceSunken)
            } else if isOn {
                Circle().fill(Theme.Color.primarySolid)
            } else {
                Circle().strokeBorder(Theme.Color.appTextMuted, lineWidth: 2)
            }
            if isOn || isIn {
                Icon(.check, size: 13, strokeWidth: 3, color: isIn ? Theme.Color.appTextSecondary : Theme.Color.appTextInverse)
            }
        }
        .frame(width: 24, height: 24)
        .accessibilityHidden(true)
    }

    private func toggle(_ person: GroupPersonDTO) {
        if let index = chosen.firstIndex(where: { $0.id == person.id }) {
            chosen.remove(at: index)
        } else {
            chosen.append(person)
        }
    }
}

/// Finds someone in a list of people by name.
struct GroupSearchField: View {
    @Binding var text: String
    var onFocus: @MainActor (Bool) -> Void = { _ in }
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 16, color: isFocused ? Theme.Color.primary600 : Theme.Color.appTextSecondary)
            TextField("Search by name", text: $text)
                .focused($isFocused)
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appText)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier("groupSearch")
            if !text.isEmpty {
                Button { text = "" } label: {
                    Icon(.x, size: 14, color: Theme.Color.appTextMuted).hitArea(horizontal: 14, vertical: 14)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(minHeight: 44)
        .typesInFieldOnTap($isFocused)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .onChange(of: isFocused) { _, focused in onFocus(focused) }
        // Leaving the screen says nothing of the focus it had.
        .onDisappear { onFocus(false) }
    }
}

/// Someone in a list of a group's people: their face, their name, a line under it, and what `trailing` adds.
struct GroupPersonRow<Trailing: View>: View {
    let name: String
    let detail: String?
    let avatarURL: String?
    /// Whose initials the face shows where `name` isn't their name ("You").
    var faceName: String?
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                Circle().fill(Theme.Color.primarySolid)
                Text(GroupWords.initials(faceName ?? name))
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                AvatarPhoto(url: avatarURL.flatMap(URL.init(string:)))
            }
            .frame(width: 40, height: 40)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(name)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: Spacing.s2)
            trailing
        }
        .padding(.horizontal, Spacing.s4)
        .frame(minHeight: 60)
        .contentShape(Rectangle())
    }
}

/// A button of a word or two whose whole 44 pt takes the tap.
struct GroupWordsButton: View {
    private let words: String
    private let size: CGFloat
    private let weight: Font.Weight
    private let color: Color
    private let identifier: String
    private let action: @MainActor () -> Void

    init(
        _ words: String,
        size: CGFloat = 14,
        weight: Font.Weight = .semibold,
        color: Color = Theme.Color.primaryInk,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) {
        self.words = words
        self.size = size
        self.weight = weight
        self.color = color
        self.identifier = identifier
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(words)
                .font(.system(size: size, weight: weight))
                .foregroundStyle(color)
                .padding(.horizontal, Spacing.s2)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerHighlightsWords()
        .accessibilityIdentifier(identifier)
    }
}

struct GroupNote: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 14))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 320)
            .padding(.horizontal, Spacing.s5)
            .padding(.vertical, Spacing.s6)
    }
}

/// Group chats go by this mark.
struct GroupMark: View {
    var size: CGFloat = 40

    var body: some View {
        Icon(.users, size: size * 0.5, color: Theme.Color.success)
            .frame(width: size, height: size)
            .background(Theme.Color.successLight)
            .clipShape(Circle())
            .accessibilityHidden(true)
    }
}
