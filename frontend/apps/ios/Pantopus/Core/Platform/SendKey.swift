//
//  SendKey.swift
//  Pantopus
//
//  What ⌘↩ does on an iPad's keyboard (`sendsOnCommandReturn`): it sends once
//  for each time it is pressed, however long it is held.
//

import SwiftUI

/// ⌘↩, once for each time it is pressed. A key repeats while it is held, and a button can be on again before its page has
/// gone, so a press right after the last one, or right after a send, does nothing.
struct SendKey: ViewModifier {
    let title: String
    let enabled: Bool
    let isSending: Bool
    let perform: @MainActor () -> Void
    @State private var last = Date.distantPast

    func body(content: Content) -> some View {
        content
            .unseenShortcut(title, KeyboardShortcut(.return, modifiers: .command), enabled: enabled && !isSending) {
                let isNew = Date().timeIntervalSince(last) > 0.7
                last = Date()
                if isNew { perform() }
            }
            // The key is off while it sends, so one that is still held would count as a new press afterwards.
            .onChange(of: isSending) { _, _ in last = Date() }
    }
}
