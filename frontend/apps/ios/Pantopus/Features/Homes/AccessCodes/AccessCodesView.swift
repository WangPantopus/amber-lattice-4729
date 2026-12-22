//
//  AccessCodesView.swift
//  Pantopus
//
//  T6.4a — Thin wrapper around `ListOfRowsView`. The chrome (chip strip,
//  card-style sections, secondary-create FAB tinted home-green, 2-line
//  top bar with the home subtitle) is delivered by the shared shell;
//  this view only adds the transient toast overlay because the shell
//  doesn't host one yet.
//

import SwiftUI

struct AccessCodesView: View {
    @State private var viewModel: AccessCodesViewModel
    @State private var isVisible = false
    @State private var needsForegroundRead = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    init(viewModel: AccessCodesViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        SensitiveScreenGuard(reason: AccessCodesCopy.guardReason, onRejected: dismiss.callAsFunction) {
            guardedBody
        }
    }

    private var guardedBody: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensBeside(placeholder: "Pick a code to see it here.", icon: .keyRound) { row in
                AnyView(AccessCodePage(viewModel: viewModel, codeId: row.id))
            }
            .accessibilityIdentifier(AccessCodesA11y.screen)
            .onAppear {
                isVisible = true
                needsForegroundRead = false
            }
            .onDisappear {
                isVisible = false
                viewModel.suspend()
            }
            .onChange(of: scenePhase) { _, phase in
                guard isVisible else { return }
                if phase == .background {
                    needsForegroundRead = true
                    viewModel.suspend()
                } else if phase == .active, needsForegroundRead {
                    needsForegroundRead = false
                    Task { await viewModel.load() }
                }
            }
            .sensitiveScreen()
            .overlay(alignment: .bottom) {
                if let message = viewModel.toastMessage {
                    AccessCodesToast(message: message)
                        .padding(.bottom, Spacing.s12)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .accessibilityIdentifier(AccessCodesA11y.toast)
                }
            }
            .pantopusAnimation(.componentState, value: viewModel.toastMessage)
    }
}

/// Compact "code copied" toast — dark pill, white text, check icon.
/// Mirrors the Android `Snackbar` style used elsewhere in the app.
private struct AccessCodesToast: View {
    let message: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.check, size: 14, color: Theme.Color.appSurface)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appSurface)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(
            Capsule(style: .continuous)
                .fill(Theme.Color.appTextStrong)
        )
        .shadow(color: Color.black.opacity(0.18), radius: 12, x: 0, y: 6)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(message)
    }
}
