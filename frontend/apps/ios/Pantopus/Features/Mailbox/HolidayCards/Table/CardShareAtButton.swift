//
//  CardShareAtButton.swift
//  Pantopus
//
//  Where the shares of "Share this card" open (`CardTableShareSheet`): on an
//  iPad the list of places points at the button that asked for it, as Apple's
//  apps show it. Phones and the iPhone Duo keep the sheet they had, and an
//  e-mail is a sheet everywhere.
//

import SwiftUI

private extension SystemSheetRequest {
    /// What is shared, where its list opens at a button; nil where the request is a sheet.
    @MainActor var itemsAtButton: [Any]? {
        guard WideLayout.isPad, case let .share(items) = self else { return nil }
        return items
    }
}

extension View {
    /// On the whole page: what opens as a sheet.
    func cardShareSheet(_ request: Binding<SystemSheetRequest?>) -> some View {
        sheet(item: Binding(
            get: { request.wrappedValue?.itemsAtButton == nil ? request.wrappedValue : nil },
            set: { if $0 == nil { request.wrappedValue = nil } }
        )) { $0.makeView() }
    }

    /// On each of its buttons: the list opens here on an iPad when this one `asked` for it.
    @ViewBuilder
    func cardShareAtButton(_ request: Binding<SystemSheetRequest?>, asked: Bool) -> some View {
        if WideLayout.isPad {
            systemShareSheet(isPresented: Binding(
                get: { asked && request.wrappedValue?.itemsAtButton != nil },
                set: { if !$0 { request.wrappedValue = nil } }
            )) { request.wrappedValue?.itemsAtButton ?? [] }
        } else {
            self
        }
    }
}
