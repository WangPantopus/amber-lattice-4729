//
//  AuthBrandBeside.swift
//  Pantopus
//
//  The signed-out screens on a big screen: a brand panel on the leading side,
//  up to the open iPhone Duo's fold, and the form beside it. Log in keeps the
//  panel up while Create account, Forgot password, Set a new password and the
//  email screens come and go beside it. Phones, the closed Duo and windows too
//  narrow for both keep the one column, with the brand above the form.
//

import SwiftUI

/// The widths of the brand panel and the form beside it.
private enum AuthBrandWidth {
    /// The narrowest window that holds both: an 11" iPad held upright (834 pt) and the open Duo held sideways (867 pt)
    /// do; an iPad mini upright (744 pt), the Duo upright (669 pt) and half an iPad keep the one column.
    static let minimumWindow: CGFloat = 800
    /// The form's widest beside the panel.
    static let form: CGFloat = 480
    /// The narrowest panel: the name and the two lines under it at a size that reads as the brand.
    static let minimumPanel: CGFloat = 340

    /// The panel ends at the Duo's fold where it runs down the window and leaves the form a phone's room, else it takes
    /// two fifths of the window, or less where that leaves Create account the room for its two columns of fields.
    static func panel(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        if let hinge, hinge.minX >= 320, width - hinge.maxX >= 360 { return hinge.minX }
        let share = min(max(minimumPanel, (width * 0.4).rounded()), 560)
        let besideTwoColumns = width - FormColumns.minimumWidth
        return besideTwoColumns >= minimumPanel ? min(share, besideTwoColumns) : share
    }

    /// The fold itself, between a panel that ends at it and the form; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, panel(in: width, hinge: hinge) == hinge.minX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

private extension EnvironmentValues {
    /// The height of the room beside the brand panel (the keyboard doesn't change it); nil where there is no panel.
    @Entry var authPaneHeight: CGFloat?
}

extension View {
    /// Puts the brand panel beside this signed-out screen, or its whole navigation stack, where both fit. Each screen
    /// in it keeps its own reading column, centred in the room beside the panel. `formNeeds`: the width the screen now
    /// showing asks for (Create account's two columns of fields); where the panel would leave it less, the screen has
    /// the window to itself.
    func besideAuthBrand(formNeeds: CGFloat = 0) -> some View {
        modifier(BesideAuthBrand(formNeeds: formNeeds))
    }

    /// The brand above a form: the panel has it where there is one.
    func hiddenBesideAuthBrand() -> some View {
        modifier(HiddenBesideAuthBrand())
    }

    /// A form's column in its scroll view: beside the panel no wider than a form reads well, and at least as tall as the
    /// room there, so it sits centred next to the brand (`centred`: false for a form under a top bar, which starts at the
    /// top). Elsewhere as it was.
    func fillsRoomBesideAuthBrand(centred: Bool = true) -> some View {
        modifier(FillsRoomBesideAuthBrand(centred: centred))
    }
}

private struct BesideAuthBrand: ViewModifier {
    let formNeeds: CGFloat
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var size: CGSize = .zero
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            sides(content)
        } else {
            content
        }
    }

    /// One tree with the panel or without, so a turn, a resize or a fold keeps the screen open and what is typed.
    private func sides(_ content: Content) -> some View {
        let foldGap = AuthBrandWidth.foldGap(in: size.width, hinge: hinge)
        let panel = AuthBrandWidth.panel(in: size.width, hinge: hinge) + foldGap
        let beside = WideLayout.isBigScreen && !typeSize.isAccessibilitySize
            && size.width >= AuthBrandWidth.minimumWindow && size.width - panel >= formNeeds
        return HStack(spacing: Spacing.s0) {
            if beside {
                AuthBrandPanel(foldGap: foldGap)
                    .frame(width: panel)
                    // A screen that slides in or out beside it passes under it.
                    .zIndex(1)
            }
            content
                .environment(\.authPaneHeight, beside ? size.height : nil)
                .frame(maxWidth: .infinity)
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .background {
            // The window's room: beside the keyboard the panel and the form's height stay as they were.
            Color.clear
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
                .readsPlaceHinge($hinge)
                .ignoresSafeArea(.keyboard)
        }
        .background(Theme.Color.appSurface.ignoresSafeArea())
    }
}

private struct HiddenBesideAuthBrand: ViewModifier {
    @Environment(\.authPaneHeight) private var paneHeight

    func body(content: Content) -> some View {
        if paneHeight == nil { content }
    }
}

private struct FillsRoomBesideAuthBrand: ViewModifier {
    let centred: Bool
    @Environment(\.authPaneHeight) private var paneHeight

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: paneHeight == nil ? nil : AuthBrandWidth.form, minHeight: centred ? paneHeight : nil)
            .frame(maxWidth: paneHeight == nil ? nil : .infinity)
    }
}

/// The mark, "Your home, verified." and About's one line of what Pantopus is, on the brand's colour.
private struct AuthBrandPanel: View {
    /// The Duo's fold along the panel's trailing edge: the colour runs across it, the words end before it.
    let foldGap: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            PantopusLockup(size: 44, variant: .reverse)
            Text("Your home, verified.")
                .scaledFont(34, weight: .bold)
            Text("Built around your home. We help people who live near each other swap goods, find help, and stay in touch.")
                .scaledFont(17)
                .lineSpacing(3)
        }
        .foregroundStyle(Theme.Color.appTextInverse)
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, Spacing.s10)
        .padding(.trailing, foldGap)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(Theme.Color.primarySolid.ignoresSafeArea())
        .ignoresSafeArea(.keyboard)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("authBrandPanel")
    }
}
