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
    /// one whose frame is no taller than its letters.
    @ViewBuilder
    func mailWordHighlight(vertical: CGFloat = 0, cornerRadius: CGFloat = Radii.md) -> some View {
        if WideLayout.mayBeBigScreen {
            padding(.horizontal, reach)
                .padding(.vertical, vertical)
                .pointerHighlight(cornerRadius: cornerRadius)
                .padding(.vertical, -vertical)
                .padding(.horizontal, -reach)
        } else {
            self
        }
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
