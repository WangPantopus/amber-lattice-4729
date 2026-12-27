//
//  ShortPageButton.swift
//  Pantopus
//
//  The buttons of a short page (an invitation, a request's status). On a phone they are the lines of tinted words they
//  always were; in the page's card on a big screen (an iPad window, the open iPhone Duo) they are drawn as buttons, the
//  main one filled, so the decision is easy to find and to point at.
//

import SwiftUI

enum ShortPageButtonKind {
    case primary
    case secondary
}

extension View {
    /// For a short page's `Button` with a plain title, put on the button before its frame.
    func shortPageButton(_ kind: ShortPageButtonKind = .secondary) -> some View {
        modifier(ShortPageButton(kind: kind))
    }
}

private struct ShortPageButton: ViewModifier {
    let kind: ShortPageButtonKind

    func body(content: Content) -> some View {
        // The closed Duo is a phone's screen; nothing in the button is lost to a fold.
        if WideLayout.isBigScreen {
            content.buttonStyle(ShortPageButtonStyle(kind: kind))
        } else {
            content
        }
    }
}

private struct ShortPageButtonStyle: ButtonStyle {
    let kind: ShortPageButtonKind
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        configuration.label
            .scaledFont(16, weight: .semibold)
            .foregroundStyle(kind == .primary ? Theme.Color.appTextInverse : Theme.Color.appText)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(shape.fill(kind == .primary ? Theme.Color.primarySolid : Theme.Color.appSurface))
            .overlay(shape.strokeBorder(kind == .primary ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1))
            .contentShape(shape)
            .pointerLift(cornerRadius: Radii.lg, when: isEnabled)
            .opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.5)
    }
}
