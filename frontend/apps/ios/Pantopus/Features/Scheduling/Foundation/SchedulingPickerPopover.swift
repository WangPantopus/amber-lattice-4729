//
//  SchedulingPickerPopover.swift
//  Pantopus
//
//  A date or time picker opened from a field points at that field on an iPad,
//  as iPadOS shows its own pickers, instead of rising from the bottom of a big
//  window as a half-empty sheet. In a compact window (every iPhone, and an iPad
//  window narrowed beside another app) the system turns the popover back into
//  the sheet it always was, with the picker's own detents and drag handle, so
//  phones look exactly as before.
//

import SwiftUI

extension View {
    /// Opens `content`, a picker for this field, as a popover pointing at the field in a regular-width window and as
    /// a sheet (with the detents `content` sets) in a compact one. `idealWidth` / `idealHeight` size the popover; a
    /// sheet takes the width and detent it always had.
    func pickerPopover(
        isPresented: Binding<Bool>,
        idealWidth: CGFloat = SchedulingPickerPopover.idealWidth,
        idealHeight: CGFloat? = nil,
        @ViewBuilder content: @escaping () -> some View
    ) -> some View {
        popover(isPresented: isPresented) {
            content()
                .dismissesOnEscape()
                .frame(idealWidth: idealWidth, idealHeight: idealHeight)
                .presentationCompactAdaptation(.sheet)
        }
    }
}

enum SchedulingPickerPopover {
    /// A wheel or graphical picker with its title and Done, at a phone's width.
    static let idealWidth: CGFloat = 340
}
