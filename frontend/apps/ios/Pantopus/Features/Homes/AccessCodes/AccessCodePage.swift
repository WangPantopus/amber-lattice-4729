//
//  AccessCodePage.swift
//  Pantopus
//
//  One access code, open beside the list or the search's results on a big screen (`opensBeside`): the code large enough
//  to read from across the entry, its note, and who can see it. Phones, the closed Duo and narrow windows keep the list,
//  whose row shows and hides the code in place, and the search, whose row opens the editor. The page stands inside the
//  screen's own Face ID check and its cover for the app switcher and screen recording.
//

import SwiftUI

/// The screen that read the codes: the list, or the search.
@MainActor
protocol AccessCodeReader: AnyObject {
    /// Nil while the codes are read, and when they couldn't be.
    func code(_ secretId: String) -> HomeAccessSecretDTO?
    var isReadingCodes: Bool { get }
    /// Why the codes couldn't be read, in the screen's words; nil when they were.
    var readFailure: String? { get }
    func readAgain() async
    var revealedIds: Set<String> { get }
    var canManage: Bool { get }
    /// The page was opened from a row: the others hide. From the list the code shows, as a tap on its row does on a phone;
    /// from the search it stays hidden until Show code.
    func opened(_ secretId: String)
    func toggleReveal(_ secretId: String)
    func copyValue(for secretId: String)
    func editCode(_ secretId: String)
    /// The codes were read again without this one, and the screen has no row to notice it by: the page closes itself.
    func hasLost(_ secretId: String) -> Bool
}

struct AccessCodePage<Reader: AccessCodeReader>: View {
    let viewModel: Reader
    let codeId: String
    @Environment(\.besideList) private var besideList
    /// The screen was told once that the page is open; after that Show and Hide decide.
    @State private var hasOpened = false
    @State private var copies = 0
    @State private var justCopied = false

    var body: some View {
        // The code with its buttons, and past it who can see it and its note.
        TwoPartPage(isOn: viewModel.code(codeId) != nil || viewModel.isReadingCodes) {
            if let code = viewModel.code(codeId) {
                header(code)
                valueCard(code)
            } else if viewModel.isReadingCodes {
                loading
            } else if let failure = viewModel.readFailure {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't show this code",
                    subcopy: failure,
                    cta: EmptyState.CTA(title: "Try again") { await viewModel.readAgain() }
                )
                .accessibilityIdentifier("accessCodePage_failure")
            }
        } rest: {
            if let code = viewModel.code(codeId) {
                about(code)
            } else if viewModel.isReadingCodes {
                Shimmer(height: 60, cornerRadius: Radii.md)
                    .accessibilityHidden(true)
            }
        }
        .onAppear {
            guard !hasOpened else { return }
            hasOpened = true
            viewModel.opened(codeId)
        }
        .onChange(of: viewModel.hasLost(codeId)) { _, isLost in
            if isLost { besideList?.close() }
        }
        .task(id: copies) {
            guard copies > 0 else { return }
            justCopied = true
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            justCopied = false
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("accessCodePage")
    }

    private func header(_ code: HomeAccessSecretDTO) -> some View {
        let category = AccessCategory.from(accessType: code.accessType)
        return HStack(spacing: Spacing.s3) {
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
    }

    /// Its note, who can see it, and Edit.
    @ViewBuilder private func about(_ code: HomeAccessSecretDTO) -> some View {
        if let notes = code.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
            section("Notes", notes)
        }
        let visibility = AccessVisibility(rawValue: code.visibility ?? "") ?? .default
        section(visibility.headline, visibility.subcopy)
        if viewModel.canManage {
            GhostButton(title: "Edit code") { viewModel.editCode(codeId) }
                .accessibilityIdentifier("accessCodePage_edit")
        }
    }

    private func valueCard(_ code: HomeAccessSecretDTO) -> some View {
        let isShown = viewModel.revealedIds.contains(codeId)
        return VStack(spacing: Spacing.s4) {
            // As large as its length lets it stand on one line; a long one (a Wi-Fi password) wraps.
            ViewThatFits(in: .horizontal) {
                value(code, isShown: isShown, size: 56).lineLimit(1)
                value(code, isShown: isShown, size: 42).lineLimit(1)
                value(code, isShown: isShown, size: 32)
            }
            .frame(maxWidth: .infinity, minHeight: 96)
            HStack(spacing: Spacing.s3) {
                GhostButton(title: isShown ? "Hide code" : "Show code") { viewModel.toggleReveal(codeId) }
                    .accessibilityIdentifier("accessCodePage_reveal")
                PrimaryButton(title: justCopied ? "Copied" : "Copy code") {
                    viewModel.copyValue(for: codeId)
                    copies += 1
                }
                .accessibilityIdentifier("accessCodePage_copy")
            }
        }
        .homeFormPreviewCard()
    }

    private func value(_ code: HomeAccessSecretDTO, isShown: Bool, size: CGFloat) -> some View {
        // Not selectable: a system copy would outlast the Copy button's, which clears itself.
        Text(isShown ? code.secretValue : AccessCodesViewModel.mask(for: code.secretValue))
            .scaledFont(size, weight: .semibold, design: .monospaced)
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .speechSpellsOutCharacters(isShown)
            .accessibilityLabel(isShown ? code.secretValue : "Code hidden")
            .accessibilityIdentifier("accessCodePage_value")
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
            Shimmer(height: 192, cornerRadius: Radii.lg)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading access code")
    }
}
