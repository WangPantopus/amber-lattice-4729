//
//  DialogPlace+Profile.swift
//  Pantopus
//
//  The short form of `DialogPlace` for a dialog that one button opens (a profile's ⋯, a page's Remove): `.screen` on
//  phones and the closed iPhone Duo, `.itsButton` on an iPad and the open Duo.
//

import SwiftUI

extension DialogPlace {
    /// The one button that opens the dialog; it draws it with `dialogsOpenHere`.
    static let itsButton = DialogPlace.button("its")

    /// Open in this place while `isOn`.
    func isPresented(_ isOn: Binding<Bool>) -> Binding<Bool> {
        isPresented(isOn.wrappedValue ? "its" : nil) { isOn.wrappedValue = false }
    }
}

extension View {
    /// The same dialogs from the screen itself, for phones and the closed Duo: the other half of `dialogsOpenHere`.
    func dialogsOpenFromScreen(@ViewBuilder _ dialogs: (Self) -> some View) -> some View {
        dialogs(self)
    }
}
