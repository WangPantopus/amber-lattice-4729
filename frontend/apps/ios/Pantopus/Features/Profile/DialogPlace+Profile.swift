//
//  DialogPlace+Profile.swift
//  Pantopus
//
//  The short form of `DialogPlace` for a dialog that only one button opens (a profile's ⋯, a page's Remove).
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
