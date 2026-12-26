//
//  HiddenChats.swift
//  Pantopus
//
//  "Hide this chat" for a chat with one person: the server keeps it out of the list on every device until a new message
//  arrives. The list says so and offers Undo, whether it was hidden there or from the conversation's details.
//

import SwiftUI

@MainActor
@Observable
final class HiddenChats {
    static let shared = HiddenChats()

    struct JustHidden: Equatable {
        let otherUserId: String
        let message = ToastMessage(text: "Chat hidden, not deleted. It comes back with a new message.")
    }

    /// The chat the list offers to bring back.
    var justHidden: JustHidden?

    /// False when the server couldn't be asked: nothing changed.
    func hide(otherUserId: String, api: APIClient = .shared) async -> Bool {
        guard await set(otherUserId, hidden: true, api: api) else { return false }
        justHidden = JustHidden(otherUserId: otherUserId)
        return true
    }

    func bringBack(api: APIClient = .shared) async -> Bool {
        guard let chat = justHidden else { return true }
        justHidden = nil
        return await set(chat.otherUserId, hidden: false, api: api)
    }

    private func set(_ otherUserId: String, hidden: Bool, api: APIClient) async -> Bool {
        let session = AuthManager.shared.requestSessionGeneration
        do {
            _ = try await api.request(ChatEndpoints.setHidden(otherUserId: otherUserId, hidden: hidden), as: EmptyResponse.self)
        } catch {
            return false
        }
        guard session == AuthManager.shared.requestSessionGeneration else { return false }
        ScreenStore.shared.markStale(topics: [ScreenTopic.chats])
        return true
    }
}

extension View {
    /// Over the Messages list: what hiding a chat did, with Undo.
    func hiddenChatToast(_ failure: Binding<String?>) -> some View {
        overlay(alignment: .bottom) {
            if let chat = HiddenChats.shared.justHidden {
                ToastView(
                    message: chat.message,
                    action: ToastAction(title: "Undo", accessibilityIdentifier: "chatHiddenUndo") {
                        Task {
                            if await !HiddenChats.shared.bringBack() {
                                failure.wrappedValue = "Couldn't bring the chat back. Search still finds it."
                            }
                        }
                    }
                )
                .padding(.bottom, Spacing.s10)
                .dismissToast(after: chat.message) { HiddenChats.shared.justHidden = nil }
            }
        }
    }
}
