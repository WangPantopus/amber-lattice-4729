//
//  OwnBarOnly.swift
//  Pantopus
//
//  A pushed page whose form draws its own bar (`FormShell`, with its X and Save).
//

import SwiftUI

extension View {
    /// The stack's bar over the page's own goes: it was a second row with a second way back.
    func ownBarOnly() -> some View {
        toolbar(.hidden, for: .navigationBar)
    }
}
