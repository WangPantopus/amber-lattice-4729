//
//  WordsStayReadable.swift
//  Pantopus
//
//  For a button that says what is missing before it can be tapped: the plain style would pale its words once more.
//

import SwiftUI

/// A button drawn as its label says, also while it can't be tapped.
struct WordsStayReadable: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(Rectangle())
    }
}
