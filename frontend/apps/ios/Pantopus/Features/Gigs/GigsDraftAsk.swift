//
//  GigsDraftAsk.swift
//  Pantopus
//
//  The question before a draft goes out again that may be a task already.
//

import SwiftUI

extension View {
    /// Asks while `draft` holds one. "Post again" sends it; My Tasks shows whether it is there.
    func asksAboutDraft(
        _ draft: Binding<String?>,
        onOpenMyTasks: (@MainActor () -> Void)?,
        post: @escaping @MainActor (String) -> Void
    ) -> some View {
        let isAsking = Binding(get: { draft.wrappedValue != nil }, set: { if !$0 { draft.wrappedValue = nil } })
        return alert("This task may already be posted", isPresented: isAsking, presenting: draft.wrappedValue) { id in
            if let onOpenMyTasks { Button("Check My Tasks", action: onOpenMyTasks) }
            Button("Post again") { post(id) }
            Button("Not now", role: .cancel) {}
        } message: { _ in
            Text("It was sent before, and no answer came back. If you post it again, it may be there twice.")
        }
    }
}
