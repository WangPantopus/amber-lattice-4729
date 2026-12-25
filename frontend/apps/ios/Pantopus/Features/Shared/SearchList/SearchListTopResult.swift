//
//  SearchListTopResult.swift
//  Pantopus
//
//  The place a search's results are scrolled to, kept by the screen that asked
//  for it (`SearchListShell.topResult`).
//

import SwiftUI

/// Keeps the results list's place in the caller's `topResult`, when it has one.
struct SearchListTopResult<Result: Hashable>: ViewModifier {
    let topResult: Binding<Result?>?

    func body(content: Content) -> some View {
        if let topResult {
            content.scrollPosition(id: topResult, anchor: .top)
        } else {
            content
        }
    }
}
