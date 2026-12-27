//
//  MessagePreviewView.swift
//  Pantopus
//
//  Stream I16 — H7 Message Preview (sheet). Shows the rendered message per
//  channel before saving, with all variables resolved to sample data. A channel
//  tab strip (Push / Email / In-app / SMS) swaps a realistic device mock over a
//  soft stage. There is no send-test endpoint, so no send action is offered.
//  Reachable inline from an editor (draft) or by route from a saved template id.
//

import SwiftUI

struct MessagePreviewView: View {
    @State private var model: MessagePreviewViewModel
    let onClose: () -> Void

    /// Channel tab order per the design (Push first).
    private let order: [WorkflowChannel] = [.push, .email, .inApp, .sms]
    /// The preview's width, for whether every channel fits side by side (`showsEveryChannel`).
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// Inline draft from an editor.
    init(
        owner: SchedulingOwner,
        subject: String?,
        body: String,
        channel: WorkflowChannel,
        onClose: @escaping () -> Void,
        client: SchedulingClient = .shared
    ) {
        _model = State(wrappedValue: MessagePreviewViewModel(
            owner: owner,
            source: .draft(subject: subject, body: body, channel: channel),
            client: client
        ))
        self.onClose = onClose
    }

    /// Saved template by id (routed entry).
    init(
        owner: SchedulingOwner,
        templateId: String,
        onClose: @escaping () -> Void,
        client: SchedulingClient = .shared
    ) {
        _model = State(wrappedValue: MessagePreviewViewModel(owner: owner, source: .template(id: templateId), client: client))
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            AutoSheetHeader(title: "Preview", onClose: onClose)
            content
        }
        // Here rather than on the loaded page: the width is known before the message is, so an iPad opens on every
        // channel instead of on the tabs first.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(Theme.Color.appBg)
        .task { await model.load() }
        .accessibilityIdentifier("scheduling.templates.preview")
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            if showsEveryChannel {
                loadingChannels
            } else {
                ProgressView().tint(model.accent).centeredClearOfFold()
            }
        case .loaded:
            loadedBody
        case let .error(message):
            AutoErrorView(headline: "Couldn't load message", message: message) { Task { await model.load() } }
        }
    }

    /// Where the preview holds two phone-wide columns (a page-sized sheet on an iPad), every channel shows at once,
    /// two by two with its name, instead of one at a time behind the tabs.
    private var showsEveryChannel: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    private var loadedBody: some View {
        VStack(spacing: Spacing.s0) {
            if !showsEveryChannel {
                AutoUnderlineTabs(
                    tabs: order.map(\.label),
                    selectedIndex: order.firstIndex(of: model.activeChannel) ?? 0,
                    accent: model.accent
                ) { model.activeChannel = order[$0] }
            }
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    if showsEveryChannel { everyChannel } else { stage(model.activeChannel) }
                    Color.clear.frame(height: Spacing.s2)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s4)
            }
            footer
        }
    }

    /// While the message loads, the channels' names over gray boxes, where every channel is about to stand.
    private var loadingChannels: some View {
        ScrollView {
            WideColumns {
                ForEach(Array(order.enumerated()), id: \.element) { index, channel in
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        AutoOverline(text: channel.label)
                        Shimmer(height: channel == .email ? 200 : 112, cornerRadius: Radii.xl)
                    }
                    .schedulingSection(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the preview")
    }

    /// Every channel's mock with its name, two by two.
    private var everyChannel: some View {
        WideColumns {
            ForEach(Array(order.enumerated()), id: \.element) { index, channel in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    AutoOverline(text: channel.label)
                    stage(channel)
                }
                .schedulingSection(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
            }
        }
    }

    private func stage(_ channel: WorkflowChannel) -> some View {
        MessageMock(
            channel: channel,
            subject: model.filledSubject,
            message: model.filledBody,
            accent: model.accent,
            accentBg: model.accentBg
        )
    }

    private var footer: some View {
        AutoSheetFooter {
            HStack(spacing: Spacing.s2) {
                AutoGhostButton(title: "Edit") { onClose() }
                AutoPrimaryButton(title: "Looks good", icon: .check) { onClose() }
            }
        }
    }
}
