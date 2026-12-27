//
//  MailPointer.swift
//  Pantopus
//
//  Mail's rows and words under an iPad's pointer. The shared effects (`AppPointer`) take a control's own frame. Where
//  a row or a text button is drawn right up to its letters that would hug them, so here the effect reaches a little
//  past the control, which keeps its size and place. Phones have no pointer and are drawn as before.
//

import SwiftUI

private let reach: CGFloat = 6

extension View {
    /// A row drawn right up to its words: tinted a little past them on both sides.
    @ViewBuilder
    func mailRowHover(onPaper: Bool = false) -> some View {
        if WideLayout.mayBeBigScreen {
            padding(.horizontal, reach)
                .modifier(MailTint(cornerRadius: Radii.md, onPaper: onPaper))
                .padding(.horizontal, -reach)
        } else {
            self
        }
    }

    /// An envelope, or a card or row of cream paper. Paper stays light in dark mode, so its tint stays dark: the
    /// app's own, which turns light there, wouldn't show on it.
    @ViewBuilder
    func mailPaperHover(cornerRadius: CGFloat = 0) -> some View {
        if WideLayout.mayBeBigScreen {
            modifier(MailTint(cornerRadius: cornerRadius, onPaper: true))
        } else {
            self
        }
    }

    /// The sender on a letter's page, whose tap opens who they are; nothing where there is nobody to open. A row that
    /// runs to its card's edges gives the corners it has there, one inside the card's padding none.
    @ViewBuilder
    func mailSenderHover(opens: Bool, cornerRadius: CGFloat? = nil) -> some View {
        if opens, let cornerRadius {
            pointerRowHover(cornerRadius: cornerRadius)
        } else if opens {
            mailRowHover()
        } else {
            self
        }
    }

    /// A word or an icon drawn without a background: the pointer's platter is a little larger than it. `vertical` is for
    /// one whose frame is no taller than its letters: in a button's label it also takes a finger's tap around them on a
    /// big screen (about 44 pt high), and nothing moves.
    @ViewBuilder
    func mailWordHighlight(vertical: CGFloat = 0, cornerRadius: CGFloat = Radii.md) -> some View {
        if WideLayout.mayBeBigScreen, vertical > 0 {
            mailPlatter(vertical: vertical, cornerRadius: cornerRadius)
                .mailTapReach(horizontal: 8, vertical: 14)
        } else if WideLayout.mayBeBigScreen {
            mailPlatter(vertical: vertical, cornerRadius: cornerRadius)
        } else {
            self
        }
    }

    /// A small button of Mail's (a chip, a stepper, a word) on a big screen: taps this far around it count too, and
    /// nothing moves. Nothing on phones and the closed Duo. In the button's label.
    @ViewBuilder
    func mailTapReach(horizontal: CGFloat = 0, vertical: CGFloat = 0) -> some View {
        if WideLayout.mayBeBigScreen {
            hitArea(
                horizontal: WideLayout.isBigScreen ? horizontal : 0,
                vertical: WideLayout.isBigScreen ? vertical : 0
            )
        } else {
            self
        }
    }

    private func mailPlatter(vertical: CGFloat, cornerRadius: CGFloat) -> some View {
        padding(.horizontal, reach)
            .padding(.vertical, vertical)
            .pointerHighlight(cornerRadius: cornerRadius)
            .padding(.vertical, -vertical)
            .padding(.horizontal, -reach)
    }
}

/// The shared tint, in the light colours on paper.
private struct MailTint: ViewModifier {
    let cornerRadius: CGFloat
    let onPaper: Bool
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content
            // What is tinted keeps the app's own colours; only the tint reads the light ones.
            .environment(\.colorScheme, colorScheme)
            .pointerRowHover(cornerRadius: cornerRadius)
            .environment(\.colorScheme, onPaper ? .light : colorScheme)
    }
}
