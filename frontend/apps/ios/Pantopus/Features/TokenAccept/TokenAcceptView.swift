//
//  TokenAcceptView.swift
//  Pantopus
//
//  T3.5 Token / Accept screen. Single-decision layout: persona/
//  sender header, role + benefits card, safety band, sticky CTAs.
//  Reached from the `pantopus://invite/:token` deep link.
//

// swiftlint:disable large_tuple type_body_length

import SwiftUI

public struct TokenAcceptView: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    @State private var viewModel: TokenAcceptViewModel
    @State private var visible = false
    /// The offer's width, which says whether it has two columns.
    @State private var width: CGFloat = 0

    public init(viewModel: TokenAcceptViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            content
        }
        .closesOnEscape { viewModel.close() }
        .background(Theme.Color.appBg)
        .task { visible = true
            await viewModel.load()
        }
        .onDisappear { visible = false
            viewModel.suspend()
        }
        .onChange(of: scenePhase) { _, phase in
            guard visible else { return }
            if phase == .active { Task { await viewModel.load() } } else { viewModel.suspend() }
        }
        .onChange(of: viewModel.sessionIsCurrent) { _, current in
            if !current, visible { viewModel.suspend()
                Task { await viewModel.load() }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tokenAccept")
    }

    private var topBar: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout())
        return layout {
            Button { viewModel.close() } label: {
                Text("Close")
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .accessibilityIdentifier("tokenAcceptClose")
            if !dynamicTypeSize.isAccessibilitySize { Spacer() }
            Text("Invitation")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if !dynamicTypeSize.isAccessibilitySize {
                Spacer()
                Color.clear.frame(width: 36, height: 36)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s3)
        .frame(minHeight: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Close in its top-left corner.
        .topBarSpansWindow()
    }

    @ViewBuilder
    private var content: some View {
        if let model = viewModel.homeDecision {
            HomeInvitationDecisionView(model: model, onClose: viewModel.close) { await viewModel.load() }
                .id(ObjectIdentifier(model))
        } else {
            switch viewModel.state {
            case .loading:
                loadingFrame
            case let .ready(offer), let .accepting(offer):
                // One case, so the page stays where it is scrolled to while the answer is sent.
                offerBody(offer, submitting: isSubmitting)
            case let .accepted(offer, message):
                acceptedFrame(offer: offer, message: message)
            case .declined:
                declinedFrame
            case .wrongAccount:
                expiredFrame(
                    message: "This invitation was sent to a different email address. Close this invitation, "
                        + "sign in with the invited email, then open the link again.",
                    title: "Use the invited account",
                    identifier: "tokenAcceptWrongAccount"
                )
            case let .expired(message):
                expiredFrame(message: message)
            case let .error(message):
                errorFrame(message: message)
            }
        }
    }

    // MARK: - Offer body

    private func offerBody(_ offer: TokenAcceptOffer, submitting: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            ScrollView {
                // Where the page holds two columns: the invitation, its safety note and when it ends on the left, the
                // role and what comes with it on the right. One column (phones, narrow windows) keeps this order.
                WideColumns {
                    headerCard(offer)
                        .placeColumn(.leading, order: 0)
                    roleCard(offer)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                    if !offer.benefits.isEmpty {
                        benefitsCard(offer)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.trailing, order: 2)
                    }
                    safetyBand(offer.safetyBand)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.leading, order: 3)
                    if let expiry = offer.expiry {
                        expiryCard(text: expiry)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.leading, order: 4)
                    }
                    // Two columns end well above a tall window's foot: the answer stands under what is offered.
                    if hasTwoColumns {
                        stickyCTAs(offer: offer, submitting: submitting)
                            .padding(.top, Spacing.s5)
                            .placeColumn(.trailing, order: 5)
                    }
                }
                .wideColumnsMargins()
                .padding(.vertical, Spacing.s4)
                // The stack's last spacing and its closing spacer.
                .padding(.bottom, Spacing.s4 + Spacing.s8)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            if !hasTwoColumns { stickyCTAs(offer: offer, submitting: submitting) }
        }
        // On an iPad window that holds two columns the invitation takes the window's whole width.
        .wideColumnsScreen()
        .accessibilityIdentifier("tokenAcceptOffer")
    }

    private var isSubmitting: Bool {
        if case .accepting = viewModel.state { true } else { false }
    }

    private var hasTwoColumns: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    private func headerCard(_ offer: TokenAcceptOffer) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            inviteTypeChip(offer.inviteType)
            Text(offer.sender)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(offer.title)
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            HStack(spacing: 6) {
                Icon(.home, size: 14, color: Theme.Color.appTextSecondary)
                Text(offer.venue)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            HStack(spacing: 6) {
                Icon(.user, size: 12, color: Theme.Color.primaryInk)
                Text(offer.identityChip.label)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.primary50)
            .clipShape(Capsule())
            .accessibilityIdentifier("tokenAcceptIdentityChip")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func inviteTypeChip(_ type: InviteType) -> some View {
        let badge = inviteTypeBadge(type)
        return Text(badge.label.uppercased())
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(badge.fg)
            .kerning(0.8)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(badge.bg)
            .clipShape(Capsule())
            .accessibilityIdentifier("tokenAcceptTypeChip")
    }

    private func roleCard(_ offer: TokenAcceptOffer) -> some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            ZStack {
                Circle().fill(Theme.Color.primary50).frame(width: 40, height: 40)
                Icon(.userPlus, size: 20, color: Theme.Color.primaryInk)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("Role offered")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .kerning(0.6)
                Text(offer.roleOffered)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            Spacer()
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("tokenAcceptRoleCard")
    }

    private func benefitsCard(_ offer: TokenAcceptOffer) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("WHAT YOU GET")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .kerning(0.6)
            ForEach(offer.benefits, id: \.self) { benefit in
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.check, size: 14, color: Theme.Color.success)
                        .padding(.top, 2)
                    Text(benefit)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("tokenAcceptBenefits")
    }

    private func safetyBand(_ band: SafetyBand) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(band.icon, size: 16, color: Theme.Color.primaryInk)
                .padding(.top, 1)
            Text(band.text)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityIdentifier("tokenAcceptSafetyBand")
    }

    private func expiryCard(text: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 14, color: Theme.Color.warning)
            Text(text)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.warning)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Theme.Color.warningBg)
        .clipShape(Capsule())
        .accessibilityIdentifier("tokenAcceptExpiry")
    }

    /// The two answers: a bar at the foot of one column, the last part of the right one of two.
    private func stickyCTAs(offer: TokenAcceptOffer, submitting: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            if !hasTwoColumns { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
            HStack(spacing: Spacing.s3) {
                Button {
                    Task { await viewModel.decline() }
                } label: {
                    Text(offer.secondaryCtaLabel)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .pointerLift(cornerRadius: 10)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("tokenAcceptDecline")
                .disabled(submitting)
                Button {
                    Task { await viewModel.accept() }
                } label: {
                    HStack(spacing: 6) {
                        if submitting {
                            ProgressView().tint(Theme.Color.appTextInverse)
                        }
                        Text(submitting ? "Saving…" : offer.primaryCtaLabel)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .pointerLift(cornerRadius: 10)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("tokenAcceptAccept")
                .disabled(submitting)
            }
            // Buttons, not a banner, across a wide iPad window; half folded like a book, on one side of the Duo's fold.
            .padBottomActionWidth()
            .besideFold()
            .padding(hasTwoColumns ? Spacing.s0 : Spacing.s4)
            .background(hasTwoColumns ? Color.clear : Theme.Color.appSurface)
        }
    }

    // MARK: - States

    private var loadingFrame: some View {
        ScrollView {
            // The answer's own places: the invitation on the left, the role and what comes with it on the right.
            WideColumns {
                Shimmer(height: 130, cornerRadius: 14)
                    .placeColumn(.leading, order: 0)
                Shimmer(height: 80, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                Shimmer(height: 120, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 2)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
        .accessibilityIdentifier("tokenAcceptLoading")
    }

    private func acceptedFrame(offer _: TokenAcceptOffer, message: String) -> some View {
        VStack(spacing: 14) {
            Icon(.check, size: 36, color: Theme.Color.success)
                .frame(width: 72, height: 72)
                .background(Theme.Color.successBg)
                .clipShape(Circle())
            Text("You're in")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s8)
        }
        .inviteResult()
        .accessibilityIdentifier("tokenAcceptAccepted")
    }

    private var declinedFrame: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.x, size: 32, color: Theme.Color.appTextSecondary)
            Text("Invitation declined")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text("The decision is recorded. Message delivery is separate; you can be invited again.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s8)
        }
        .inviteResult()
        .accessibilityIdentifier("tokenAcceptDeclined")
    }

    private func expiredFrame(
        message: String,
        title: String = "Link no longer valid",
        identifier: String = "tokenAcceptExpiredFrame"
    ) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.alertCircle, size: 36, color: Theme.Color.warning)
            Text(title)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s8)
        }
        .inviteResult()
        .accessibilityIdentifier(identifier)
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.alertCircle, size: 36, color: Theme.Color.error)
            Text("Couldn't load this invite")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13))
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
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("tokenAcceptRetry")
        }
        .inviteResult()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tokenAcceptError")
    }

    // MARK: - Helpers

    private func inviteTypeBadge(_ type: InviteType) -> (label: String, bg: Color, fg: Color) {
        let bg: Color
        let fg: Color
        let label: String
        switch type {
        case .homeInvite:
            bg = Theme.Color.successBg
            fg = Theme.Color.success
            label = "Home invite"
        case .leaseInvite:
            bg = Theme.Color.successBg
            fg = Theme.Color.success
            label = "Lease invite"
        case .businessSeat:
            bg = Theme.Color.businessBg
            fg = Theme.Color.business
            label = "Business seat"
        case .guestPass:
            bg = Theme.Color.warningBg
            fg = Theme.Color.warning
            label = "Guest pass"
        }
        return (label, bg, fg)
    }
}

private extension View {
    /// How an invitation ended, alone in the middle of its page. On a big screen its lines are no longer than a card's,
    /// and it stands beside the fold of a half-folded Duo; phones center it as before.
    func inviteResult() -> some View {
        padBottomActionWidth().centeredClearOfFold()
    }
}

#Preview {
    TokenAcceptView(viewModel: TokenAcceptViewModel(token: "demo-token"))
}
