//
//  DecisionScreen.swift
//  Pantopus
//
//  Where a decision stands (`docs/product/autopilot-v2/07-ui-design-spec.md`, sections 5, 12 and 14). A phone and the
//  closed Duo: a sheet as tall as what it says. The open Duo sideways and an iPad: a page of its own beside the screen it
//  is about, never over it. The open Duo half folded on a table: the facts above the fold, the buttons below it. The
//  accessibility text sizes: a full page. Folding or turning keeps the decision, and what was picked in it.
//

import SwiftUI

extension View {
    /// Shows `decision` beside this screen where both fit, else as a sheet over it. A tap on a button comes back
    /// through `onTap`; the caller changes or clears `decision`.
    /// `text`: what the person writes, where the decision has a field.
    func decision(
        _ decision: Binding<Decision?>,
        text: Binding<String> = .constant(""),
        onTap: @escaping (Decision, DecisionTap) -> Void
    ) -> some View {
        modifier(DecisionPresenter(decision: decision, text: text, onTap: onTap))
    }
}

private struct DecisionPresenter: ViewModifier {
    @Binding var decision: Decision?
    @Binding var text: String
    let onTap: (Decision, DecisionTap) -> Void
    /// The last one shown, so it stays drawn while the sheet closes.
    @State private var last: Decision?
    @State private var choice: String?

    func body(content: Content) -> some View {
        content
            .panelBesideOrSheet(
                isPresented: Binding(get: { decision != nil }, set: { if !$0 { decision = nil } }),
                idealWidth: 440
            ) { inPanel in
                if let shown = decision ?? last {
                    DecisionScreen(
                        decision: shown,
                        choice: $choice,
                        text: $text,
                        inPanel: inPanel,
                        onTap: { onTap(shown, $0) },
                        onClose: { decision = nil }
                    )
                }
            }
            .onChange(of: decision, initial: true) { before, now in
                guard let now else { return }
                if last == nil || before?.id != now.id { choice = now.choices.first?.id }
                last = now
            }
    }
}

struct DecisionScreen: View {
    let decision: Decision
    @Binding var choice: String?
    @Binding var text: String
    /// Beside the screen it is about, not over it.
    let inPanel: Bool
    let onTap: (DecisionTap) -> Void
    let onClose: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var height: CGFloat = 320
    @State private var room: CGFloat = 0
    /// The Duo half folded on a table: the crease across this page.
    @State private var fold: CGRect?

    private var showsClose: Bool {
        inPanel || typeSize.isAccessibilitySize || creases != nil
    }

    /// The crease, where it runs across this page and not down it.
    private var creases: CGRect? {
        guard let fold, fold.width > fold.height, fold.minY > 160, fold.maxY < room - 160 else { return nil }
        return fold
    }

    var body: some View {
        GeometryReader { proxy in
            page
                // Another question starts at its top, however far down the last one was read.
                .id(decision.id)
                .frame(width: proxy.size.width, height: proxy.size.height, alignment: .top)
                .onChange(of: proxy.size.height, initial: true) { _, now in room = now }
        }
        .readsActiveFold($fold)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .topTrailing) {
            if showsClose { close }
        }
        .closesOnEscape(enabled: !decision.isBusy) { onClose() }
        // What is written stays with the page that asked, so only a send on its way holds the sheet.
        .keepsTypedWords(false, isBusy: decision.isBusy)
        .dismissesKeyboardOnTapOutside()
        .modifier(DecisionSheetSize(inPanel: inPanel, isLargest: typeSize.isAccessibilitySize, height: height))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("decision.screen")
    }

    @ViewBuilder private var page: some View {
        if let creases {
            // Read above, tap below.
            VStack(spacing: 0) {
                ScrollView { content(part: .reading).padding(.top, 52) }
                    .frame(height: creases.minY)
                Color.clear.frame(height: creases.height)
                ScrollView { content(part: .acting).padding(.top, Spacing.s5) }
            }
        } else {
            ScrollView {
                content(part: .whole)
                    .padding(.top, showsClose ? 60 : 30)
                    .padding(.bottom, Spacing.s6)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private func content(part: DecisionView.Part) -> some View {
        DecisionView(decision: decision, choice: $choice, text: $text, part: part, onTap: onTap)
            .padding(.horizontal, creases == nil ? Spacing.s5 : 56)
    }

    private var close: some View {
        Button(action: onClose) {
            Icon(.x, size: 18, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: 38, height: 38)
                .background(Theme.Color.appSurfaceSunken, in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Circle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .padding(.top, Spacing.s2)
        .padding(.trailing, Spacing.s3)
        .accessibilityLabel("Close")
        .accessibilityIdentifier("decision.close")
    }
}

/// As tall as what it says over a phone's screen, the whole screen at the largest text sizes; beside a screen the panel
/// has its own size.
private struct DecisionSheetSize: ViewModifier {
    let inPanel: Bool
    let isLargest: Bool
    let height: CGFloat

    func body(content: Content) -> some View {
        if inPanel {
            content
        } else {
            content
                .frame(idealHeight: height)
                .presentationDetentsFittingContentOnIPad(isLargest ? [.large] : [.height(height), .large], dragIndicator: .visible)
        }
    }
}
