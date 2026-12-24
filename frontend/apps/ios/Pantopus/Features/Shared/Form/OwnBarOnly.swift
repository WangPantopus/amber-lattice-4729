//
//  OwnBarOnly.swift
//  Pantopus
//
//  A pushed page whose form draws its own bar (`FormShell`, with its X and Save).
//

import SwiftUI

extension View {
    /// On a big screen the stack's bar over the page's own goes: it was a second row with a second way back. Phones keep
    /// theirs.
    func ownBarOnly() -> some View {
        toolbar(WideLayout.isBigScreen ? .hidden : .automatic, for: .navigationBar)
    }
}
