//
//  BusinessHiddenSubTab.swift
//  Pantopus
//
//  A Business Mode sub-tab stays open behind the one picked, so going back keeps where it was. On a big screen it can
//  have a conversation open beside its list, and that one leaves with it: hidden but still there, it would mark what
//  arrives as read and hold its notices back. The words being written are kept, as whenever a conversation is left.
//

import SwiftUI

extension EnvironmentValues {
    /// This screen is a Business Mode sub-tab behind another one.
    @Entry var isHiddenSubTab = false
}

extension View {
    /// There only while its sub-tab shows, and made anew when the sub-tab is back.
    func leavesWithItsSubTab() -> some View {
        modifier(LeavesWithItsSubTab())
    }
}

private struct LeavesWithItsSubTab: ViewModifier {
    @Environment(\.isHiddenSubTab) private var isHidden

    func body(content: Content) -> some View {
        if isHidden {
            Color.clear
        } else {
            content
        }
    }
}
