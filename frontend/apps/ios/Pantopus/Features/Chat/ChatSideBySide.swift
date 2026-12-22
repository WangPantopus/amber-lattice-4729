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

    /// Whether the chats picked in this list open beside it: only the open one's row looks picked then.
    @Entry var chatOpensBesideList = false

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
    var emptyNote = "When you message someone, the chat opens here."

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
            Text(listIsEmpty ? emptyNote : "Choose a chat on the left to read it here.")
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
    /// stays in view and in use; elsewhere as the sheet it was (every phone, a narrow iPad window or split view
    /// column). `panel` is told which it is in, and stays there until it closes: a window that gets too narrow for
    /// both shows the panel over the screen, with what is typed in it.
    ///
    /// Put it on a screen, inside its reading column. Closed, the screen is laid out as if there were no panel. The
    /// panel is part of the screen, so a stack of its own would sit inside the screen's: what it opens goes in a sheet
    /// or a cover. `onSheetDismiss` runs once the sheet has gone, for what can only open then; a panel lies over
    /// nothing, so it isn't called for one.
    ///
    /// With `popoverBelow`, for a few rows with nothing to type: on a big screen where the two have less than that width
    /// together, `panel` is a popover at the button marked `opensPanelHere()` in place of the sheet, also when the
    /// window gets too narrow for the open panel.
    func panelBesideOrSheet(
        isPresented: Binding<Bool>,
        idealWidth: CGFloat,
        popoverBelow: CGFloat? = nil,
        onSheetDismiss: @escaping () -> Void = {},
        @ViewBuilder panel: @escaping (_ inPanel: Bool) -> some View
    ) -> some View {
        modifier(
            PanelBesideOrSheet(
                isPresented: isPresented,
                idealWidth: idealWidth,
                popoverBelow: popoverBelow,
                onSheetDismiss: onSheetDismiss,
                panel: panel
            )
        )
    }

    /// The button that opens the screen's panel (`panelBesideOrSheet(popoverBelow:)`): the popover points at it.
    func opensPanelHere() -> some View {
        modifier(OpensPanelHere())
    }
}

/// A screen's panel while it is a popover at its button.
private struct PanelPopover {
    let isPresented: Binding<Bool>
    let content: @MainActor () -> AnyView
}

private struct OpensPanelHere: ViewModifier {
    @Environment(\.panelPopover) private var popover

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.popover(isPresented: popover?.isPresented ?? .constant(false), arrowEdge: .top) { popover?.content() }
        } else {
            content
        }
    }
}

extension EnvironmentValues {
    /// Set in what a panel shows beside or over its screen (`panelBesideOrSheet`), not in a sheet.
    @Entry var isInPanel = false
}

private extension EnvironmentValues {
    /// How far a panel runs on before its content: over the open Duo's fold, which the content stays clear of.
    @Entry var panelEdge: CGFloat = 0
    /// The panel of the screen around this view, where it opens as a popover.
    @Entry var panelPopover: PanelPopover?
}

extension View {
    /// Put it on a line, or on a band's colour, that crosses the content: in a panel it starts at the panel's edge, over
    /// the open Duo's fold, instead of at the content's.
    func startsAtPanelEdge() -> some View {
        modifier(StartsAtPanelEdge())
    }

    /// Put it on a panel's title. VoiceOver goes to a sheet by itself when it opens, and stays on the screen when a
    /// panel does: the title takes it there, once.
    func titlesPanel() -> some View {
        modifier(TitlesPanel())
    }
}

private struct StartsAtPanelEdge: ViewModifier {
    @Environment(\.panelEdge) private var edge

    func body(content: Content) -> some View {
        content.padding(.leading, -edge)
    }
}

private struct TitlesPanel: ViewModifier {
    @Environment(\.isInPanel) private var isInPanel
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @AccessibilityFocusState private var isFocused: Bool
    /// Not again on the way back from a page that covered the panel.
    @State private var hasOpened = false

    func body(content: Content) -> some View {
        content
            .accessibilityFocused($isFocused)
            .task {
                guard isInPanel, !hasOpened else { return }
                hasOpened = true
                // The panel has slid in by then.
                guard voiceOverEnabled, await (try? Task.sleep(for: .milliseconds(400))) != nil else { return }
                isFocused = true
            }
    }
}

private struct PanelBesideOrSheet<Panel: View>: ViewModifier {
    @Binding var isPresented: Bool
    let idealWidth: CGFloat
    let popoverBelow: CGFloat?
    let onSheetDismiss: () -> Void
    let panel: (Bool) -> Panel

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.modifier(
                PanelBeside(
                    isPresented: $isPresented,
                    idealWidth: idealWidth,
                    popoverBelow: popoverBelow,
                    onSheetDismiss: onSheetDismiss,
                    panel: panel
                )
            )
        } else {
            content.sheet(isPresented: $isPresented, onDismiss: onSheetDismiss) { panel(false) }
        }
    }
}

/// How wide a screen is with the reading column's margins around it.
private struct PanelReach: Equatable {
    var width: CGFloat = 0
    /// Whether the screen is what the column holds. A screen in a sheet or a card has the environment of the screen
    /// under it, but not its column.
    var fillsColumn = false
}

/// The panel on an iPad or an iPhone Duo. A column of our own, never `.inspector`: SwiftUI hands an inspector's binding
/// to the app's commands, and a binding made in a view's body is a new one each time, so the screen was laid out again
/// without end and the app froze, with the panel closed (Today on an iPad, 2026-12-21).
private struct PanelBeside<Panel: View>: ViewModifier {
    @Binding var isPresented: Bool
    let idealWidth: CGFloat
    let popoverBelow: CGFloat?
    let onSheetDismiss: () -> Void
    let panel: (Bool) -> Panel

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.readableColumnInsets) private var column
    @Environment(\.readableColumnWidth) private var readingWidth
    /// 0 wide until it is known.
    @State private var reach = PanelReach()
    /// The Duo's fold where it runs down that width.
    @State private var hinge: PlaceHinge?
    /// Where the open panel opened: beside the screen or in a sheet. Nil while it is closed.
    @State private var openedBeside: Bool?

    private var fillsColumn: Bool {
        reach.fillsColumn && column.space.width > 0
    }

    /// The margins the reading column leaves beside this screen.
    private var margins: ReadableColumnInsets {
        fillsColumn ? column : .zero
    }

    /// The width the screen and the panel share: the window's, a split view column's or a sheet's. In the reading column
    /// it is the column's own, which is new in the same pass as the margins when a window is resized; `reach` comes a
    /// pass later.
    private var room: CGFloat {
        fillsColumn ? column.space.width : max(0, reach.width - column.leading - column.trailing)
    }

    /// The narrowest iPhone's width (375 pt) stays beside the panel. One column at the accessibility text sizes.
    private var fits: Bool {
        !dynamicTypeSize.isAccessibilitySize
            && SideBySideColumnWidth(min: idealWidth, ideal: idealWidth, max: idealWidth).fitsBeside(in: room)
    }

    /// Off the panel's place it is a popover at its button: not on the closed Duo, and not at the accessibility text
    /// sizes, which need a sheet's room.
    private var popsOver: Bool {
        popoverBelow != nil && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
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
        // It opens once the room is known, and stays until it is closed: no resize closes it.
        let isOpen = isPresented && (openedBeside != nil || room > 0)
        let isBeside = isOpen && (openedBeside ?? (fits && room >= popoverBelow ?? 0)) && (fits || !popsOver)
        // Both in view; else the open panel lies over the screen.
        let splits = isBeside && fits
        let (edges, margins) = (edges, margins)
        // The reading column gives the two its margins; what it still holds counts toward the panel.
        let width = room - margins.leading - margins.trailing
        let taken = splits ? min(width, max(0, room - edges.screen - margins.trailing)) : 0
        let inset = splits && fillsColumn ? max(0, ((width - taken - readingWidth) / 2).rounded(.down)) : 0
        let edge = splits ? edges.panel - edges.screen : 0
        content
            .safeAreaPadding(.horizontal, inset)
            .environment(\.readableColumnInsets, splits && fillsColumn ? besidePanel(inset: inset, taken: taken) : column)
            .environment(\.panelPopover, popsOver ? popover(isShown: isOpen && !isBeside) : nil)
            .padding(.trailing, taken)
            // As wide as it is given, not as it needs: a page that needs more than the panel leaves it would widen
            // `reach`, and the panel would cover the screen or give way to a sheet instead of opening beside it.
            .frame(minWidth: 0, maxWidth: .infinity, alignment: splits ? .leading : .center)
            .background(splits ? Theme.Color.appBg : Color.clear)
            .background {
                let space = column.space.width
                Color.clear
                    .onGeometryChange(for: PanelReach.self) {
                        PanelReach(width: $0.size.width, fillsColumn: space > 0 && abs(space - $0.size.width) < 1)
                    } action: { reach = $0 }
                    .readsPlaceHinge($hinge)
                    .padding(.leading, -column.leading)
                    .padding(.trailing, -column.trailing)
                    .readableColumnWidens(from: splits && fillsColumn ? 0 : .infinity)
            }
            .overlay(alignment: .trailing) {
                ZStack {
                    if isBeside {
                        panel(true)
                            .environment(\.isInPanel, true)
                            .environment(\.panelEdge, edge)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .padding(.leading, edge)
                            .background(Theme.Color.appSurface)
                            .overlay(alignment: .leading) {
                                Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
                            }
                            .frame(width: splits ? room - edges.screen : room)
                            .panelLeavesScreenColumn()
                            .environment(\.readableColumnWidth, .infinity)
                            // Over the screen, a swipe from the edge would take the screen away with the panel on it.
                            .swipeBackDisabled(!splits)
                            .accessibilityElement(children: .contain)
                            .accessibilityAddTraits(splits ? [] : .isModal)
                            .accessibilityAction(.escape) { isPresented = false }
                            .transition(.move(edge: .trailing))
                    }
                }
                // At the end of the room, past the margin the reading column still holds.
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                .padding(.trailing, -margins.trailing)
                .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: isBeside)
            }
            .sheet(
                isPresented: Binding(get: { isOpen && !isBeside && !popsOver }, set: { if !$0, !popsOver { isPresented = false } }),
                onDismiss: onSheetDismiss
            ) {
                panel(false).sheetLeavesScreenColumn()
            }
            .onChange(of: isOpen, initial: true) { _, isOpen in openedBeside = isOpen ? isBeside : nil }
    }

    /// The panel as a popover, as wide as it is beside the screen and as tall as what is in it. An iPad window as narrow
    /// as a phone shows it as a sheet.
    private func popover(isShown: Bool) -> PanelPopover {
        // Folding the Duo moves the open panel over to the sheet, which leaves it open.
        PanelPopover(isPresented: Binding(get: { isShown }, set: { if !$0, popsOver { isPresented = false } })) {
            AnyView(
                panel(false)
                    .frame(idealWidth: idealWidth)
                    .sheetLeavesScreenColumn()
                    .presentationBackground(Theme.Color.appSurface)
            )
        }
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
