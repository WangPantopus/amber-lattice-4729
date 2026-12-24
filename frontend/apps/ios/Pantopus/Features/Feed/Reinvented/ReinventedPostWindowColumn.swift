//
//  ReinventedPostWindowColumn.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O): the column of a Moment's window over the map, 360 pt beside the picture
//  where the width allows it, else under the picture inside the same window. Who, where and when; the words; the five
//  signals (CONTRACT 4); and the replies everyone who sees the Moment can read, with a box to add one (CONTRACT 8a,
//  `MomentRepliesModel`), where the Moment shows them. It follows the Moment the viewer beside it shows. Today's private
//  reply to chat stays in the viewer's own reply box. Only drawn while `pulse_reinvented` is on.
//

import SwiftUI

struct ReinventedPostWindowColumn: View {
    let session: MomentsWatchSession
    @State private var replies: MomentRepliesModel?
    @State private var reporting: MomentReplyDTO?
    @FocusState private var typing: Bool
    /// Typing here is what holds the Moment still.
    @State private var holdsStill = false

    private var model: MomentsViewerModel {
        session.model
    }

    var body: some View {
        reportDialog(column, at: .screen)
    }

    /// The report reasons: over the column on the closed Duo, from the reply's own Report on a big screen.
    private func reportDialog(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            "Why are you reporting this reply?",
            isPresented: place.isPresented($reporting),
            titleVisibility: .visible,
            presenting: reporting
        ) { reply in
            ForEach(MomentsViewer.reportReasons, id: \.token) { reason in
                Button(reason.label) { Task { await replies?.report(reply, reason: reason.token) } }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var column: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    words
                    signals
                    repliesList
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.interactively)
            if let replies, model.shownReplies?.canReply == true {
                Divider()
                replyBox(replies)
            }
        }
        .background(Theme.Color.appBg)
        // Another Moment in the viewer: its own replies. And the same Moment once its replies are shown, or no longer
        // (I-M6): watched by the Moment alone, the column kept what it had read before the change.
        .task(id: "\(model.moment?.id ?? "")|\(model.shownReplies != nil)") { await readReplies() }
        // Typing here holds the Moment still, as the viewer's own reply box does.
        .onChange(of: typing) { _, focused in
            holdsStill = focused
            model.replying = focused
        }
        // The column can go while someone types in it (the open Duo turned upright, Seen by in its place): nothing says the
        // keyboard left it then, and the Moment would stay paused.
        .onDisappear {
            guard holdsStill else { return }
            holdsStill = false
            model.replying = session.replyFocused || session.showsReactions
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.window.column")
    }

    private func readReplies() async {
        guard let moment = model.moment, model.shownReplies != nil else {
            replies = nil
            return
        }
        if replies?.momentId == moment.id { return }
        let next = UnsentReplies.shared.replies(toMoment: moment.id, by: session.writer)
        // A model that waited with a draft still has the count its Moment answered then.
        next.answered = moment.together.replies?.count
        replies = next
        await next.load()
    }

    // MARK: - Parts

    /// Who, where and when.
    private var header: some View {
        HStack(spacing: Spacing.s3) {
            if let author = model.ring?.author {
                MomentAvatar(author: author, size: 28)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(model.isMine && model.ring?.author.kind != .business ? "Your Moment" : model.ring?.author.name ?? "")
                    .pulseFont(sized: 15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text([model.metaPlace, model.metaTimes].filter { !$0.isEmpty }.joined(separator: " \u{00B7} "))
                    .pulseFont(sized: 12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("reinventedPulse.window.author")
    }

    @ViewBuilder private var words: some View {
        let text = model.moment?.kind == .text ? model.moment?.text : model.moment?.caption
        if let text, !text.isEmpty {
            Text(text)
                .pulseFont(sized: 14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("reinventedPulse.window.words")
        }
    }

    /// The five signals, the one given marked; tapped again, it is taken back.
    @ViewBuilder private var signals: some View {
        if model.moment != nil, !model.isMine {
            let chosen = model.mySignal
            HStack(spacing: Spacing.s1) {
                ForEach(MomentSignal.allCases) { signal in
                    let isChosen = chosen == signal.rawValue
                    Button { Task { await model.signal(signal) } } label: {
                        VStack(spacing: 3) {
                            Icon(signal.icon, size: 18, strokeWidth: 2, color: isChosen ? .white : Theme.Color.appText)
                            Text(signal.title)
                                .pulseFont(sized: 11, weight: .semibold)
                                .foregroundStyle(isChosen ? Color.white : Theme.Color.appTextSecondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .fill(isChosen ? Theme.Color.primarySolid : Theme.Color.appSurface)
                        )
                        .contentShape(Rectangle())
                        .pointerCardHover(cornerRadius: Radii.lg)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(signal.title)
                    .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("reinventedPulse.window.signal.\(signal.rawValue)")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Signals")
        }
    }

    @ViewBuilder private var repliesList: some View {
        if let replies {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Replies")
                    .pulseFont(sized: 15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if replies.replies.isEmpty {
                    Text(replies.loading ? "Loading\u{2026}" : "No replies yet.")
                        .pulseFont(sized: 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                ForEach(replies.replies) { reply in
                    row(reply, in: replies)
                }
                if replies.nextCursor != nil {
                    Button(replies.loading ? "Loading\u{2026}" : "Show more") { Task { await replies.loadMore() } }
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryTint)
                        .frame(minHeight: 44)
                        .disabled(replies.loading)
                        .accessibilityIdentifier("reinventedPulse.window.replies.more")
                }
                if let error = replies.error {
                    Text(error)
                        .pulseFont(sized: 12)
                        .foregroundStyle(Theme.Color.error)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reinventedPulse.window.replies")
        }
    }

    private func row(_ reply: MomentReplyDTO, in replies: MomentRepliesModel) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            if let author = reply.author {
                MomentAvatar(author: author, size: 28)
            } else {
                Circle().fill(Theme.Color.appSurface).frame(width: 28, height: 28)
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Spacing.s2) {
                    Text(reply.author?.name.isEmpty == false ? reply.author?.name ?? "" : "Someone")
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(MomentRepliesWords.ago(reply.at))
                        .pulseFont(sized: 12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(reply.text)
                    .pulseFont(sized: 14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: Spacing.s4) {
                    if reply.canRemove {
                        Button("Remove") { Task { await replies.remove(reply) } }
                            .pointerHighlight(cornerRadius: Radii.md)
                    }
                    if !reply.mine {
                        if replies.isReported(reply) {
                            Text("Reported. We\u{2019}ll review it.").foregroundStyle(Theme.Color.appTextSecondary)
                        } else {
                            Button("Report") { reporting = reply }
                                .pointerHighlight(cornerRadius: Radii.md)
                                .dialogsOpenHere { reportDialog($0, at: .button(reply.id)) }
                        }
                    }
                }
                .pulseFont(sized: 12, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .buttonStyle(.plain)
                .frame(minHeight: 28)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.window.reply")
    }

    private func replyBox(_ replies: MomentRepliesModel) -> some View {
        @Bindable var replies = replies
        let empty = replies.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(spacing: Spacing.s2) {
            TextField("Reply for everyone who sees it", text: $replies.draft, axis: .vertical)
                .lineLimit(1...4)
                .pulseFont(sized: 14)
                .focused($typing)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 10)
                .typesInFieldOnTap($typing)
                .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.appSurface))
                .onChange(of: replies.draft) { _, words in
                    if words.count > 500 { replies.draft = String(words.prefix(500)) }
                }
                .accessibilityIdentifier("reinventedPulse.window.replyField")
            Button { Task { await replies.send() } } label: {
                Text(replies.sending ? "Sending\u{2026}" : "Send")
                    .pulseFont(sized: 14, weight: .bold)
                    .foregroundStyle(.white)
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 36)
                    .background(Capsule().fill(Theme.Color.primarySolid))
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(replies.sending || empty)
            .sendsOnCommandReturn(enabled: !(replies.sending || empty)) { Task { await replies.send() } }
            .accessibilityIdentifier("reinventedPulse.window.replySend")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
    }
}
