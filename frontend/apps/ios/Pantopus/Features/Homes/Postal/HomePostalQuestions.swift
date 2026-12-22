//
//  HomePostalQuestions.swift
//  Pantopus
//
//  The mail check's two questions. A phone and the closed Duo ask from the
//  screen; an iPad and the open Duo at the button that asks (`DialogPlace`).
//

import SwiftUI

/// "Request a postcard to this address?"
struct PostcardRequestQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let place: DialogPlace
    let address: String
    let request: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Request a postcard to this address?",
            isPresented: place.isPresented(isAsked ? "mail" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button("Request postcard") { request() }
                .accessibilityIdentifier("homePostalConfirmMail")
        } message: {
            Text(address)
        }
    }
}

/// "Discard this attempt?"
struct PostcardDiscardQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let place: DialogPlace
    let discard: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Discard this attempt?",
            isPresented: place.isPresented(isAsked ? "discard" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button("Discard", role: .destructive) { discard() }
                .accessibilityIdentifier("homePostalConfirmCancel")
        } message: {
            Text("If it already went through, it stays. Discarding can't recall a postcard that's already been mailed.")
        }
    }
}
