//
//  BusinessPageMenu.swift
//  Pantopus
//
//  What the ••• on a business's page offers. A phone asks from the screen; an iPad and the open Duo at the button
//  itself (`DialogPlace`).
//

import SwiftUI

struct BusinessPageMenu: ViewModifier {
    @Binding var isOpen: Bool
    let place: DialogPlace
    /// "Edit business page", for its owner.
    let onEdit: (@MainActor () -> Void)?
    /// Saves its place, or removes it; nil for a page without one.
    let onToggleSaved: (@MainActor () -> Void)?
    let isSaved: Bool
    var onSendInChat: (@MainActor () -> Void)?
    let onShare: @MainActor () -> Void
    let onReport: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "More",
            isPresented: place.isPresented(isOpen ? "more" : nil) { isOpen = false },
            titleVisibility: .hidden
        ) {
            if let onEdit {
                Button("Edit business page") { onEdit() }
            }
            if let onToggleSaved {
                Button(isSaved ? "Remove saved place" : "Save business") { onToggleSaved() }
            }
            if let onSendInChat { Button("Send in a chat") { onSendInChat() } }
            Button("Share business") { onShare() }
            Button("Report", role: .destructive) { onReport() }
            Button("Cancel", role: .cancel) {}
        }
    }
}
