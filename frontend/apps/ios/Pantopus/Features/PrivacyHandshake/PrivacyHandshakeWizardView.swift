//
//  PrivacyHandshakeWizardView.swift
//  Pantopus
//
//  T3.4 Privacy Handshake — composes WizardShell + step bodies + the
//  persona preview card. The visitor reaches this surface by tapping
//  Follow on a Public Profile they don't yet follow.
//

// swiftlint:disable type_body_length

import SwiftUI

public struct PrivacyHandshakeWizardView: View {
    @State private var viewModel: PrivacyHandshakeViewModel
    @Environment(\.openURL) private var systemOpenURL
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The width the tiers share, for cards side by side on a big screen.
    @State private var tiersWidth: CGFloat = 0
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 680

    public init(viewModel: PrivacyHandshakeViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        WizardShell(model: viewModel) {
            stepContent
        }
        .task { await viewModel.load() }
        .onChange(of: checkoutUrlIfActive) { _, url in
            if let url, let resolved = URL(string: url) {
                systemOpenURL(resolved)
            }
        }
        // Half folded like a book, the steps keep to one page of the iPhone Duo.
        .readableColumnBesideFold()
        .accessibilityIdentifier("privacyHandshake")
        // On an iPad a card, one height for every step so Continue stays put; grows with the text size. Said here for
        // both places that open it (a profile, a Beacon). Phones ignore it.
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
    }

    /// `nil` everywhere except when the wizard has just transitioned
    /// to `.opensCheckout`. `onChange` then fires the system browser.
    private var checkoutUrlIfActive: String? {
        guard case let .ready(content) = viewModel.state,
              case let .opensCheckout(url) = content.step else { return nil }
        return url
    }

    @ViewBuilder
    private var stepContent: some View {
        switch viewModel.state {
        case .loading:
            loadingFrame
        case let .ready(content):
            VStack(alignment: .leading, spacing: Spacing.s5) {
                personaPreview(content.persona)
                switch content.step {
                case .handleEntry: handleStepBody(content)
                case .tierSelection, .submitting: tierStepBody(content)
                case .opensCheckout: opensCheckoutBody(content)
                case .completedFree: completedFreeBody(content)
                case .alreadyMember: alreadyMemberBody(content)
                }
            }
        case let .error(message):
            errorFrame(message: message)
        }
    }

    // MARK: - Persona preview

    private func personaPreview(_ persona: HandshakePersonaPreview) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            ZStack {
                Circle().fill(Theme.Color.primary50).frame(width: 52, height: 52)
                Text(persona.displayName.prefix(1).uppercased())
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(persona.displayName)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("@\(persona.handle)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text("\(persona.followerCount) \(persona.audienceLabel.lowercased())")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let bio = persona.bio, !bio.isEmpty {
                    Text(bio)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.top, Spacing.s1)
                        .lineLimit(3)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityIdentifier("privacyHandshakePersona")
    }

    // MARK: - Step 1: handle entry

    private func handleStepBody(_ content: HandshakeReadyContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            sectionTitle("Choose your fan handle")
            Text("This is what \(content.persona.displayName) sees about you. They never see your local identity.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            handleField(content)
            if content.handle.matchesUsername {
                usernameAcknowledgementRow(content)
            }
            platformTrustNote
        }
    }

    private func handleField(_ content: HandshakeReadyContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack {
                Text("@")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField("yourhandle", text: Binding(
                    get: { content.handle.value },
                    set: { viewModel.setHandle($0) }
                ))
                .font(Theme.Font.small)
                .foregroundStyle(Theme.Color.appText)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .disabled(content.handle.locked)
                .accessibilityIdentifier("privacyHandshakeHandleField")
                if content.handle.locked {
                    Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                        .allowsHitTesting(false)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(height: 44)
            .typesInFieldOnTap()
            .background(content.handle.locked ? Theme.Color.appSurfaceSunken : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(
                        content.handle.error != nil ? Theme.Color.error : Theme.Color.appBorder,
                        lineWidth: 1
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            if let error = content.handle.error {
                Text(error)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
            } else {
                Text("3–40 letters, numbers, dots, dashes, or underscores.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
    }

    private func usernameAcknowledgementRow(_ content: HandshakeReadyContent) -> some View {
        HStack(alignment: .top, spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                    .stroke(
                        content.handle.acknowledgedUsingUsername
                            ? Theme.Color.primary600
                            : Theme.Color.appBorderStrong,
                        lineWidth: 2
                    )
                    .frame(width: 18, height: 18)
                if content.handle.acknowledgedUsingUsername {
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(Theme.Color.primary600)
                        .frame(width: 18, height: 18)
                    Icon(.check, size: 12, color: Theme.Color.appTextInverse)
                }
            }
            .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                Text("Use my Pantopus username as my fan handle")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("This intentionally links your local and public profiles for this creator.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s0)
        }
        .contentShape(Rectangle())
        .pointerRowHoverPastEdges(vertical: 6)
        .onTapGesture {
            viewModel.setAcknowledgedUsingUsername(!content.handle.acknowledgedUsingUsername)
        }
        .accessibilityIdentifier("privacyHandshakeUsernameAck")
    }

    private var platformTrustNote: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.lock, size: 16, color: Theme.Color.primaryInk)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                Text("Your private account stays private")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Pantopus never shares your email, phone, address, or local profile with this creator.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: - Step 2: tier selection

    private func tierStepBody(_ content: HandshakeReadyContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            sectionTitle("Pick a tier")
            Text("You can change or cancel any time.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            tierPicker(content)
                .frame(minWidth: 0, maxWidth: .infinity)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { tiersWidth = $0 }
            handleEchoCard(content)
        }
    }

    /// The tiers one under the other; on a big screen side by side, as many as fit in full rows (four across or two by
    /// two, never three and one).
    @ViewBuilder
    private func tierPicker(_ content: HandshakeReadyContent) -> some View {
        let tiers = content.tierOptions
        let across = tiersAcross(tiers.count)
        VStack(spacing: 10) {
            if across == 1 {
                ForEach(tiers) { tier in
                    tierButton(tier, isSelected: content.selectedTierRank == tier.rank, asCard: false)
                }
            } else {
                ForEach(Array(stride(from: 0, to: tiers.count, by: across)), id: \.self) { start in
                    HStack(spacing: 10) {
                        ForEach(tiers[start..<min(start + across, tiers.count)]) { tier in
                            tierButton(tier, isSelected: content.selectedTierRank == tier.rank, asCard: true)
                        }
                    }
                    // As tall as the row's tallest card.
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func tiersAcross(_ count: Int) -> Int {
        guard WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize, count > 1 else { return 1 }
        let fitting = max(1, min(count, Int((tiersWidth + 10) / 200)))
        return (1...fitting).last { count.isMultiple(of: $0) } ?? 1
    }

    private func tierButton(_ tier: HandshakeTierOption, isSelected: Bool, asCard: Bool) -> some View {
        Button {
            viewModel.selectTier(rank: tier.rank)
        } label: {
            Group {
                if asCard {
                    tierCardLabel(tier, isSelected: isSelected)
                } else {
                    tierRowLabel(tier, isSelected: isSelected)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, maxHeight: asCard ? .infinity : nil, alignment: asCard ? .topLeading : .leading)
            .background(isSelected ? Theme.Color.primary50 : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: isSelected ? 2 : 1
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .accessibilityIdentifier("privacyHandshakeTier_\(tier.rank)")
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    private func tierRowLabel(_ tier: HandshakeTierOption, isSelected: Bool) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            tierRadio(isSelected: isSelected)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(tier.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Text(tier.priceLabel)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(tier.isFree ? Theme.Color.success : Theme.Color.appText)
                }
                tierDescription(tier)
            }
        }
    }

    /// The same words in a narrow card: the price under the name.
    private func tierCardLabel(_ tier: HandshakeTierOption, isSelected: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Text(tier.name)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s0)
                tierRadio(isSelected: isSelected)
            }
            Text(tier.priceLabel)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(tier.isFree ? Theme.Color.success : Theme.Color.appText)
            tierDescription(tier)
                .multilineTextAlignment(.leading)
        }
    }

    private func tierRadio(isSelected: Bool) -> some View {
        ZStack {
            Circle()
                .stroke(isSelected ? Theme.Color.primary600 : Theme.Color.appBorderStrong, lineWidth: 2)
                .frame(width: 22, height: 22)
            if isSelected {
                Circle().fill(Theme.Color.primary600).frame(width: 12, height: 12)
            }
        }
    }

    @ViewBuilder
    private func tierDescription(_ tier: HandshakeTierOption) -> some View {
        if let desc = tier.description, !desc.isEmpty {
            Text(desc)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private func handleEchoCard(_ content: HandshakeReadyContent) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.userPlus, size: 16, color: Theme.Color.primaryInk)
            Text("Following as ")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text("@\(content.handle.value)")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
        }
        .padding(10)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    // MARK: - Terminal states

    private func opensCheckoutBody(_: HandshakeReadyContent) -> some View {
        VStack(spacing: Spacing.s4) {
            ProgressView().tint(Theme.Color.primary600).scaleEffect(1.4)
            Text("Opening Stripe Checkout…")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("Finish your subscription in the browser, then come back here.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s10)
        .accessibilityIdentifier("privacyHandshakeCheckout")
    }

    private func completedFreeBody(_ content: HandshakeReadyContent) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.check, size: 36, color: Theme.Color.success)
                .frame(width: 64, height: 64)
                .background(Theme.Color.successBg)
                .clipShape(Circle())
            Text("You're following \(content.persona.displayName)")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            Text("Updates from this creator will show up in your feed. We'll never reveal your local profile.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
        .accessibilityIdentifier("privacyHandshakeSuccess")
    }

    private func alreadyMemberBody(_ content: HandshakeReadyContent) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.star, size: 36, color: Theme.Color.primaryInk)
                .frame(width: 64, height: 64)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text("You already follow \(content.persona.displayName)")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            Text("Open your profile to manage notifications or change your handle for this creator.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
        .accessibilityIdentifier("privacyHandshakeAlreadyMember")
    }

    // MARK: - Loading + error

    private var loadingFrame: some View {
        VStack(spacing: Spacing.s3) {
            Shimmer(height: 72, cornerRadius: 14)
            Shimmer(height: 44, cornerRadius: 10)
            Shimmer(height: 88, cornerRadius: Radii.lg)
        }
        .accessibilityIdentifier("privacyHandshakeLoading")
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: 10) {
            Icon(.alertCircle, size: 36, color: Theme.Color.error)
            Text("Couldn't open the handshake")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await viewModel.load() }
            } label: {
                Text("Try again")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(height: 36)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityIdentifier("privacyHandshakeRetry")
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
        .accessibilityIdentifier("privacyHandshakeError")
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 16, weight: .bold))
            .foregroundStyle(Theme.Color.appText)
    }
}

#Preview {
    PrivacyHandshakeWizardView(
        viewModel: PrivacyHandshakeViewModel(personaHandle: "mayabuilds")
    )
}
