//
//  MomentRepliesSheet.swift
//  Pantopus
//
//  The replies everyone who sees a Moment can read ("Pulse, reinvented" phase 3; CONTRACT 8a), over the viewer: oldest
//  first, a page of 30 at a time, each with Remove (its writer and the Moment's author) and Report (Pulse's reasons),
//  and a box to add one while the Moment takes them. Opened from `MomentRepliesChip`, only while the switch is on.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class MomentRepliesModel {
    let momentId: String
    /// How many replies its Moment answered when the sheet opened.
    @ObservationIgnored var answered: Int?
    /// Non-nil when the signed-in team manager may answer as the Business Moment's verified business.
    let businessAuthorId: String?
    let businessAuthorName: String?
    /// Who writes, and in which window: whose half-typed reply waits (`UnsentReplies`).
    let writer: UnsentReplies.Writer
    var replyAsBusiness = true
    private(set) var replies: [MomentReplyDTO] = []
    private(set) var loading = true
    private(set) var nextCursor: String?
    private(set) var reported: Set<String> = []
    /// The last read of the replies failed: the list says so, where it said "No replies yet." for a read that never came.
    private(set) var readFailed = false
    var error: String?
    var draft = "" {
        didSet { UnsentReplies.shared.typed(in: self) }
    }

    private(set) var sending = false
    private(set) var isReporting = false

    init(
        momentId: String,
        businessAuthorId: String? = nil,
        businessAuthorName: String? = nil,
        writer: UnsentReplies.Writer? = nil
    ) {
        self.momentId = momentId
        self.businessAuthorId = businessAuthorId
        self.businessAuthorName = businessAuthorName
        self.writer = writer ?? UnsentReplies.writer
    }

    func load() async {
        await read(cursor: nil)
    }

    func loadMore() async {
        guard let nextCursor else { return }
        await read(cursor: nextCursor)
    }

    private func read(cursor: String?) async {
        loading = true
        defer { loading = false }
        do {
            let page: MomentRepliesPageDTO = try await MomentsAPI.send(TogetherEndpoints.replies(momentId: momentId, cursor: cursor))
            replies = cursor == nil ? page.replies : replies + page.replies.filter { reply in !replies.contains { $0.id == reply.id } }
            nextCursor = page.nextCursor
            // Read after all: the words of the read that failed go with it.
            if readFailed { (readFailed, error) = (false, nil) }
        } catch {
            readFailed = true
            fail(error)
        }
    }

    func send() async {
        let words = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !sending else { return }
        sending = true
        error = nil
        defer { sending = false }
        do {
            let actingId = replyAsBusiness ? businessAuthorId : nil
            let created: MomentReplyCreatedDTO = try await MomentsAPI.send(
                TogetherEndpoints.addReply(momentId: momentId, text: words, actingAsBusinessId: actingId)
            )
            replies.append(created.reply)
            draft = ""
            bump(1)
        } catch {
            fail(error)
        }
    }

    func remove(_ reply: MomentReplyDTO) async {
        error = nil
        do {
            try await MomentsAPI.send(TogetherEndpoints.removeReply(momentId: momentId, replyId: reply.id))
            replies.removeAll { $0.id == reply.id }
            bump(-1)
        } catch {
            fail(error)
        }
    }

    func report(_ reply: MomentReplyDTO, reason: String) async {
        guard !isReporting else { return }
        isReporting = true
        defer { isReporting = false }
        error = nil
        do {
            try await MomentsAPI.send(TogetherEndpoints.reportReply(momentId: momentId, replyId: reply.id, reason: reason))
            reported.insert(reply.id)
        } catch {
            fail(error)
        }
    }

    func isReported(_ reply: MomentReplyDTO) -> Bool {
        reported.contains(reply.id)
    }

    /// The chip's count follows what the reader just did.
    private func bump(_ by: Int) {
        MomentRepliesPrompt.shared.bump(momentId, by: by, answered: answered ?? replies.count - by)
    }

    private func fail(_ failure: any Error) {
        error = MomentRepliesWords.failure(failure)
        // Turned off on the server (403 PULSE_REINVENTED_OFF): the switch is read again, and today's viewer comes back.
        Task { await PulseReinventedFlags.shared.recheck() }
    }
}

struct MomentRepliesSheet: View {
    let canReply: Bool
    @State private var model: MomentRepliesModel
    @State private var reporting: MomentReplyDTO?
    @Environment(\.dismiss) private var dismiss

    init(moment: MomentDTO, canReply: Bool) {
        self.canReply = canReply
        let bizId = moment.author.kind == .business && moment.viewerCount != nil
            ? (moment.business?.id ?? moment.author.id) : nil
        let bizName = bizId != nil ? moment.author.name : nil
        let replies = UnsentReplies.shared.replies(toMoment: moment.id, businessId: bizId, businessName: bizName)
        replies.answered = moment.together.replies?.count
        _model = State(initialValue: replies)
    }

    var body: some View {
        reportDialog(page, at: .screen)
    }

    private var page: some View {
        VStack(spacing: Spacing.s0) {
            header
            Divider()
            list
            Divider()
            footer
        }
        .background(Theme.Color.appBg)
        .task { await model.load() }
        // Typed on the closed Duo, a reply waits once the Duo has opened.
        .onChange(of: WideLayout.isBigScreen, initial: true) { _, isBig in
            if isBig { UnsentReplies.shared.typed(in: model) }
        }
        // On a phone a half-typed reply goes with the sheet; on a big screen it waits (`UnsentReplies`).
        .mailClosesOnEscape(dropsWords: model.isReporting || !WideLayout.isBigScreen && !model.draft.isEmpty) { dismiss() }
        // A report on its way keeps the replies: only they say when that failed.
        .interactiveDismissDisabled(model.isReporting)
        .accessibilityIdentifier("moments.replies")
    }

    /// The report reasons: over the sheet on phones, from the reply's own Report on a big screen.
    private func reportDialog(_ view: some View, at place: DialogPlace) -> some View {
        view.confirmationDialog(
            "Why are you reporting this reply?",
            isPresented: place.isPresented($reporting),
            titleVisibility: .visible,
            presenting: reporting
        ) { reply in
            ForEach(MomentsViewer.reportReasons, id: \.token) { reason in
                Button(reason.label) { Task { await model.report(reply, reason: reason.token) } }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Replies")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Everyone who sees this Moment can read them.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button { dismiss() } label: {
                Icon(.x, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.Color.appSurface))
                    .contentShape(Circle())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .disabled(model.isReporting)
            .accessibilityLabel("Close replies")
            .accessibilityIdentifier("moments.replies.close")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s5)
        .padding(.bottom, Spacing.s3)
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s4) {
                if model.replies.isEmpty {
                    Text(model.loading ? "Loading…" : model.readFailed ? "Couldn't load the replies." : "No replies yet.")
                        .font(.system(size: 15))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, Spacing.s5)
                    if model.readFailed, !model.loading {
                        Button("Try again") { Task { await model.load() } }
                            .font(.system(size: 15, weight: .semibold))
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("moments.replies.retry")
                    }
                }
                ForEach(model.replies) { reply in
                    row(reply)
                }
                if model.nextCursor != nil {
                    Button(model.loading ? "Loading…" : "Show more") { Task { await model.loadMore() } }
                        .font(.system(size: 15, weight: .semibold))
                        .disabled(model.loading)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("moments.replies.more")
                }
            }
            .padding(Spacing.s4)
        }
    }

    private func row(_ reply: MomentReplyDTO) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            if let author = reply.author {
                MomentAvatar(author: author, size: 36)
            } else {
                Circle().fill(Theme.Color.appSurface).frame(width: 36, height: 36)
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: Spacing.s2) {
                    Text(reply.author?.name.isEmpty == false ? reply.author?.name ?? "" : "Someone")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    if let author = reply.author, author.kind == .business, author.verified {
                        MomentVerifiedCheck(size: 13, border: 0)
                            .accessibilityLabel("Verified business")
                            .accessibilityHidden(false)
                    }
                    Text(MomentRepliesWords.ago(reply.at))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(reply.text)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                actions(reply)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.replies.reply")
    }

    private func actions(_ reply: MomentReplyDTO) -> some View {
        HStack(spacing: Spacing.s4) {
            if reply.canRemove {
                Button("Remove") { Task { await model.remove(reply) } }
                    .pointerHighlight(cornerRadius: Radii.md)
                    .accessibilityIdentifier("moments.replies.remove")
            }
            if !reply.mine {
                if model.isReported(reply) {
                    Text("Reported. We'll review it.")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    Button("Report") { reporting = reply }
                        .pointerHighlight(cornerRadius: Radii.md)
                        .accessibilityIdentifier("moments.replies.report")
                        .dialogsOpenHere { reportDialog($0, at: .button(reply.id)) }
                }
            }
        }
        .font(.system(size: 13.5, weight: .semibold))
        .foregroundStyle(Theme.Color.primaryTint)
        .buttonStyle(.plain)
        .padding(.top, 2)
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = model.error {
                Text(error)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.error)
                    .accessibilityIdentifier("moments.replies.error")
            }
            if canReply {
                if let bizName = model.businessAuthorName, !bizName.isEmpty {
                    Toggle(isOn: $model.replyAsBusiness) {
                        Text("Reply as \(bizName)")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.business)
                    }
                    .tint(Theme.Color.businessSolid)
                    .accessibilityIdentifier("moments.replies.asBusiness")
                }
                HStack(spacing: Spacing.s2) {
                    TextField("Reply for everyone who sees it", text: $model.draft, axis: .vertical)
                        .lineLimit(1...4)
                        .font(.system(size: 15))
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 10)
                        .typesInFieldOnTap()
                        .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.appSurface))
                        .onChange(of: model.draft) { _, words in
                            if words.count > 500 { model.draft = String(words.prefix(500)) }
                        }
                        .accessibilityIdentifier("moments.replies.field")
                    Button { Task { await model.send() } } label: {
                        Text(model.sending ? "Sending…" : "Send")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, Spacing.s4)
                            .frame(height: 40)
                            .background(Capsule().fill(Theme.Color.primarySolid))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .disabled(model.sending || model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .sendsOnCommandReturn(
                        enabled: !model.sending && !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ) { Task { await model.send() } }
                    .accessibilityIdentifier("moments.replies.send")
                }
            } else {
                Text("Replies are read-only now.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(Spacing.s4)
    }
}
