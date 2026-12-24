//
//  ChatItemSheets.swift
//  Pantopus
//
//  The + menu's two doors to everything in Pantopus: send something of yours,
//  or ask the other person for something. The server lists both, so a new kind
//  needs no change here.
//

import SwiftUI

/// "From Pantopus": search over the person's own things, newest first.
struct ChatSendItemSheet: View {
    let viewModel: ChatConversationViewModel
    @State private var menu: ChatItemMenuDTO?
    @State private var isReady = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ChatItemSearchList(
                roomId: viewModel.itemRoomId,
                isReady: isReady,
                asBusinessUserId: viewModel.actingBusinessId,
                otherName: viewModel.itemOtherName,
                prompt: "Search your things",
                emptyText: menu?.send.isEmpty == true ? "" : "Your plans, posts, Moments and listings show here."
            ) {
                if let reason = menu?.reason {
                    Text(reason)
                        .font(.subheadline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(Spacing.s3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                }
            } onPick: { card in
                dismiss()
                Task { await viewModel.sendItem(card) }
            }
            .readableColumn()
            .navigationTitle("Send from Pantopus")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .closesOnEscape("Cancel") { dismiss() }
            .task {
                menu = await viewModel.itemMenu()
                isReady = true
            }
        }
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("chatSendItemSheet")
    }
}

/// "Ask for something": what this person can be asked for, and the few words or the time a request takes.
struct ChatAskSheet: View {
    let viewModel: ChatConversationViewModel
    @State private var menu: ChatItemMenuDTO?
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let menu {
                    ForEach(menu.ask) { ask in
                        if ask.fields.isEmpty {
                            Button { send(ask, [:]) } label: { row(ask, opens: false) }.buttonStyle(.plain)
                        } else {
                            NavigationLink(value: ask) { row(ask, opens: true) }
                        }
                    }
                    if menu.ask.isEmpty { note(menu.reason ?? "There\u{2019}s nothing to ask for in this chat.") }
                } else if failed {
                    Button("We couldn\u{2019}t load this. Try again") { Task { await load() } }
                } else {
                    ForEach(0..<5, id: \.self) { _ in Shimmer(height: 44, cornerRadius: Radii.md).listRowSeparator(.hidden) }
                }
            }
            .listStyle(.plain)
            .readableColumn()
            .navigationTitle(viewModel.itemOtherName.map { "Ask \($0)" } ?? "Ask for something")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .closesOnEscape("Cancel") { dismiss() }
            .navigationDestination(for: ChatAskKindDTO.self) { ask in
                ChatAskForm(ask: ask, roomId: viewModel.itemRoomId) { send(ask, $0) }.readableColumn()
            }
            .task { await load() }
        }
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("chatAskSheet")
    }

    private func row(_ ask: ChatAskKindDTO, opens _: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(ChatItemIcon.named(ask.icon), size: 19, color: Theme.Color.primaryInk)
                .frame(width: 40, height: 40)
                .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            Text(ask.label).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.Color.appText)
            Spacer(minLength: Spacing.s0)
        }
        .contentShape(Rectangle())
        .pointerRowHover()
        .accessibilityIdentifier("chatAsk_\(ask.type)")
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(Theme.Color.appTextSecondary).frame(maxWidth: .infinity).padding(
            .vertical,
            Spacing.s6
        )
    }

    private func load() async {
        failed = false
        menu = await viewModel.itemMenu()
        failed = menu == nil
    }

    private func send(_ ask: ChatAskKindDTO, _ fields: [String: JSONValue]) {
        dismiss()
        Task { await viewModel.sendAsk(ask, fields: fields) }
    }
}

/// What one request takes: a few words, a time, one of the person's homes or plans.
struct ChatAskForm: View {
    let ask: ChatAskKindDTO
    let roomId: String?
    let onSend: @MainActor ([String: JSONValue]) -> Void

    @State private var words: [String: String] = [:]
    @State private var time = ChatItemTime.firstGuess
    @FocusState private var focused: Bool

    var body: some View {
        Group {
            if let field = ask.fields.first(where: { $0.kind == "home" }) {
                ChatItemHomeList { onSend([field.key: .string($0.id)]) }
            } else if let field = ask.fields.first(where: { $0.kind == "plan" }) {
                ChatItemSearchList(roomId: roomId, kind: "plan", prompt: "Search your plans", emptyText: "Plans you host show here.") {
                    onSend([field.key: .string($0.id)])
                }
            } else {
                form
            }
        }
        .navigationTitle(ask.label)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                ForEach(ask.fields) { field in
                    if field.kind == "time" {
                        DatePicker(field.label, selection: $time, in: Date.now...).font(.system(size: 15, weight: .medium))
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(field.label).font(.system(size: 15, weight: .medium)).foregroundStyle(Theme.Color.appText)
                            TextField(field.placeholder ?? "", text: binding(field), axis: .vertical)
                                .focused($focused)
                                .lineLimit(1...4)
                                .padding(Spacing.s3)
                                .typesInFieldOnTap($focused)
                                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(
                                    Theme.Color.appBorderStrong,
                                    lineWidth: 1
                                ))
                        }
                    }
                }
                ChatItemSubmitButton(label: "Send", isEnabled: isReady) { onSend(values) }
            }
            .padding(Spacing.s4)
        }
        .onAppear { focused = true }
        .keepsTypedWords(words.values.contains { !$0.isEmpty })
    }

    private func binding(_ field: ChatAskFieldDTO) -> Binding<String> {
        Binding(get: { words[field.key] ?? "" }, set: { words[field.key] = String($0.prefix(field.max ?? 300)) })
    }

    private var isReady: Bool {
        ask.fields.filter { $0.kind == "text" }
            .allSatisfy { !(words[$0.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private var values: [String: JSONValue] {
        var values: [String: JSONValue] = [:]
        for field in ask.fields {
            if field.kind == "time" {
                values[field.key] = .string(ChatItemTime.string(time))
                values["time_zone"] = .string(TimeZone.current.identifier)
            } else {
                values[field.key] = .string(words[field.key] ?? "")
            }
        }
        return values
    }
}
