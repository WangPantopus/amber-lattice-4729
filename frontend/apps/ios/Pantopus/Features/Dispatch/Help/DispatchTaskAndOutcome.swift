//
//  DispatchTaskAndOutcome.swift
//  Pantopus
//
//  Two small pieces of "What do you need": the way over to a task for somebody who wants to pay a person, and the sentence
//  about what happens by itself, or what support decided, on a request's page.
//

import SwiftUI

extension DispatchDraftResponse {
    /// Not for something to buy, nor for work a licence covers: a task like that takes bids only from licensed businesses.
    /// Words that name no kind of work ("carry it upstairs") are asked of licensed businesses to be safe, and may be a task.
    var mayBeTask: Bool {
        LaunchFeatures.openGigs && (!licenseRequired || dispatch?.scope?.category == "home_other") && suggestedRoute != "wave_d_storefront"
    }
}

/// "Post a task", from the scrubbed summary, not the words as typed: a task is public.
struct DispatchPostTaskRow: View {
    let draft: DispatchDraftResponse
    let onPost: (String) -> Void

    var body: some View {
        if draft.mayBeTask {
            Text("Want to pay someone for it? Post a task and people nearby send offers.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            GhostButton(title: "Post a task") { onPost(draft.dispatch?.scope?.summary ?? "") }
                .accessibilityIdentifier("dispatch.need.postTask")
        }
    }
}

/// The same way over under a list of businesses.
struct DispatchPostTaskPanel: View {
    let draft: DispatchDraftResponse
    let onPost: (String) -> Void

    var body: some View {
        if draft.mayBeTask {
            DispatchPanel(identifier: "dispatch.need.task") { DispatchPostTaskRow(draft: draft, onPost: onPost) }
        }
    }
}

struct DispatchOutcomeNote: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("dispatch.detail.note")
    }
}
