//
//  ChatSideBySide.swift
//  Pantopus
//
//  What the chat screens change when the list and a conversation sit side
//  by side on a wide screen (the iPhone Duo open; `InboxSplitView`): the
//  open conversation's row is tinted, its header leaves Back out (the list
//  is the way back), and the conversation column waits with a note until a
//  chat is picked. Phones never set these, so nothing changes there.
//

import SwiftUI

private struct SelectedConversationRowIdKey: EnvironmentKey {
    static var defaultValue: String? {
        nil
    }
}

private struct ChatConversationShowsBackKey: EnvironmentKey {
    static var defaultValue: Bool {
        true
    }
}

extension EnvironmentValues {
    /// The list row of the conversation open beside the list, tinted as selected; nil while the list stands alone.
    var selectedConversationRowId: String? {
        get { self[SelectedConversationRowIdKey.self] }
        set { self[SelectedConversationRowIdKey.self] = newValue }
    }

    /// Whether a conversation's header shows Back. Not where the conversation is the first screen of its column
    /// beside the list.
    var chatConversationShowsBack: Bool {
        get { self[ChatConversationShowsBackKey.self] }
        set { self[ChatConversationShowsBackKey.self] = newValue }
    }
}

/// The conversation column before a chat is picked. It never opens one by itself: opening a conversation marks it
/// read. With no conversations yet, the list beside it shows the empty state and New message.
struct ChatConversationPlaceholder: View {
    let listIsEmpty: Bool

    var body: some View {
        VStack(spacing: 14) {
            Icon(.messageSquareText, size: 30, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            if !listIsEmpty {
                Text("Pick a conversation")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
            Text(listIsEmpty ? "When you message someone, the chat opens here." : "Choose a chat on the left to read it here.")
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
        }
        .padding(Spacing.s5)
        // Half folded, beside the fold rather than on it.
        .centeredClearOfFold()
        .background(Theme.Color.appSurface)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatConversationPlaceholder")
    }
}

// MARK: - A panel beside the screen, where there is room

extension View {
    /// Presents `panel` while `isPresented` is true: as a panel on the trailing side of this view (an inspector)
    /// where this view is regular width and keeps at least a phone's width beside a panel `idealWidth` wide (an iPad
    /// window, the open iPhone Duo held sideways), so the screen stays in view and in use; elsewhere as the sheet it
    /// was (every phone, a narrow iPad window, a conversation beside the chat list). Which one is decided while it is
    /// closed, so it is already right in the pass that opens it, and kept while it is open. `panel` is told which it is
    /// in.
    func panelBesideOrSheet(
        isPresented: Binding<Bool>,
        idealWidth: CGFloat,
        @ViewBuilder panel: @escaping (_ inPanel: Bool) -> some View
    ) -> some View {
        modifier(PanelBesideOrSheet(isPresented: isPresented, idealWidth: idealWidth, panel: panel))
    }
}

private struct PanelBesideOrSheet<Panel: View>: ViewModifier {
    @Binding var isPresented: Bool
    let idealWidth: CGFloat
    let panel: (Bool) -> Panel

    @Environment(\.horizontalSizeClass) private var widthClass
    /// This view's width before the panel takes its share.
    @State private var width: CGFloat = 0
    @State private var asPanel = false

    /// Regular width (where `.inspector` is a column at all) with a phone's width left beside the panel: the rule a
    /// column beside the chat list uses (`SideBySideColumnWidth.fitsBeside(in:)`).
    private var fits: Bool {
        widthClass == .regular
            && SideBySideColumnWidth(min: idealWidth, ideal: idealWidth, max: idealWidth).fitsBeside(in: width)
    }

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .inspector(isPresented: Binding(get: { isPresented && asPanel }, set: { if !$0 { isPresented = false } })) {
                panel(true)
            }
            .sheet(isPresented: Binding(get: { isPresented && !asPanel }, set: { if !$0 { isPresented = false } })) {
                panel(false)
            }
            // Decided while closed, so the pass that opens it already asks for the right one; frozen while open.
            .onChange(of: width, initial: true) { _, _ in
                if !isPresented { asPanel = fits }
            }
            .onChange(of: widthClass) { _, _ in
                if !isPresented { asPanel = fits }
            }
            // Closed where it was frozen (the window went narrow while the panel was open): decide again for the next
            // open, so it is the sheet that fits now, not the one from before.
            .onChange(of: isPresented) { _, shown in
                if !shown { asPanel = fits }
            }
    }
}
