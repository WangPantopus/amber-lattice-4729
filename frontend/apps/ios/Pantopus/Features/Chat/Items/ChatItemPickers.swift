//
//  ChatItemPickers.swift
//  Pantopus
//
//  What the chat's sheets pick from: the person's own things, their homes, a
//  time.
//

import SwiftUI

/// Search over the person's own things, and the ones a kind lets anyone find. One the other can't open says so and
/// can't be sent.
struct ChatItemSearchList<Header: View>: View {
    let roomId: String?
    /// False while the conversation's room is still being read: without it, nobody can say what the other may open.
    var isReady = true
    /// Reads the room again, after it couldn't be.
    var onRetry: (@MainActor () async -> Void)?
    var asBusinessUserId: String?
    /// Only this kind.
    var kind: String?
    /// To invite the other person to, so whether they can open it yet doesn't matter.
    var toInvite = false
    /// What each row's button does.
    var pickLabel = "Send"
    var otherName: String?
    let prompt: String
    let emptyText: String
    /// Above the list while nothing is typed.
    @ViewBuilder var header: () -> Header
    let onPick: @MainActor (ChatItemCardDTO) -> Void

    @State private var typed = ""
    @State private var cards: [ChatItemCardDTO]?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        List {
            Group { rows }.listRowBackground(Theme.Color.appSurface)
        }
        .chatPickList()
        .searchable(text: $typed, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(prompt))
        .autocorrectionDisabled()
        .task(id: "\(search ?? "")|\(attempt)|\(isReady)") { await load() }
    }

    @ViewBuilder private var rows: some View {
        if search == nil { header().listRowSeparator(.hidden) }
        if let cards {
            ForEach(sections(of: cards), id: \.first?.ref) { section in
                if kind == nil, let heading = section.first?.group {
                    Text(heading)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.top, Spacing.s1)
                        .listRowSeparator(.hidden)
                }
                ForEach(section, id: \.ref) { card in row(card) }
            }
            if search == nil, kind == nil, !cards.isEmpty { note("These are your newest. Search to find more.") }
            if cards.isEmpty { note(search.map { "Nothing found for \u{201C}\($0)\u{201D}." } ?? emptyText) }
        } else if failed {
            VStack(spacing: Spacing.s2) {
                note("We couldn\u{2019}t load your things.")
                Button("Try again") {
                    Task {
                        await onRetry?()
                        attempt += 1
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .listRowSeparator(.hidden)
        } else {
            ForEach(0..<4, id: \.self) { _ in
                Shimmer(height: 44, cornerRadius: Radii.md).listRowSeparator(.hidden)
            }
            .accessibilityLabel("Loading")
        }
    }

    private var search: String? {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    /// The server lists a kind's things together; each run goes under its heading.
    private func sections(of cards: [ChatItemCardDTO]) -> [[ChatItemCardDTO]] {
        cards.reduce(into: []) { sections, card in
            if let last = sections.last, last.first?.group == card.group {
                sections[sections.count - 1].append(card)
            } else {
                sections.append([card])
            }
        }
    }

    /// Only the button sends: a row looked at doesn't.
    private func row(_ card: ChatItemCardDTO) -> some View {
        let isShut = card.theyCanSee == false
        let line = isShut
            ? "\(otherName ?? "They") can\u{2019}t open this"
            : card.startsAt.flatMap(ChatItemTime.label) ?? card.detail ?? card.note
        return HStack(spacing: Spacing.s3) {
            HStack(spacing: Spacing.s3) {
                ChatItemThumb(card: card).opacity(isShut ? 0.5 : 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.title)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(isShut ? Theme.Color.appTextSecondary : Theme.Color.appText)
                        .lineLimit(1)
                    if let line {
                        Text(line).font(.system(size: 13)).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(1)
                    }
                }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: Spacing.s0)
            Button { onPick(card) } label: {
                Text(pickLabel)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(isShut ? Theme.Color.appTextMuted : Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 34)
                    .background(isShut ? Theme.Color.appSurfaceSunken : Theme.Color.primarySolid, in: Capsule())
                    .hitArea(vertical: 5)
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .disabled(isShut)
            .accessibilityLabel("\(pickLabel) \(card.title)")
            .accessibilityIdentifier("chatPick_\(card.kind)")
        }
        .listRowSeparator(.hidden)
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s6)
            .listRowSeparator(.hidden)
    }

    private func load() async {
        if search != nil { try? await Task.sleep(for: .milliseconds(250)) }
        guard isReady, !Task.isCancelled else { return }
        // Without the room, nobody can say what the other may open.
        guard roomId != nil || kind != nil else {
            failed = true
            return
        }
        do {
            let response: ChatItemMineResponse = try await APIClient.shared.request(
                ChatItemEndpoints.mine(
                    roomId: roomId,
                    kind: kind,
                    search: search,
                    toInvite: toInvite,
                    asBusinessUserId: asBusinessUserId
                )
            )
            cards = response.cards
            failed = false
        } catch {
            guard !Task.isCancelled else { return }
            cards = nil
            failed = true
        }
    }
}

extension ChatItemSearchList where Header == EmptyView {
    init(
        roomId: String?,
        kind: String,
        toInvite: Bool = false,
        pickLabel: String,
        prompt: String,
        emptyText: String,
        onPick: @escaping @MainActor (ChatItemCardDTO) -> Void
    ) {
        self.init(
            roomId: roomId,
            kind: kind,
            toInvite: toInvite,
            pickLabel: pickLabel,
            prompt: prompt,
            emptyText: emptyText,
            header: { EmptyView() },
            onPick: onPick
        )
    }
}

extension View {
    /// One ground under the rows and the rest of the sheet, where an iPad's sheet is taller than its list.
    func chatPickList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Theme.Color.appSurface)
            .presentationBackground(Theme.Color.appSurface)
    }
}

/// One of the person's own homes. `chosen` marks the one picked, where a button sends it.
struct ChatItemHomeList: View {
    var chosen: String?
    let onPick: @MainActor (ChatItemHomeDTO) -> Void
    @State private var homes: [ChatItemHomeDTO]?
    @State private var failed = false

    var body: some View {
        List {
            Group { rows }.listRowBackground(Theme.Color.appSurface)
        }
        .chatPickList()
        .task { await load() }
    }

    @ViewBuilder private var rows: some View {
        if let homes {
            ForEach(homes) { home in
                Button { onPick(home) } label: {
                    HStack(spacing: Spacing.s2) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(home.name).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.Color.appText)
                            if home.name != home.address {
                                Text(home.address).font(.system(size: 13)).foregroundStyle(Theme.Color.appTextSecondary)
                            }
                        }
                        Spacer(minLength: Spacing.s0)
                        if chosen == home.id { Icon(.check, size: 18, color: Theme.Color.primaryInk) }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(chosen == home.id ? .isSelected : [])
                .pointerRowHover()
            }
            if homes.isEmpty { Text("Add your home in Pantopus first.").foregroundStyle(Theme.Color.appTextSecondary) }
        } else if failed {
            Button("We couldn\u{2019}t load your homes. Try again") { Task { await load() } }
        } else {
            Shimmer(height: 44, cornerRadius: Radii.md).listRowSeparator(.hidden)
        }
    }

    private func load() async {
        failed = false
        do {
            let response: ChatItemHomesResponse = try await APIClient.shared.request(ChatItemEndpoints.homes())
            homes = response.homes
        } catch {
            failed = true
        }
    }
}

struct ChatItemTimeForm: View {
    @Binding var time: Date
    let label: String
    let submitLabel: String
    var isSending = false
    let onSubmit: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            DatePicker(label, selection: $time, in: Date.now...)
                .font(.system(size: 15, weight: .medium))
            ChatItemSubmitButton(label: submitLabel, isSending: isSending, onSubmit: onSubmit)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
    }
}

struct ChatItemSubmitButton: View {
    let label: String
    var isSending = false
    var isEnabled = true
    let onSubmit: @MainActor () -> Void

    var body: some View {
        Button(action: onSubmit) {
            Text(isSending ? "Sending…" : label)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(Theme.Color.primarySolid, in: Capsule())
                .opacity(isEnabled && !isSending ? 1 : 0.5)
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.pill)
        .disabled(!isEnabled || isSending)
        .sendsOnCommandReturn(enabled: isEnabled, isSending: isSending, perform: onSubmit)
        .accessibilityIdentifier("chatItemSubmit")
    }
}
