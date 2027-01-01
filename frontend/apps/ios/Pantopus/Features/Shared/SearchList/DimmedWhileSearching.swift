//
//  DimmedWhileSearching.swift
//  Pantopus
//
//  The last search's results stay on screen until the next answer comes, instead of grey rows with every letter. They
//  step back meanwhile, so nobody takes them for what the new words find.
//

import SwiftUI

extension View {
    /// On a search's results: half as strong while the answer to newer words is on its way. An answer that comes at once
    /// changes nothing on the way.
    func dimmed(whileSearching isSearching: Bool) -> some View {
        animation(.easeOut(duration: 0.15).delay(isSearching ? 0.35 : 0)) { $0.opacity(isSearching ? 0.5 : 1) }
    }
}
