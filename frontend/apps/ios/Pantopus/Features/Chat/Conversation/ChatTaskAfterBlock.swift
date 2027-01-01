//
//  ChatTaskAfterBlock.swift
//  Pantopus
//
//  After a block, when the two still have a task together (backend/services/blockedTasks.js): their messages
//  have stopped, the task goes on until somebody ends it, and here is the way out of it.
//

import SwiftUI

struct ChatTaskAfterBlock: ViewModifier {
    @Binding var isPresented: Bool
    let task: BlockUserResponse.Task?
    let onDone: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.alert("You still have a task together", isPresented: $isPresented, presenting: task) { task in
            Button(task.label ?? "Open the task") {
                onDone()
                DeepLinkRouter.shared.handle(path: "/gigs/\(task.id)")
            }
            Button("Not now", role: .cancel) { onDone() }
        } message: { task in
            Text(task.line ?? "")
        }
    }
}
