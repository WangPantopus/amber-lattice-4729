//
//  AccessCodePage.swift
//  Pantopus
//
//  One access code, open beside the list on a big screen (`ListOfRowsView.opensBeside`): the code large enough to read
//  from across the entry, its note, and who can see it. Phones, the closed Duo and narrow windows keep the list, whose
//  row shows and hides the code in place. The page stands inside the list's own Face ID check and its cover for the app
//  switcher and screen recording.
//

import SwiftUI

struct AccessCodePage: View {
    let viewModel: AccessCodesViewModel
    let codeId: String
    /// The row was tapped to read its code, as on a phone; after that Show and Hide decide.
    @State private var hasShown = false

    var body: some View {
        ScrollView {
            Group {
                if let code = viewModel.code(codeId) {
                    page(code)
                } else if case .loading = viewModel.state {
                    loading
                }
            }
            .padding(Spacing.s5)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.Color.appBg)
        .onAppear {
            guard !hasShown else { return }
            hasShown = true
            viewModel.showOnly(codeId)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("accessCodePage")
    }

    private func page(_ code: HomeAccessSecretDTO) -> some View {
        let category = AccessCategory.from(accessType: code.accessType)
        return VStack(alignment: .leading, spacing: Spacing.s5) {
            HStack(spacing: Spacing.s3) {
                Icon(category.icon, size: 26, color: category.foreground)
                    .frame(width: 52, height: 52)
                    .background(category.background, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(code.label)
                        .pantopusTextStyle(.h3)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(category.label)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            valueCard(code)
            if let notes = code.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
                section("Notes", notes)
            }
            let visibility = AccessVisibility(rawValue: code.visibility ?? "") ?? .default
            section(visibility.headline, visibility.subcopy)
            if viewModel.canManage {
                GhostButton(title: "Edit code") { viewModel.openKebab(for: codeId) }
                    .accessibilityIdentifier("accessCodePage_edit")
            }
        }
    }

    private func valueCard(_ code: HomeAccessSecretDTO) -> some View {
        let isShown = viewModel.revealedIds.contains(codeId)
        return VStack(spacing: Spacing.s4) {
            // Not selectable: a system copy would outlast the Copy button's, which clears itself.
            Text(isShown ? code.secretValue : AccessCodesViewModel.mask(for: code.secretValue))
                .scaledFont(32, weight: .semibold, design: .monospaced)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 72)
                .speechSpellsOutCharacters(isShown)
                .accessibilityLabel(isShown ? code.secretValue : "Code hidden")
                .accessibilityIdentifier("accessCodePage_value")
            HStack(spacing: Spacing.s3) {
                GhostButton(title: isShown ? "Hide code" : "Show code") { viewModel.toggleReveal(codeId) }
                    .accessibilityIdentifier("accessCodePage_reveal")
                PrimaryButton(title: "Copy code") { viewModel.copyValue(for: codeId) }
                    .accessibilityIdentifier("accessCodePage_copy")
            }
        }
        .homeFormPreviewCard()
    }

    private func section(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(title)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(text)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// The codes are read again after the app was away: the page keeps its shape meanwhile.
    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            HStack(spacing: Spacing.s3) {
                Shimmer(width: 52, height: 52, cornerRadius: Radii.md)
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Shimmer(width: 160, height: 20, cornerRadius: Radii.sm)
                    Shimmer(width: 80, height: 13, cornerRadius: Radii.sm)
                }
            }
            Shimmer(height: 168, cornerRadius: Radii.lg)
            Shimmer(height: 60, cornerRadius: Radii.md)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading access code")
    }
}
