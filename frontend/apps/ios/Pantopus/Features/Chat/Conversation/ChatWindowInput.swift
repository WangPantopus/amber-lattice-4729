//
//  ChatWindowInput.swift
//  Pantopus
//
//  What a conversation gets from its window: Esc, photos dropped on it, and how
//  its details open.
//

import SwiftUI

/// What Esc does in a conversation now.
struct ChatEscape {
    let title: String
    /// Also while words are typed. Else the first Esc leaves the text box.
    var whileTyping = false
    let perform: @MainActor () -> Void
}

/// What a conversation gets from the window it is in: which window that is, Esc from its keyboard, and the photos
/// dropped on it from another app or window of an iPad, which go with the next message as ones from the + menu do.
struct ChatWindowInput: ViewModifier {
    let viewModel: ChatConversationViewModel
    let escape: ChatEscape?
    let takesPhotos: Bool
    @Binding var isAddingDrops: Bool
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            // Five to a message.
            .addsDroppedPhotos(
                limit: max(0, 5 - viewModel.queuedAttachments.count),
                enabled: takesPhotos,
                isAdding: $isAddingDrops,
                add: add
            )
            .closesOnEscape(escape?.title ?? "Done", enabled: escape != nil || TextEditingState.shared.isEditing(in: sceneID)) {
                if let escape, escape.whileTyping || !TextEditingState.shared.isEditing(in: sceneID) {
                    escape.perform()
                } else {
                    Keyboard.close()
                }
            }
            // The window wasn't known yet when the conversation came up.
            .onChange(of: sceneID) { _, id in viewModel.isInWindow(id) }
    }

    private func add(_ photos: [PulseComposePhoto], someFailed: Bool) {
        for photo in photos {
            viewModel.queueAttachment(
                kind: .image,
                filename: photo.filename ?? "photo.jpg",
                mimeType: photo.mimeType ?? "image/jpeg",
                data: photo.data
            )
        }
        if someFailed { viewModel.actionFailure = "Couldn't load some photos. Choose photos under 10 MB, then try again." }
    }
}

/// The details' sheet keeps its sizes as before (a card sized to it on an iPad, half or full height on a phone); the
/// panel beside the conversation needs none.
struct DetailsSheetSizing: ViewModifier {
    let inPanel: Bool

    func body(content: Content) -> some View {
        if inPanel {
            content
        } else {
            content.presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }
}
