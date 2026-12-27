//
//  BusinessInboxReplySheet.swift
//  Pantopus
//
//  "Reply as business" on a Mentions row (Wave B): the words, one optional action under them, and Post. A refusal
//  shows over the actions and keeps what was written.
//

import SwiftUI

struct BusinessInboxReplySheet: View {
    let viewModel: BusinessInboxViewModel
    let mention: BusinessInboxMention

    @State private var draft = ""
    @State private var attachment: BusinessReplyAttachmentRequest?
    @State private var error: String?
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss

    private static let limit = 600

    init(viewModel: BusinessInboxViewModel, mention: BusinessInboxMention) {
        self.viewModel = viewModel
        self.mention = mention
        _draft = State(initialValue: viewModel.unsentReplies[mention.id] ?? "")
    }

    private var canSend: Bool {
        !isSending && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            // Scrolls when there's less room than it takes (the keyboard up, large text); Post stays in reach.
            ScrollView {
                fields
                    .padding(Spacing.s4)
                    .padding(.top, Spacing.s2)
            }
            .scrollBounceBehavior(.basedOnSize)
            submit
                .padBottomActionWidth()
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
        }
        .background(Theme.Color.appBg)
        .interactiveDismissDisabled(isSending)
        .onChange(of: draft) { _, words in
            if WideLayout.mayBeBigScreen { viewModel.unsentReplies[mention.id] = words }
        }
        .sendsOnCommandReturn("Post business reply", enabled: canSend, isSending: isSending, perform: send)
        .closesOnEscape("Close", enabled: !isSending) { dismiss() }
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack {
                Text("Reply as business")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Text("\(draft.count)/\(Self.limit)")
                    .font(.system(size: 12))
                    .foregroundStyle(draft.count > Self.limit ? Theme.Color.error : Theme.Color.appTextMuted)
            }
            Text("\(mention.authorName): \(mention.body)")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                // A big screen has room for nearly every post whole.
                .lineLimit(WideLayout.isBigScreen ? 12 : 3)
            TextField("Write a helpful reply", text: $draft, axis: .vertical)
                .lineLimit(3...6)
                .font(.system(size: 15))
                .padding(12)
                .typesInFieldOnTap()
                .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.md).stroke(Theme.Color.appBorder, lineWidth: 1))
                .accessibilityIdentifier("businessInbox.replyDraft")
            if let error {
                Text(error)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("businessInbox.replyError")
            }
            Text("Attach an action (optional)")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            actions
        }
    }

    private var actions: some View {
        // In lines on a big screen, all in view; one that slides on a phone.
        BizChipRow(spacing: WideLayout.isBigScreen ? Spacing.s2 : 6) {
            pill("No link", nil)
            pill("Message for a quote", BusinessReplyAttachmentRequest(type: "message_quote"))
            pill("Business page", BusinessReplyAttachmentRequest(type: "business_page"))
            ForEach((viewModel.attachmentChoices?.catalogItems ?? []).prefix(6)) { item in
                pill(item.label, BusinessReplyAttachmentRequest(type: "catalog_item", id: item.id))
            }
            ForEach((viewModel.attachmentChoices?.plans ?? []).prefix(4)) { plan in
                pill(plan.title, BusinessReplyAttachmentRequest(type: "plan", planId: plan.planId))
            }
            ForEach((viewModel.attachmentChoices?.bookingLinks ?? []).prefix(4)) { booking in
                pill(booking.name, BusinessReplyAttachmentRequest(type: "booking_link", eventTypeId: booking.eventTypeId))
            }
        }
        // Picking one while writing leaves the keyboard up.
        .keepsKeyboardOnTap()
    }

    private var submit: some View {
        Button(action: send) {
            Text(isSending ? "Sending…" : "Post business reply")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(Capsule().fill(Theme.Color.businessSolid))
                .opacity(canSend ? 1 : 0.5)
                .pointerLift(cornerRadius: Radii.pill)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityIdentifier("businessInbox.replySubmit")
    }

    private func send() {
        Keyboard.close()
        Task {
            isSending = true
            error = await viewModel.submitBusinessReply(postId: mention.id, text: draft, attachment: attachment)
            isSending = false
            guard error == nil else { return }
            viewModel.unsentReplies[mention.id] = nil
            dismiss()
        }
    }

    private func pill(_ title: String, _ value: BusinessReplyAttachmentRequest?) -> some View {
        let selected = attachment == value
        return Button { attachment = value } label: {
            Text(title)
                .font(.system(size: 12, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? Theme.Color.business : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(height: 32)
                .background(Capsule().fill(selected ? Theme.Color.businessBg : Theme.Color.appSurface))
                .overlay(Capsule().stroke(selected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
                .contentShape(Capsule())
                .hitAreaOnBigScreens(vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}
