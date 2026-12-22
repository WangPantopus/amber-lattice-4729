//
//  MomentsStudioToolPanel.swift
//  Pantopus
//
//  The Studio's tools (the details drawer, Stamps and Play, Illuminate, Sound,
//  Loop, Blur, Trim) where the canvas sits whole beside its controls: the open
//  iPhone Duo held sideways and a wide iPad window (`MomentsStudioDuo`). There a
//  tool used to rise from the bottom as a sheet over the very picture it works
//  on; it opens instead as a panel over the controls' side of the screen, and
//  the picture stays in full view, to drag a dot or a stamp onto while the tool
//  is open (founder, 2026-12-20: big screens "not the same as iPhone simply").
//  Phones and the closed Duo keep the sheet exactly as it was.
//

import SwiftUI

extension View {
    /// A Studio tool: a dark sheet from the bottom with `detents` on phones, as before; where the canvas sits beside
    /// the Studio's controls, a panel over the controls' side. `closeButton` adds an X to the panel for a tool whose
    /// sheet was closed by a swipe down (one with its own Done passes false).
    func studioToolSheet(
        isPresented: Binding<Bool>,
        detents: Set<PresentationDetent> = [.medium, .large],
        closeButton: Bool = true,
        onDismiss: (() -> Void)? = nil,
        @ViewBuilder content: @escaping () -> some View
    ) -> some View {
        modifier(MomentsStudioToolSheet(
            isPresented: isPresented,
            detents: detents,
            closeButton: closeButton,
            onDismiss: onDismiss,
            panel: content
        ))
    }
}

private struct MomentsStudioToolSheet<Panel: View>: ViewModifier {
    @Binding var isPresented: Bool
    let detents: Set<PresentationDetent>
    let closeButton: Bool
    let onDismiss: (() -> Void)?
    let panel: () -> Panel
    @Environment(\.momentsDuoScreen) private var duo

    func body(content: Content) -> some View {
        let rect = MomentsStudioToolPanelRect.of(duo)
        content
            // A turn or a fold while it is open moves it between the sheet and the panel without closing the tool.
            .sheet(
                // A dismissal because the panel took over writes false here too: only a sheet closed as a sheet closes it.
                isPresented: Binding(get: { isPresented && rect == nil }, set: { if !$0, rect == nil { isPresented = false } }),
                onDismiss: { if !isPresented { onDismiss?() } },
                content: {
                    panel()
                        .modifier(MomentsStudioToolKeys { isPresented = false })
                        .presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
                        .presentationBackground { Theme.Color.appSurface.environment(\.colorScheme, .dark) }
                        .environment(\.colorScheme, .dark)
                }
            )
            .overlay {
                ZStack {
                    if isPresented, let rect {
                        MomentsStudioPanelFrame(rect: rect, closeButton: closeButton, onClose: { isPresented = false }, panel: panel)
                            .transition(.opacity.combined(with: .move(edge: .trailing)))
                    }
                }
                .animation(.easeOut(duration: 0.22), value: isPresented && rect != nil)
            }
            .onChange(of: isPresented) { was, now in
                if was, !now, rect != nil { onDismiss?() }
            }
    }
}

/// What is begun in a Studio tool and isn't on the picture yet, held by the composer's marking and not by the tool's own
/// view: opening the iPhone Duo or widening an iPad's window moves a tool from its sheet to the panel (and back), which
/// makes its view again, and holding the Duo upright puts the Post screen in the Studio's place.
@MainActor
struct MomentsStudioBegun {
    /// The item half made in the tray's Play maker.
    var play = MomentsStudioPlayDraft()
    /// Where Trim's and Loop's sliders stand; new each time the tool opens.
    var trim = MomentsStudioTrimPick()
    var loop = MomentsStudioLoopPick()
    /// Sound's and Illuminate's recorder, and what it was started for.
    var recorder = MomentsSoundRecorder()
    var recordingKind: MomentsSoundRecorder.Kind?
}

extension MomentsComposerModel {
    /// A tool closed (a swipe down included), or the Studio's screen went with one open: a recording in progress is let go,
    /// and the microphone with it. Never for a tool that only moved between its sheet and the panel.
    func studioToolClosed() {
        marking.begun.recorder.cancel()
        (marking.begun.recorder, marking.begun.recordingKind) = (MomentsSoundRecorder(), nil)
        // On a phone and the closed Duo an item half made in the tray goes too, as ever; on a big screen, where a tap beside
        // the tray closes it, the item waits there for the next time.
        if !WideLayout.isBigScreen { marking.begun.play = MomentsStudioPlayDraft() }
    }
}

/// Where a tool's panel goes, in the window's points: the controls' side of the screen, past the fold or the middle,
/// clear of the clock corner; nil where the Studio is the phone's (the tool is a sheet there).
enum MomentsStudioToolPanelRect {
    static func of(_ duo: MomentsDuoScreen) -> CGRect? {
        guard duo.pose.isWide, let fold = duo.divide, fold.minX > 120 else { return nil }
        let minX = fold.maxX + 7.5
        let maxX = duo.size.width - duo.insets.trailing - 8
        let top = max(duo.insets.top, duo.occludedBottom(from: minX, to: maxX), 12) + 8
        let bottom = duo.size.height - max(duo.insets.bottom, 12)
        guard maxX - minX > 280, bottom - top > 280 else { return nil }
        return CGRect(x: minX, y: top, width: maxX - minX, height: bottom - top)
    }
}

extension View {
    /// For a tool's view: whether its panel's X may close it now; false while closing would lose work (Sound while the
    /// voice's words are being heard), as the tool's sheet then can't be swiped away. The sheet ignores it.
    func studioPanelClosable(_ closable: Bool) -> some View {
        preference(key: MomentsStudioPanelClosableKey.self, value: closable)
    }

    /// For a tool's view: closing would lose what it holds and ask nothing (words typed into a form that isn't on the
    /// picture yet, a recording going on). Escape leaves the tool open then; its X and a swipe down close it as before.
    func studioToolHolds(_ holds: Bool) -> some View {
        preference(key: MomentsStudioToolHoldsKey.self, value: holds)
    }
}

private struct MomentsStudioPanelClosableKey: PreferenceKey {
    static let defaultValue = true

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value && nextValue()
    }
}

private struct MomentsStudioToolHoldsKey: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

/// An open tool's Escape, sheet or panel: it leaves a text box first, then closes the tool, as its X or Done does. It
/// rests while the tool can't be closed, and while closing would lose something (`studioToolHolds`).
private struct MomentsStudioToolKeys: ViewModifier {
    let close: () -> Void
    @State private var closable = true
    @State private var holds = false

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(MomentsStudioPanelClosableKey.self) { closable = $0 }
            .onPreferenceChange(MomentsStudioToolHoldsKey.self) { holds = $0 }
            .mailClosesOnEscape(dropsWords: holds || !closable) { close() }
    }
}

/// The panel: the tool's own view in a dark rounded card at `rect`, with an X where the tool has no Done of its own.
private struct MomentsStudioPanelFrame<Panel: View>: View {
    let rect: CGRect
    let closeButton: Bool
    let onClose: () -> Void
    @ViewBuilder let panel: () -> Panel
    @State private var closable = true

    var body: some View {
        GeometryReader { proxy in
            // Placed in the window's points wherever the modifier sits (the bar's Trim is inside the controls).
            let origin = proxy.frame(in: .global).origin
            VStack(spacing: 0) {
                if closeButton {
                    HStack {
                        Spacer(minLength: 0)
                        Button(action: onClose) {
                            Icon(.x, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                                .pointerHighlight(cornerRadius: Radii.md)
                        }
                        .buttonStyle(.plain)
                        .disabled(!closable)
                        .opacity(closable ? 1 : 0.35)
                        .accessibilityLabel("Close")
                        .accessibilityIdentifier("moments.studio.panel.close")
                    }
                    .padding(.horizontal, Spacing.s1)
                    .padding(.top, Spacing.s1)
                }
                panel()
                    .modifier(MomentsStudioToolKeys(close: onClose))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .onPreferenceChange(MomentsStudioPanelClosableKey.self) { closable = $0 }
            }
            .frame(width: rect.width, height: rect.height)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            .environment(\.colorScheme, .dark)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("moments.studio.panel")
            .position(x: rect.midX - origin.x, y: rect.midY - origin.y)
        }
    }
}
