//
//  WholeKeyboard.swift
//  Pantopus
//
//  On an iPad a field for numbers opens iPadOS's own small number pad beside it, and iPadOS keeps the next tap outside
//  for closing that pad: a Done or Save tapped then did nothing. With the whole keyboard, as in every other field, the
//  tap does its job. `KeyboardDismissal` asks for it as typing begins, in every field of the app.
//

import UIKit

extension UITextField {
    /// Nothing changes on an iPhone, which has no such pad.
    func opensWholeKeyboard() {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), allowsNumberPadPopover { allowsNumberPadPopover = false }
        #endif
    }
}
