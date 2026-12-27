//
//  MomentPlayAnswers.swift
//  Pantopus
//
//  The answers to an item on your own Moment (a question box's answers, a board's notes): a sheet over the viewer on
//  phones, in the column beside the Moment where a big screen has one, so they never cover it.
//

import SwiftUI

extension EnvironmentValues {
    /// Whoever shows the Moment has a column beside it for an item's answers (`MomentBesideColumn`): no sheet.
    @Entry var momentAnswersBeside = false
}

extension MomentPlayStore {
    /// The item on this Moment whose answers are open.
    func answered(on momentId: String?) -> MomentPlayItem? {
        guard let answersOf, answersOf.moment == momentId else { return nil }
        return answersOf.item
    }
}

/// On the viewer: whether an item's answers open beside the Moment. A full screen says so for itself; a card asks the window
/// around it. Beside the Moment they cover nothing, so what a sheet kept out of reach closes them: going on to another
/// Moment, and Seen by, which takes the same column (one of the two at a time).
struct MomentAnswersBeside: ViewModifier {
    let session: MomentsWatchSession
    let isCard: Bool
    let holdsColumn: Bool
    @Environment(\.momentAnswersBeside) private var windowHasColumn

    func body(content: Content) -> some View {
        let momentId = session.model.moment?.id
        let beside = isCard ? windowHasColumn : holdsColumn
        content
            .environment(\.momentAnswersBeside, beside)
            .onChange(of: momentId) { was, _ in closeAnswers(on: was) }
            .onChange(of: session.showsSeenBy) { _, shows in if shows { closeAnswers(on: momentId) } }
            .onChange(of: MomentPlayStore.shared.answered(on: momentId)?.id) { _, item in
                if item != nil, beside { session.showsSeenBy = false }
            }
    }

    /// With several windows, the answers open in another one stay.
    private func closeAnswers(on momentId: String?) {
        let store = MomentPlayStore.shared
        if AppScenes.windowScenes.count < 2 || store.answersOf?.moment == momentId { store.answersOf = nil }
    }
}

/// The column beside a Moment on a big screen: the answers to one of its items or, on your own Moment, its Seen by, while
/// one is open; else the Moment's words, signals and replies.
struct MomentBesideColumn: View {
    let session: MomentsWatchSession

    var body: some View {
        let model = session.model
        if let id = model.moment?.id, let item = MomentPlayStore.shared.answered(on: id) {
            MomentPlayAnswersList(momentId: id, item: item) { MomentPlayStore.shared.answersOf = nil }
                .id("\(id)/\(item.id)")
        } else if session.showsSeenBy, model.isMine {
            MomentsSeenBySheet(model: model, topPadding: Spacing.s4) { session.showsSeenBy = false }
                .background(Theme.Color.appSurface)
        } else {
            ReinventedPostWindowColumn(session: session)
        }
    }
}

/// The author's list of a question box's answers or a board's notes, newest first; each can be removed.
struct MomentPlayAnswersList: View {
    let momentId: String
    let item: MomentPlayItem
    let onClose: () -> Void
    @State private var rows: [MomentPlayAnswersPage.Row] = []
    @State private var next: String?
    @State private var loading = true
    @State private var failed = false // the last read failed: said so with "Try again", never as "No answers yet."
    @State private var isReporting = false

    var body: some View {
        // No NavigationStack: shown as a sheet from inside the viewer, one was shown again about once a second (as
        // the field guide was); a plain header with Done holds still.
        VStack(spacing: 0) {
            HStack(spacing: Spacing.s2) {
                Text(item.prompt ?? item.question ?? "Answers")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                Button("Done", action: onClose)
                    .font(.system(size: 17, weight: .semibold))
                    .disabled(isReporting)
                    .accessibilityIdentifier("moments.play.answers.done")
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 52)
            List {
                if !loading, rows.isEmpty {
                    Text(failed ? "Couldn't load the answers." : "No answers yet.").foregroundStyle(Theme.Color.appTextSecondary)
                }
                ForEach(rows) { row in
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(row.text ?? row.note ?? "")
                                .font(.system(size: 15))
                                .foregroundStyle(Theme.Color.appText)
                            Text(row.person?.name ?? "Someone")
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: 0)
                        // Also as a swipe; here so it can be found.
                        Button("Remove", role: .destructive) { Task { await remove(row) } }
                            .font(.system(size: 13.5, weight: .semibold))
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("moments.play.answers.remove")
                        MomentPlayReportButton(momentId: momentId, item: item, answerId: row.id, isReporting: $isReporting) {
                            Task { await load(reset: true) }
                        }
                    }
                    .swipeActions { Button("Remove", role: .destructive) { Task { await remove(row) } } }
                }
                if next != nil || failed {
                    Button(failed ? "Try again" : "Show more") { Task { await load(reset: next == nil) } }
                }
            }
        }
        .background(Theme.Color.appBg.ignoresSafeArea())
        .task { await load(reset: true) }
        // A report on its way keeps the list: only it says when that failed.
        .closesOnEscape("Done", enabled: !isReporting, perform: onClose)
        .interactiveDismissDisabled(isReporting)
        .accessibilityIdentifier("moments.play.answers")
    }

    private func load(reset: Bool) async {
        (loading, failed) = (true, false)
        defer { loading = false }
        guard let page = try? await StudioPlayAPI.send(
            StudioPlayEndpoints.answers(postId: momentId, item: item.id, cursor: reset ? nil : next),
            as: MomentPlayAnswersPage.self
        ) else { return failed = true }
        rows = reset ? page.answers : rows + page.answers
        next = page.nextCursor
    }

    private func remove(_ row: MomentPlayAnswersPage.Row) async {
        guard await (try? StudioPlayAPI.send(StudioPlayEndpoints.removeAnswer(postId: momentId, item: item.id, answer: row.id))) != nil
        else { return }
        rows.removeAll { $0.id == row.id }
    }
}
