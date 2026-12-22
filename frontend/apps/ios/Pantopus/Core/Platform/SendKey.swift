//
//  SendKey.swift
//  Pantopus
//
//  What ⌘↩ does on an iPad's keyboard (`sendsOnCommandReturn`): it sends once
//  for each time it is pressed, however long it is held.
//

import SwiftUI

/// ⌘↩, once for each time it is pressed. A key repeats while it is held, and a button can be off for a moment and on again
/// before its page has gone. So the key stays on for a moment after each press, to hear that it is still held, and a
/// press right after the last one, or right after a send, does nothing.
struct SendKey: ViewModifier {
    let title: String
    let enabled: Bool
    let isSending: Bool
    let perform: @MainActor () -> Void
    @State private var last = Date.distantPast
    /// Pressed a moment ago, and perhaps still held.
    @State private var mayBeHeld = false

    func body(content: Content) -> some View {
        content
            .unseenShortcut(title, KeyboardShortcut(.return, modifiers: .command), enabled: isOn || mayBeHeld) {
                let isNew = Date().timeIntervalSince(last) > 0.7
                last = Date()
                mayBeHeld = true
                if isNew, isOn { perform() }
            }
            .onChange(of: isSending) { _, _ in last = Date() }
            .task(id: last) {
                try? await Task.sleep(for: .milliseconds(700))
                if !Task.isCancelled { mayBeHeld = false }
            }
    }

    private var isOn: Bool {
        enabled && !isSending
    }
}
