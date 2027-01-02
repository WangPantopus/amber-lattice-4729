//
//  ChatComposer.swift
//  Pantopus
//
//  What a message is written in: the + button, the text box and Send, with the
//  reply or edit it is for above it.
//

import GameController
import SwiftUI

/// Reads the composer's text where it is typed, so a keystroke re-renders the
/// composer instead of the whole conversation, timeline included.
struct ChatComposerReader<Content: View>: View {
    let viewModel: ChatConversationViewModel
    @ViewBuilder let content: (Binding<String>, Bool) -> Content

    var body: some View {
        content(
            Binding(get: { viewModel.composerText }, set: { viewModel.updateComposerFromField($0) }),
            viewModel.canSend
        )
    }
}

struct ChatComposer<AttachActions: View>: View {
    @Binding var text: String
    let placeholder: String
    let canSend: Bool
    let showsSendCost: Bool
    let isLockedAction: Bool
    /// A15.3 — while the AI reply stream is in flight the send disc
    /// becomes a stop button wired to `onStop`.
    var isStreaming = false
    /// Asked inside a business, the assistant reads no photos or files: no + there.
    var takesFiles = true
    let onAttach: @MainActor () -> Void
    /// The attach choices, shown from the + button: on iOS 26 and later a
    /// popover, which points at the view it's shown from.
    @Binding var isAttachMenuPresented: Bool
    @ViewBuilder let attachActions: () -> AttachActions
    let onEmoji: @MainActor () -> Void
    var isEmojiPickerPresented = false
    var composerFocused: FocusState<Bool>.Binding
    let onSend: @MainActor () -> Void
    var onStop: @MainActor () -> Void = {}
    /// The keyboard's Send, held only weakly by the field's `.onSubmit`.
    @State private var returnKey = ChatComposerReturnKey()
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        // A15 `.composer` — [+ disc] → [input pill with trailing smile]
        // → [send/stop disc].
        HStack(alignment: .bottom, spacing: Spacing.s2) {
            if takesFiles {
                Button(action: onAttach) {
                    Icon(.plus, size: 19, strokeWidth: 2, color: Theme.Color.appTextStrong)
                        .frame(width: 36, height: 36)
                        .background(Theme.Color.appSurfaceSunken, in: Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Attach")
                .accessibilityIdentifier("chatComposerAttach")
                .confirmationDialog("Attach", isPresented: $isAttachMenuPresented, titleVisibility: .visible, actions: attachActions)
            }

            // Input pill — smile lives INSIDE the pill on the right.
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .focused(composerFocused)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1...4)
                    .submitLabel(.send)
                    .onSubmit { [weak returnKey] in returnKey?.submit() }
                    .onChange(of: canSend, initial: true) { _, isEnabled in
                        returnKey.send = isEnabled ? onSend : {}
                    }
                    .onAppear { [composerFocused] in
                        returnKey.keepTyping = { composerFocused.wrappedValue = true }
                    }
                    // A multi-line field exposes no name of its own; VoiceOver
                    // read just "text field".
                    .accessibilityLabel("Message")
                Button(action: onEmoji) {
                    Icon(isEmojiPickerPresented ? .keyboard : .smile, size: 17, color: Theme.Color.appTextMuted)
                        .frame(width: 24, height: 20)
                        .pointerHighlightsIcon(reach: 6)
                        .hitArea(horizontal: 10, vertical: 12)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isEmojiPickerPresented ? "Keyboard" : "Emoji")
                .accessibilityIdentifier("chatComposerEmoji")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(minHeight: 36)
            .typesInFieldOnTap(composerFocused)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))

            if isStreaming {
                stopButton
            } else {
                sendButton
            }
        }
        .padding(.horizontal, 10)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s4)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .sendsOnCommandReturn(enabled: canSend && !isStreaming && takesCommandReturn, perform: onSend)
    }

    /// Not while another box is typed in: beside a post, the reply's is up with the Ask panel's, and either may have words.
    private var takesCommandReturn: Bool {
        composerFocused.wrappedValue || !TextEditingState.shared.isEditing(in: sceneID)
    }

    private var sendButton: some View {
        Button(action: onSend) {
            ZStack(alignment: .topTrailing) {
                Icon(
                    isLockedAction ? .lock : .arrowUp,
                    size: 18,
                    strokeWidth: 2.5,
                    color: canSend ? Theme.Color.appTextInverse : Theme.Color.appTextMuted
                )
                .frame(width: 36, height: 36)
                .background(sendBackground, in: Circle())
                // A15 `--shadow-primary` on the active send disc.
                .shadow(
                    color: canSend && !isLockedAction ? Theme.Color.primary600.opacity(0.18) : .clear,
                    radius: 8,
                    y: 3
                )
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44)
                if showsSendCost && canSend {
                    Text("-1")
                        .font(.system(size: 9, weight: .heavy))
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(Theme.Color.appSurface)
                        .overlay(Capsule().stroke(Theme.Color.primary600, lineWidth: 1))
                        .clipShape(Capsule())
                        .offset(x: 7, y: -6)
                }
            }
            // The 44 pt frame only counts as tappable with a content shape (the disc alone is 36 pt).
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityLabel("Send")
        .accessibilityIdentifier("chatComposerSend")
    }

    /// A15.3 `.composer .stop` — white disc, 1.5px error ring, filled
    /// error square. Cancels the in-flight AI stream.
    private var stopButton: some View {
        Button(action: onStop) {
            ZStack {
                Circle()
                    .fill(Theme.Color.appSurface)
                    .frame(width: 36, height: 36)
                Circle()
                    .stroke(Theme.Color.error, lineWidth: 1.5)
                    .frame(width: 36, height: 36)
                RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                    .fill(Theme.Color.errorSolid)
                    .frame(width: 11, height: 11)
            }
            .pointerLift(cornerRadius: Radii.pill)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Stop generating")
        .accessibilityIdentifier("chatComposerStop")
    }

    private var sendBackground: Color {
        guard canSend else { return Theme.Color.appSurfaceSunken }
        return isLockedAction ? Theme.Color.warningSolid : Theme.Color.primarySolid
    }
}

/// What the keyboard's Send does in the composer. SwiftUI keeps `.onSubmit`'s
/// action in the field's environment, which UIKit keeps after the thread
/// closes (see `chatAIActions`), so the action holds this box weakly instead
/// of the composer's closures and, through them, the view-model.
@MainActor
final class ChatComposerReturnKey {
    var send: @MainActor () -> Void = {}
    /// Puts the cursor back in the message box.
    var keepTyping: @MainActor () -> Void = {}

    /// Return sends. The field then lets the cursor go; on an iPad, or with a hardware keyboard attached, the box takes
    /// it back right after so the next message types at once, as in Messages. An iPhone's on-screen keyboard closes
    /// after Send, as it always has.
    func submit() {
        send()
        guard WideLayout.isPad || GCKeyboard.coalesced != nil else { return }
        // After the field has let the cursor go (and focus reads false), or setting it again changes nothing.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.keepTyping() }
    }
}

struct ChatComposerContextBanner: View {
    enum Style {
        case reply, edit
    }

    let title: String
    let subtitle: String
    let style: Style
    let onCancel: @MainActor () -> Void

    private var accent: Color {
        style == .reply ? Theme.Color.primary600 : Theme.Color.success
    }

    private var barBackground: Color {
        style == .reply ? Theme.Color.primary50 : Theme.Color.successBg
    }

    var body: some View {
        HStack(spacing: Spacing.s2) {
            // RN reply/edit bars: tinted bar with a 3pt accent stripe.
            RoundedRectangle(cornerRadius: 2)
                .fill(accent)
                .frame(width: 3, height: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(accent)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onCancel) {
                Icon(.x, size: 14, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .accessibilityLabel("Cancel message action")
        }
        .padding(.leading, Spacing.s3)
        .padding(.trailing, Spacing.s1)
        .frame(height: 50)
        // Into the reading column's margins too, as the message box under it.
        .background { barBackground.ignoresSafeArea(edges: .horizontal).startsAtPanelEdge() }
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .accessibilityIdentifier("chatComposerContext")
    }
}

struct ChatTopicStrip: View {
    let topics: [ChatConversationTopic]
    let selectedTopicId: String?
    let onSelect: @MainActor (String?) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                topicButton(id: nil, title: "All", icon: .messageCircle)
                ForEach(topics) { topic in
                    topicButton(id: topic.id, title: topic.title, icon: icon(for: topic.topicType))
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
        }
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("chatTopicStrip")
    }

    private func topicButton(id: String?, title: String, icon: PantopusIcon) -> some View {
        let selected = selectedTopicId == id || (id == nil && selectedTopicId == nil)
        return Button { onSelect(id) } label: {
            HStack(spacing: 4) {
                Icon(icon, size: 12, strokeWidth: 2.4, color: selected ? Theme.Color.primary600 : Theme.Color.appTextSecondary)
                Text(title)
                    .font(.system(size: 12, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(height: 30)
            .background(selected ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
            // RN: only the active chip carries a border (primary200).
            .overlay {
                if selected {
                    Capsule().stroke(Theme.Color.primary200, lineWidth: 1)
                }
            }
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.pill)
    }

    private func icon(for type: String) -> PantopusIcon {
        switch type {
        case "task": .briefcase
        case "listing": .tag
        case "home": .home
        case "business": .building2
        default: .messageCircle
        }
    }
}
