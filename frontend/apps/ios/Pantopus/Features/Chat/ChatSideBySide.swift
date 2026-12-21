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
    /// Presents `panel` while `isPresented` is true: in a column at the window's trailing edge, beside this screen,
    /// where both fit (an iPad window, the open iPhone Duo held sideways: one each side of its fold), so the screen
    /// stays in view and in use; elsewhere as the sheet it was (every phone, a narrow iPad window, a conversation
    /// beside the chat list). `panel` is told which it is in, and stays there until it closes: a window that gets too
    /// narrow for both shows the panel over the screen, with what is typed in it.
    ///
    /// Put it on a screen, inside its reading column. Closed, the screen is laid out as if there were no panel. The
    /// panel is part of the screen, so a stack of its own would sit inside the screen's: what it opens goes in a sheet
    /// or a cover.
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

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.modifier(PanelBeside(isPresented: $isPresented, idealWidth: idealWidth, panel: panel))
        } else {
            content.sheet(isPresented: $isPresented) { panel(false) }
        }
    }
}

/// The panel on an iPad or an iPhone Duo. A column of our own, never `.inspector`: SwiftUI hands an inspector's binding
/// to the app's commands, and a binding made in a view's body is a new one each time, so the screen was laid out again
/// without end and the app froze, with the panel closed (Today on an iPad, 2026-12-21).
private struct PanelBeside<Panel: View>: ViewModifier {
    @Binding var isPresented: Bool
    let idealWidth: CGFloat
    let panel: (Bool) -> Panel

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.readableColumnInsets) private var column
    @Environment(\.readableColumnWidth) private var readingWidth
    /// This screen's width and the margins of the reading column around it; 0 until it is known.
    @State private var reach: CGFloat = 0
    /// The Duo's fold where it runs down that width.
    @State private var hinge: PlaceHinge?
    /// Where the open panel opened: beside the screen or in a sheet. Nil while it is closed.
    @State private var openedBeside: Bool?

    /// Whether this screen is what the reading column holds. A screen in a sheet or a card has the environment of the
    /// screen under it, but not its column.
    private var fillsColumn: Bool {
        column.space.width > 0 && abs(column.space.width - reach) < 1
    }

    /// The margins the reading column leaves beside this screen.
    private var margins: ReadableColumnInsets {
        fillsColumn ? column : .zero
    }

    /// The width the screen and the panel share: the window's, a split view column's or a sheet's.
    private var room: CGFloat {
        fillsColumn ? reach : reach - column.leading - column.trailing
    }

    /// A phone's width stays beside the panel, as beside the chat list. One column at the accessibility text sizes.
    private var fits: Bool {
        !dynamicTypeSize.isAccessibilitySize
            && SideBySideColumnWidth(min: idealWidth, ideal: idealWidth, max: idealWidth).fitsBeside(in: room)
    }

    /// Where the screen ends and the panel's content starts, from the room's leading edge: each side of the Duo's fold,
    /// else `idealWidth` from the end.
    private var edges: (screen: CGFloat, panel: CGFloat) {
        let start = column.leading - margins.leading
        if let hinge, hinge.minX - start >= 320, room + start - hinge.maxX >= 320 {
            return (hinge.minX - start, hinge.maxX - start)
        }
        return (room - idealWidth, room - idealWidth)
    }

    func body(content: Content) -> some View {
        let isOpen = isPresented && room > 0
        let isBeside = isOpen && (openedBeside ?? fits)
        // Both in view; else the open panel lies over the screen.
        let splits = isBeside && fits
        let (edges, margins) = (edges, margins)
        // The reading column gives the two its margins; what it still holds counts toward the panel.
        let width = room - margins.leading - margins.trailing
        let taken = splits ? min(width, max(0, room - edges.screen - margins.trailing)) : 0
        let inset = splits && fillsColumn ? max(0, ((width - taken - readingWidth) / 2).rounded(.down)) : 0
        content
            .safeAreaPadding(.horizontal, inset)
            .environment(\.readableColumnInsets, splits && fillsColumn ? besidePanel(inset: inset, taken: taken) : column)
            .padding(.trailing, taken)
            .background(splits ? Theme.Color.appBg : Color.clear)
            .background {
                Color.clear
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { reach = $0 }
                    .readsPlaceHinge($hinge)
                    .padding(.leading, -column.leading)
                    .padding(.trailing, -column.trailing)
                    .readableColumnWidens(from: splits && fillsColumn ? 0 : .infinity)
            }
            .overlay(alignment: .trailing) {
                ZStack {
                    if isBeside {
                        panel(true)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .padding(.leading, splits ? edges.panel - edges.screen : 0)
                            .background(Theme.Color.appSurface)
                            .overlay(alignment: .leading) {
                                Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
                            }
                            .frame(width: splits ? room - edges.screen : room)
                            .sheetLeavesScreenColumn()
                            .environment(\.readableColumnWidth, .infinity)
                            .accessibilityElement(children: .contain)
                            .accessibilityAddTraits(splits ? [] : .isModal)
                            .transition(.move(edge: .trailing))
                    }
                }
                // At the end of the room, past the margin the reading column still holds.
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                .padding(.trailing, -margins.trailing)
                .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: isBeside)
            }
            .sheet(isPresented: Binding(get: { isOpen && !isBeside }, set: { if !$0 { isPresented = false } })) {
                panel(false)
            }
            .onChange(of: isOpen, initial: true) { _, isOpen in openedBeside = isOpen ? fits : nil }
    }

    /// The reading column as it is beside the panel, for the screen's own top bar, which spans the screen's part of the
    /// window.
    private func besidePanel(inset: CGFloat, taken: CGFloat) -> ReadableColumnInsets {
        var space = column.space
        space.size.width = edges.screen
        return ReadableColumnInsets(
            leading: column.leading + inset,
            trailing: edges.screen - room + column.trailing + taken + inset,
            space: space
        )
    }
}
