//
//  FormShell.swift
//  Pantopus
//
//  Top-bar (X + title + right action) + scrolling body. Owns the
//  dirty-close confirm sheet so feature screens don't reimplement it.
//

import SwiftUI

/// Leading top-bar control style. Sheet-style forms dismiss with an `X`
/// (`.close`); pushed forms that own a `NavigationStack` entry use a back
/// chevron (`.back`).
public enum FormShellLeading: Sendable {
    case close
    case back
}

/// Scroll anchor on the top of the form body (see `scrollsToTopOnChange`).
private let formShellContentTopID = "formShell.contentTop"

/// Scaffold for every Form screen.
///
/// Per the P10 Form archetype: a 44pt top bar with leading X, centered
/// title, and a right-aligned text action button (`Save` / `Send` / `Post`
/// / `Done`). The action button renders in `primary600` when enabled and
/// `fg4` (`appTextMuted`) when disabled.
///
/// Two bottom-slot options exist for create / verification flows where a
/// top-right action would scroll out of view: pass `bottomActionLabel` for
/// the standard full-width primary CTA, or `stickyBottom` to inject a
/// bespoke sticky bar (e.g. the verification-aware Professional-profile
/// `Save & submit` bar). When `stickyBottom` is supplied it takes
/// precedence and the top-right action is hidden.
@MainActor
public struct FormShell<Content: View>: View {
    private let title: String
    private let subtitle: String?
    private let leading: FormShellLeading
    private let rightActionLabel: String?
    private let bottomActionLabel: String?
    private let stickyBottom: (() -> AnyView)?
    private let bottomActionIcon: PantopusIcon?
    private let showsTopActionWithBottom: Bool
    private let isValid: Bool
    private let isDirty: Bool
    private let isSaving: Bool
    private let asksBeforeDiscarding: Bool
    private let onClose: () -> Void
    private let onCommit: () -> Void
    private let scrollsToTopOnChange: AnyHashable?
    private let content: Content

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var showsDiscardConfirm = false
    /// The same question on a big screen.
    @State private var showsDiscardAlert = false
    /// What the form shows beside its fields on a big screen (`livePreview(_:)`), nil for none.
    private var preview: (@MainActor () -> AnyView)?
    /// The middle area's width and the Duo's fold across it, for the preview.
    @State private var areaWidth: CGFloat = 0
    @State private var hinge: PlaceHinge?

    /// - Parameters:
    ///   - title: Centered top-bar title.
    ///   - subtitle: Optional second line under the title (e.g. an
    ///     `@handle`). Rendered small + secondary; `nil` keeps the single-
    ///     line title used by every other consumer.
    ///   - rightActionLabel: Text for the trailing top-bar action (`Save`,
    ///     `Send`, `Post`, `Done`). Defaults to `"Save"`. Pass `nil` to hide
    ///     the top-right action entirely — typically paired with a
    ///     `bottomActionLabel` for create-style flows.
    ///   - bottomActionLabel: When non-nil, renders a sticky full-width
    ///     primary CTA at the bottom of the scroll area (auth signup, etc.).
    ///     The label also drives whether the top-right action is hidden.
    ///     Enabled when `isValid && !isSaving` — does not gate on `isDirty`
    ///     so create flows (where every field is "new") work cleanly.
    ///   - bottomActionIcon: Optional leading icon rendered before the
    ///     bottom CTA label (e.g. `key-round` for "Send pass"). Ignored
    ///     when `bottomActionLabel` is nil.
    ///   - showsTopActionWithBottom: Opt in to keeping the trailing top-bar
    ///     text action visible even though a bottom CTA / sticky bar is
    ///     present. Off by default; the Calendarly availability frames are
    ///     the exception — their top bar carries `Save` / `Saving…` above a
    ///     full-width save bar. Callers drive the "saving" wording through
    ///     `rightActionLabel` (the action greys out via `isSaving`).
    ///   - isValid: Drives whether the right action is enabled.
    ///   - isDirty: Drives whether the top-right action is enabled and
    ///     whether close prompts the discard confirm. Ignored by the
    ///     bottom CTA (which is meant for create flows where the whole
    ///     form starts empty).
    ///   - isSaving: Render a spinner in place of the right-action label
    ///     while a commit is in flight.
    ///   - asksBeforeDiscarding: Whether close on a dirty form asks first.
    ///     A screen that saves as it goes but keeps `isDirty` on for its
    ///     top-right action passes false.
    ///   - onClose: Invoked when the user taps X on a clean form, or
    ///     confirms discard on a dirty one.
    ///   - onCommit: Invoked when the user taps the top-right action or
    ///     the bottom CTA.
    ///   - scrollsToTopOnChange: When this value changes to non-nil, the
    ///     body scrolls back to the top — e.g. to reveal a top-of-form error
    ///     banner after the bottom CTA was pressed further down. `nil` (the
    ///     default) never scrolls.
    ///   - leading: Leading top-bar control — `.close` (X, default) for
    ///     sheet-style forms or `.back` (chevron) for pushed forms.
    ///   - stickyBottom: Optional bespoke sticky bar pinned below the
    ///     scroll area. Takes precedence over `bottomActionLabel` and hides
    ///     the top-right action when supplied.
    ///   - content: Body view builder — typically a stack of
    ///     `FormFieldGroup`s.
    public init(
        title: String,
        subtitle: String? = nil,
        leading: FormShellLeading = .close,
        rightActionLabel: String? = "Save",
        bottomActionLabel: String? = nil,
        bottomActionIcon: PantopusIcon? = nil,
        showsTopActionWithBottom: Bool = false,
        isValid: Bool,
        isDirty: Bool,
        isSaving: Bool = false,
        asksBeforeDiscarding: Bool = true,
        onClose: @escaping () -> Void,
        onCommit: @escaping () -> Void,
        scrollsToTopOnChange: AnyHashable? = nil,
        @ViewBuilder content: () -> Content,
        stickyBottom: (() -> AnyView)? = nil
    ) {
        self.title = title
        self.subtitle = subtitle
        self.leading = leading
        self.rightActionLabel = rightActionLabel
        self.bottomActionLabel = bottomActionLabel
        self.stickyBottom = stickyBottom
        self.bottomActionIcon = bottomActionIcon
        self.showsTopActionWithBottom = showsTopActionWithBottom
        self.isValid = isValid
        self.isDirty = isDirty
        self.isSaving = isSaving
        self.asksBeforeDiscarding = asksBeforeDiscarding
        self.onClose = onClose
        self.onCommit = onCommit
        self.scrollsToTopOnChange = scrollsToTopOnChange
        self.content = content()
    }

    /// On a big screen wide enough, `preview` shows beside the fields (what is being made, as it will look). Phones,
    /// the closed Duo, narrow windows and the accessibility text sizes keep the form alone, as before. Give a form one from
    /// the start or never: added part-way, it builds the fields anew and what is typed is lost.
    public func livePreview(_ preview: @escaping @MainActor () -> some View) -> Self {
        var copy = self
        copy.preview = { AnyView(preview()) }
        return copy
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            FormTopBar(
                title: title,
                subtitle: subtitle,
                leading: leading,
                rightActionLabel: showsTopRightAction ? rightActionLabel : nil,
                rightActionEnabled: isValid && isDirty && !isSaving,
                isSaving: isSaving && bottomActionLabel == nil && stickyBottom == nil,
                onClose: handleClose
            ) {
                dismissKeyboard()
                onCommit()
            }
            // Picked by device, which a fold doesn't change, so the fields keep what is typed; other iPhones never
            // have the preview's layout around them.
            if let preview, WideLayout.mayBeBigScreen {
                wideArea(preview)
            } else {
                formScroll
            }
            if let stickyBottom {
                stickyBottom()
                    .padding(.trailing, previewRoom)
                    .background(previewRoom > 0 ? Theme.Color.appSurface : Color.clear)
            } else if let bottomActionLabel {
                FormBottomCTA(
                    label: bottomActionLabel,
                    icon: bottomActionIcon,
                    isEnabled: isValid && !isSaving,
                    isSaving: isSaving,
                    trailingRoom: previewRoom,
                    onCommit: onCommit
                )
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("formShell")
        // A swipe-down would close the sheet this form sits in without the "Discard changes?" the X button asks;
        // a swipe from the left edge would do the same to a pushed form.
        .interactiveDismissDisabled(isDirty && asksBeforeDiscarding)
        .swipeBackDisabled(isDirty && asksBeforeDiscarding)
        // From an iPad's keyboard: Escape is the X, its question included, and Command-Return the form's own button.
        // Escape waits while the form saves: "Discard" would close a form whose save goes through.
        .closesOnEscape(enabled: leading == .close && !isSaving, perform: handleClose)
        .sendsOnCommandReturn(bottomActionLabel ?? rightActionLabel ?? title, enabled: canCommit, isSending: isSaving) {
            dismissKeyboard()
            onCommit()
        }
        .confirmationDialog(
            "Discard changes?",
            isPresented: $showsDiscardConfirm,
            titleVisibility: .visible
        ) {
            Button("Discard", role: .destructive) { onClose() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("You'll lose any unsaved edits.")
        }
        // On a big screen the system draws the list above as a bubble with "Discard" alone, pointing at the middle of the
        // form. An alert keeps "Keep editing", as the wizards' question does.
        .discardQuestion(isPresented: $showsDiscardAlert) { onClose() }
    }

    /// The form's own scrolling content.
    private var formScroll: some View {
        ScrollViewReader { proxy in
            ScrollView {
                // On a device that can be a big screen (an iPad, the Duo) the field groups flow into two columns
                // where they fit (`FormColumnsStack`); other iPhones keep the one stack as it always was.
                Group {
                    if WideLayout.mayBeBigScreen {
                        FormColumnsStack(spacing: Spacing.s5) {
                            content
                        }
                    } else {
                        VStack(alignment: .leading, spacing: Spacing.s5) {
                            content
                        }
                    }
                }
                .padding(.top, Spacing.s4)
                // Scroll views inside the form (chip rows) keep no bottom margin.
                .contentMargins(.bottom, Spacing.s0, for: .scrollContent)
                .id(formShellContentTopID)
            }
            // The room below the form is a scroll-content margin rather than padding: a text field taking focus
            // is scrolled only until its bare text line clears the bottom button or the keyboard, and the margin
            // keeps the rest of its box and a helper line under it in view too.
            .contentMargins(.bottom, Spacing.s8, for: .scrollContent)
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .onChange(of: scrollsToTopOnChange) { _, value in
                guard value != nil else { return }
                withAnimation { proxy.scrollTo(formShellContentTopID, anchor: .top) }
            }
        }
    }

    /// The fields with the preview on their right where the room allows. The fields keep their place, so what is typed
    /// stays when the preview comes and goes.
    private func wideArea(_ preview: @escaping @MainActor () -> AnyView) -> some View {
        let layout = wideLayout
        return HStack(spacing: Spacing.s0) {
            formScroll
                .frame(width: layout.preview > 0 ? layout.step : nil)
                .frame(maxWidth: .infinity)
            if layout.preview > 0 {
                LivePreviewColumn(layout: layout, identifier: "formLivePreview", preview: preview)
            }
        }
        // The room it is offered, not the room its parts' own widths add up to, so it can get narrower (`WizardShell`).
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { areaWidth = $0 }
        .readsPlaceHinge($hinge)
        // The fields and the preview take the screen's whole width, not the reading column's, from the width that
        // shows both.
        .readableColumnWidens(from: previewAllowed ? WizardWideLayout.minimumScreenWidth : .infinity)
    }

    /// The preview may show: on a big screen, below the accessibility text sizes.
    private var previewAllowed: Bool {
        preview != nil && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    /// The fields' width and the preview's; nothing beside the fields off a big screen and in a narrow window.
    private var wideLayout: WizardWideLayout {
        WizardWideLayout(width: previewAllowed ? areaWidth : 0, hinge: hinge, hasRail: false, hasPreview: true)
    }

    /// The preview's room, so the button at the bottom sits under the fields. Zero wherever the form is alone.
    private var previewRoom: CGFloat {
        wideLayout.previewRoom
    }

    private var showsTopRightAction: Bool {
        guard rightActionLabel != nil else { return false }
        return showsTopActionWithBottom || (bottomActionLabel == nil && stickyBottom == nil)
    }

    /// The button at the bottom or the action at the top can be pressed now. A bespoke bottom bar has its own key.
    private var canCommit: Bool {
        let hasBottomAction = bottomActionLabel != nil && stickyBottom == nil
        return isValid && !isSaving && (hasBottomAction || (showsTopRightAction && isDirty))
    }

    private func handleClose() {
        dismissKeyboard()
        guard isDirty, asksBeforeDiscarding else { return onClose() }
        if WideLayout.isBigScreen {
            showsDiscardAlert = true
        } else {
            showsDiscardConfirm = true
        }
    }

    private func dismissKeyboard() {
        UIApplication.shared.sendAction(
            #selector(UIResponder.resignFirstResponder),
            to: nil,
            from: nil,
            for: nil
        )
    }
}

/// 44pt top bar: leading X, centered title, optional trailing action label.
private struct FormTopBar: View {
    let title: String
    let subtitle: String?
    let leading: FormShellLeading
    let rightActionLabel: String?
    let rightActionEnabled: Bool
    let isSaving: Bool
    let onClose: () -> Void
    let onCommit: () -> Void

    var body: some View {
        ZStack {
            VStack(spacing: 1) {
                Text(title)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            HStack {
                Button(action: onClose) {
                    Icon(leading == .back ? .chevronLeft : .x, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .pointerHighlight()
                }
                .accessibilityLabel(leading == .back ? "Back" : "Close")
                .accessibilityIdentifier(leading == .back ? "formBackButton" : "formCloseButton")
                .backHiddenBesideList(when: leading == .back)
                Spacer()
                if let rightActionLabel {
                    Button(action: onCommit) {
                        if isSaving {
                            ProgressView()
                                .frame(width: 60, height: 44)
                        } else {
                            Text(rightActionLabel)
                                .pantopusTextStyle(.body)
                                .foregroundStyle(rightActionEnabled ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                                .frame(minWidth: 60, minHeight: 44)
                                .pointerHighlight()
                        }
                    }
                    .disabled(!rightActionEnabled)
                    .accessibilityLabel(rightActionLabel)
                    .accessibilityIdentifier("formCommitButton")
                } else {
                    // Reserve 60pt so the centered title stays optically
                    // centered against the leading X button.
                    Color.clear.frame(width: 60, height: 44)
                }
            }
            .padding(.horizontal, Spacing.s2)
        }
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: X or Back in its top-left corner, the action in its top-right.
        .topBarSpansWindow()
    }
}

/// Error shake modifier — 3 oscillations of 1pt over 240ms. Honors
/// reduced motion.
public struct FirstInvalidShake: ViewModifier {
    let trigger: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public func body(content: Content) -> some View {
        content
            .modifier(Shaker(animatable: CGFloat(trigger), enabled: !reduceMotion))
    }
}

private struct Shaker: GeometryEffect {
    var animatable: CGFloat
    let enabled: Bool

    var animatableData: CGFloat {
        get { animatable }
        set { animatable = newValue }
    }

    func effectValue(size _: CGSize) -> ProjectionTransform {
        guard enabled else { return ProjectionTransform(.identity) }
        let phase = sin(animatable * .pi * 3) * 1
        return ProjectionTransform(CGAffineTransform(translationX: phase, y: 0))
    }
}

public extension View {
    /// Apply a 3-oscillation 240ms 1pt horizontal shake whenever
    /// `trigger` changes. Respects reduced motion.
    func formShakeOnChange(of trigger: Int) -> some View {
        modifier(FirstInvalidShake(trigger: trigger))
            .animation(.easeInOut(duration: 0.24), value: trigger)
    }
}
