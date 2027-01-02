//
//  CrewDayUnsent.swift
//  Pantopus
//
//  What is being written on a page whose bar pays or approves. Such a bar never stands over the page beside "Send": while
//  somebody writes, while words wait and while they go out, its buttons end the page instead.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayUnsent {
    /// The words in the message box. They are kept here, not in the box: a visit that turns into its receipt draws another one.
    var text = "" {
        didSet { changed() }
    }

    private(set) var isSending = false
    /// Why the last message didn't go.
    private(set) var problem: String?
    /// The bar's buttons end the page. They go back to the foot a moment after everything is over, so that the bar never
    /// comes up under a finger that was tapping "Send".
    private(set) var movesBar = false
    /// A message is on its way or just went: the page moved with it, and no tap pays or approves yet.
    private(set) var justSent = false
    /// Counts what may have put "Send" out of sight: the keyboard came up, or the words need another line.
    private(set) var shows = 0
    /// The box that is being typed in.
    @ObservationIgnored private var typing: UUID?
    @ObservationIgnored private var hasKeyboard = false
    @ObservationIgnored private var rest: Task<Void, Never>?

    var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isOver: Bool {
        words.isEmpty && !isSending && typing == nil && !hasKeyboard
    }

    /// `out` answers what went wrong, or nil once it is sent.
    func send(_ out: @MainActor (String) async -> String?) async {
        guard !words.isEmpty, !isSending else { return }
        (isSending, justSent) = (true, true)
        changed()
        let sent = text
        problem = await out(words)
        // What was typed meanwhile stays.
        if problem == nil, text == sent { text = "" }
        isSending = false
        changed()
    }

    func types(_ isTyping: Bool, in box: UUID) {
        if isTyping { typing = box } else if typing == box { typing = nil }
        changed()
    }

    func keyboard(isUp: Bool) {
        hasKeyboard = isUp
        changed()
    }

    /// Any tap on the page starts the moment anew.
    func tapped() {
        settle()
    }

    func grew() {
        if typing != nil { shows += 1 }
    }

    /// The page isn't this person's any more.
    func forget() {
        (text, problem) = ("", nil)
    }

    private func changed() {
        if !isOver, !movesBar { movesBar = true }
        settle()
    }

    private func settle() {
        rest?.cancel()
        guard movesBar || justSent else { return }
        rest = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled, let self else { return }
            if !isSending { justSent = false }
            if isOver { movesBar = false }
        }
    }
}

/// Watches the keyboard and the taps of a page with such a bar. `isCovered` while a sheet is open: its keyboard isn't the page's.
struct CrewDayWatchesWriting: ViewModifier {
    let unsent: CrewDayUnsent
    let isCovered: Bool

    func body(content: Content) -> some View {
        content
            .environment(unsent)
            .simultaneousGesture(TapGesture().onEnded { unsent.tapped() }, including: unsent.movesBar ? .all : .subviews)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                if !isCovered { unsent.keyboard(isUp: true) }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                if !isCovered { unsent.grew() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
                unsent.keyboard(isUp: false)
            }
    }
}
