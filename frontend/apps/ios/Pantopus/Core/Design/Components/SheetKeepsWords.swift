//
//  SheetKeepsWords.swift
//  Pantopus
//
//  A tap beside a sheet on a big screen closes it. While words typed in it would go with it, it stays: the shared forms and
//  wizards do the same, and Esc rests then too.
//

import SwiftUI

extension View {
    /// For a sheet whose Cancel drops what was typed: it can't be closed by hand while it is busy, nor, on a big screen,
    /// while it holds typed words (or photos). Its Cancel still closes it. On a phone a swipe down does, as before. In place of
    /// the sheet's own `interactiveDismissDisabled`: of two, one would undo the other.
    @MainActor func keepsTypedWords(_ holdsThem: Bool, isBusy: Bool = false) -> some View {
        interactiveDismissDisabled(isBusy || (holdsThem && WideLayout.isBigScreen))
    }
}
