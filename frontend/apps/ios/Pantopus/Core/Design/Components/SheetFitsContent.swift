//
//  SheetFitsContent.swift
//  Pantopus
//
//  A short sheet is as tall as what it says, on an iPad. iPadOS shows a sheet
//  with detents along the bottom of the screen, and on an iPad's tall screen
//  the half-screen detent (`.medium`) left most of a short sheet empty: "Your
//  daily briefings" was two-thirds blank on a 13-inch iPad. In a regular-width
//  iPad window the sheet is a form sized to its content instead (Apple's fitted
//  sizing: a card in the middle of the window, which scrolls when the content
//  is taller than the window). A card in the middle of the window isn't dragged
//  down from an edge, so it shows no drag handle. In a narrow iPad window
//  sheets are phone sheets again, so they keep their detents and handle there,
//  as iPhones and the closed iPhone Duo always do.
//
//  The open Duo keeps the sheet along the bottom and its handle, but a phone's
//  heights don't suit it either: held sideways the half-screen one cut a form
//  off, and upright the full one stood half empty over a short form. There the
//  sheet is as tall as what it holds, and can be pulled up.
//

import SafariServices
import SwiftUI
import UIKit

public extension View {
    /// In place of `presentationDetents(_:)` and `presentationDragIndicator(_:)` on a sheet: in a regular-width iPad
    /// window the sheet is sized to its content, with no drag handle; on the open iPhone Duo it is as tall as its content
    /// and can be pulled up; elsewhere it keeps `detents` and `dragIndicator`.
    /// A `NavigationStack`, `List` or `Form` has no height of its own, so a sheet of one collapses there: give it
    /// `.frame(idealHeight:)`. Heights or a size set on the content itself win over these: set them here.
    func presentationDetentsFittingContentOnIPad(
        _ detents: Set<PresentationDetent>,
        dragIndicator: Visibility = .automatic
    ) -> some View {
        modifier(SheetFitsContentOnIPad(detents: detents, dragIndicator: dragIndicator))
    }
}

public extension View {
    /// The same, for a sheet whose height the screen follows or sets (`presentationDetents(_:selection:)`): in a
    /// regular-width iPad window the sheet is sized to its content (the selection then doesn't apply); elsewhere it
    /// keeps `detents` with `selection`.
    func presentationDetentsFittingContentOnIPad(
        _ detents: Set<PresentationDetent>,
        selection: Binding<PresentationDetent>,
        dragIndicator: Visibility = .automatic
    ) -> some View {
        modifier(SheetFitsContentOnIPad(detents: detents, selection: selection, dragIndicator: dragIndicator))
    }
}

public extension View {
    /// A long editor in a sheet (Edit profile) on an iPad: Apple's page-sized sheet, taller and wider than the default
    /// form, so more of the form shows and a wide one lays out its columns. Phones and the iPhone Duo keep their
    /// sheet.
    func presentationSizingPageOnIPad() -> some View {
        modifier(PageSheetOnIPad())
    }
}

/// A web page in Safari's view, as the content of a sheet (`presentationSizingPageOnIPad`). On an iPad it stands inside a
/// controller of the app's own: by itself iPadOS 27 makes any sheet it is in a small card, whatever size was asked for.
struct SafariPage: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context _: Context) -> UIViewController {
        let safari = SFSafariViewController(url: url)
        guard UIDevice.current.userInterfaceIdiom == .pad else { return safari }
        let page = UIViewController()
        page.addChild(safari)
        safari.view.frame = page.view.bounds
        safari.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        page.view.addSubview(safari.view)
        safari.didMove(toParent: page)
        return page
    }

    func updateUIViewController(_: UIViewController, context _: Context) {}
}

private struct PageSheetOnIPad: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *), UIDevice.current.userInterfaceIdiom == .pad {
            content
                .sheetLeavesScreenColumn()
                .presentationSizing(.page)
        } else {
            content.sheetLeavesScreenColumn()
        }
    }
}

public extension View {
    /// A short sheet whose content lays out across a page's width (two `WideColumns`, a wide preview): in a
    /// regular-width iPad window, Apple's page-wide sheet as tall as its content (it scrolls when taller than the
    /// window), with no drag handle, so the columns show without a half-empty page. Elsewhere (phones, the iPhone Duo,
    /// a narrow iPad window) the sheet keeps `detents` and `dragIndicator`, or with none given, the default sheet. Only a
    /// `ScrollView` scrolls by itself there: a `NavigationStack`, `List` or `Form` has no height of its own and needs
    /// `.frame(idealHeight:)`.
    func presentationSizingPageFittedOnIPad(
        _ detents: Set<PresentationDetent>? = nil,
        dragIndicator: Visibility = .automatic
    ) -> some View {
        modifier(SheetFitsContentOnIPad(isPageWide: true, detents: detents, dragIndicator: dragIndicator))
    }

    /// The same, for a sheet whose height the screen follows or sets (`presentationDetents(_:selection:)`): in a
    /// regular-width iPad window the sheet is page-wide and sized to its content (the selection then doesn't apply);
    /// elsewhere it keeps `detents` with `selection`.
    func presentationSizingPageFittedOnIPad(
        _ detents: Set<PresentationDetent>,
        selection: Binding<PresentationDetent>,
        dragIndicator: Visibility = .automatic
    ) -> some View {
        modifier(SheetFitsContentOnIPad(isPageWide: true, detents: detents, selection: selection, dragIndicator: dragIndicator))
    }
}

/// A sheet's size and handle: fitted to its content in a card, else its detents.
private struct SheetRules: ViewModifier {
    let isFitted: Bool
    let isPageWide: Bool
    let detents: Set<PresentationDetent>?
    let selection: Binding<PresentationDetent>?
    let dragIndicator: Visibility

    /// The handle these rules give; the default where they have nothing to say.
    var handle: Visibility {
        if isFitted { return .hidden }
        return detents == nil ? .automatic : dragIndicator
    }

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *), isFitted {
            if isPageWide {
                content
                    .presentationSizing(.page.fitted(horizontal: false, vertical: true))
                    .presentationDragIndicator(.hidden)
            } else {
                content
                    .presentationSizing(.form.fitted(horizontal: false, vertical: true))
                    .presentationDragIndicator(.hidden)
            }
        } else if let detents, let selection {
            content
                .presentationDetents(detents, selection: selection)
                .presentationDragIndicator(dragIndicator)
        } else if let detents {
            content
                .presentationDetents(detents)
                .presentationDragIndicator(dragIndicator)
        } else {
            content
        }
    }
}

extension View {
    /// A sheet is not in the reading column of the screen it covers: a top bar in it keeps to the sheet
    /// (`topBarSpansWindow()` reads the column's room, which a sheet would otherwise take from the screen under it).
    /// Nor is it beside the list its presenter was opened from: a screen in it keeps its own Back and closes itself, not
    /// its presenter (`\.isOpenedBesideList` and `\.besideList`, which a sheet would otherwise inherit).
    /// And its keys are its own: they go on when the part it was opened from hides under it (`\.keysRest`), as the list
    /// behind an item does once its window narrows.
    func sheetLeavesScreenColumn() -> some View {
        panelLeavesScreenColumn()
            .environment(\.keysRest, false)
    }

    /// The same for a panel drawn in the screen itself: it hides with the screen, so its keys rest with the screen's.
    func panelLeavesScreenColumn() -> some View {
        environment(\.readableColumnInsets, .zero)
            .environment(\.isOpenedBesideList, false)
            .environment(\.besideList, nil)
    }
}

public extension EnvironmentValues {
    /// The sheet this view is in is a card in the middle of an iPad window (`presentationDetentsFittingContentOnIPad`):
    /// a drag handle the sheet draws itself hides, as the system's does.
    @Entry var sheetIsFittedCard = false
    /// The sheet this view is in is as tall as its content (`presentationDetentsFittingContentOnIPad`): that card, and any
    /// such sheet on the open iPhone Duo. Content with no height of its own (a `NavigationStack`, a `List`) states one then.
    @Entry var sheetFollowsContent = false
}

private struct SheetFitsContentOnIPad: ViewModifier {
    /// As wide as a page, for content that lays out across it.
    var isPageWide = false
    let detents: Set<PresentationDetent>?
    var selection: Binding<PresentationDetent>?
    let dragIndicator: Visibility
    @Environment(\.appSceneID) private var sceneID
    /// When the window is resized across the regular/compact line, the sheet's own width class or its size changes (a card
    /// becomes a phone sheet): reading them makes the choice below again.
    @Environment(\.horizontalSizeClass) private var sheetWidthClass
    @State private var wasCard: Bool?
    /// On a Duo: what the content needs at the sheet's width; 0 until it is measured.
    @State private var ownHeight: CGFloat = 0
    /// The Duo was turned or folded with the keyboard up: the system puts the sheet back to its own height then and leaves
    /// it there, its fields under the keyboard. It stands at full height until the typing ends.
    @State private var turnedTyping = false
    @State private var sheetWidth: CGFloat = 0
    /// Less than the shortest sheet there is: content that says nothing of its height (a `NavigationStack` without
    /// `.frame(idealHeight:)`) asks for next to nothing, and keeps a phone's heights.
    private static let leastHeight: CGFloat = 120

    func body(content: Content) -> some View {
        let rules = SheetRules(
            isFitted: Self.fitsContent(sheetWidthClass, wasCard, in: sceneID),
            isPageWide: isPageWide,
            detents: detents,
            selection: selection,
            dragIndicator: dragIndicator
        )
        if UIDevice.current.userInterfaceIdiom == .pad {
            // The rules are on an empty view behind the content (the system reads them from anywhere in a sheet): changed
            // on the content itself they made it anew, with its text, focus and scroll place lost. The handle is a value,
            // so it stays on the content, over one the content asks for itself.
            content
                .sheetLeavesScreenColumn()
                .environment(\.sheetIsFittedCard, rules.isFitted)
                .environment(\.sheetFollowsContent, rules.isFitted)
                .presentationDragIndicator(rules.handle)
                .background { Color.clear.modifier(rules) }
                .onGeometryChange(for: CGSize.self) { $0.size } action: { _ in
                    wasCard = Self.fitsContent(sheetWidthClass, wasCard, in: sceneID)
                }
        } else if WideLayout.mayBeBigScreen, selection == nil, let detents {
            // Measured closed too, so the sheet has its height at once when the Duo opens.
            SheetOwnHeight {
                Color.clear
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { ownHeight = $0 }
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                content
            }
            .sheetLeavesScreenColumn()
            .environment(\.sheetFollowsContent, WideLayout.isBigScreen)
            .presentationDetents(duoDetents(detents))
            .presentationDragIndicator(dragIndicator)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                if sheetWidth > 0, width != sheetWidth, isTyping { turnedTyping = true }
                sheetWidth = width
            }
            .onChange(of: isTyping) { _, typing in if !typing { turnedTyping = false } }
        } else {
            // They never change here.
            content
                .sheetLeavesScreenColumn()
                .modifier(rules)
        }
    }

    private var isTyping: Bool {
        TextEditingState.shared.isEditing(in: sceneID)
    }

    private func duoDetents(_ detents: Set<PresentationDetent>) -> Set<PresentationDetent> {
        if turnedTyping { return [.large] }
        return WideLayout.isBigScreen && ownHeight >= Self.leastHeight ? [.height(ownHeight), .large] : detents
    }

    /// An iPad whose app window is regular width. The sheet's own width class isn't the window's: a form sheet can be compact
    /// inside a regular window. `sceneID` is the window the sheet is in (`\.appSceneID`): two windows side by side can
    /// differ. Where it isn't known, the window in use, which is the one that just opened the sheet.
    private static func fitsContent(_: UserInterfaceSizeClass?, _: Bool?, in sceneID: String?) -> Bool {
        // The fitted sizes are iOS 18's.
        guard #available(iOS 18.0, *), UIDevice.current.userInterfaceIdiom == .pad else { return false }
        let scene = sceneID.flatMap(AppScenes.scene(withID:)) ?? AppScenes.current
        return scene?.traitCollection.horizontalSizeClass != .compact
    }
}

/// Its last view as it would stand by itself, and behind it the first, given the height the last one has of its own at this
/// width: what a scroll view holds, and a spacer at its smallest. The sheet's height never changes that, so the two settle.
private struct SheetOwnHeight: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        subviews.last?.sizeThatFits(proposal) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let measure = subviews.first, let form = subviews.last else { return }
        let own = form.sizeThatFits(ProposedViewSize(width: bounds.width, height: nil)).height
        measure.place(at: bounds.origin, proposal: ProposedViewSize(width: 0, height: own))
        form.place(at: bounds.origin, proposal: proposal)
    }
}
