//
//  TabSystemSheet.swift
//  Pantopus
//
//  The share or e-mail a tab opens for the pages in its stack
//  (`SystemSheetRequest`): one presentation for all of them.
//

import SwiftUI

extension View {
    /// A tab's share or e-mail. On an iPad the share is Apple's small list in the middle of the page (its button is
    /// somewhere inside); everywhere else both stay the sheet they were.
    func systemSheet(_ request: Binding<SystemSheetRequest?>) -> some View {
        let isPad = WideLayout.isPad
        let inSheet = Binding<SystemSheetRequest?>(
            get: { if isPad, case .share = request.wrappedValue { nil } else { request.wrappedValue } },
            set: { if $0 == nil { request.wrappedValue = nil } }
        )
        let asList = Binding<Bool>(
            get: { if isPad, case .share = request.wrappedValue { true } else { false } },
            set: { if !$0 { request.wrappedValue = nil } }
        )
        return sheet(item: inSheet) { $0.makeView() }
            .systemShareSheet(isPresented: asList) {
                if case let .share(items) = request.wrappedValue { items } else { [] }
            }
    }
}
