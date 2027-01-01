//
//  ChatFanThreadViews.swift
//  Pantopus
//
//  A fan's thread with a creator: membership, the quota gate, openers and the
//  upgrade sheet.
//

import SwiftUI

struct FanMembershipStripe: View {
    let entitlement: ChatFanEntitlement
    let onManage: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Icon(.crown, size: 10, strokeWidth: 2.6, color: Theme.Color.warning)
                Text(entitlement.currentTier.uppercased())
                    .font(.system(size: 9.5, weight: .bold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.Color.warning)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.warningBg)
            .clipShape(Capsule())

            HStack(spacing: Spacing.s1) {
                Icon(.calendar, size: 11, color: Theme.Color.appTextMuted)
                Text("renews ")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(entitlement.renewsOn)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onManage) {
                HStack(spacing: 3) {
                    Text("Manage")
                    Icon(.chevronRight, size: 11, strokeWidth: 2.5, color: Theme.Color.primaryInk)
                }
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatFanManageMembership")
        }
        .padding(.leading, 14)
        .padding(.trailing, Spacing.s2)
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .accessibilityIdentifier("chatFanMembershipStripe")
    }
}

struct FanQuotaGate: View {
    let entitlement: ChatFanEntitlement
    let onUpgrade: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                Icon(.messageSquare, size: 11, strokeWidth: 2.4, color: gateColor)
                Text("\(entitlement.messagesLeft)")
                    .font(.system(size: 11, weight: .heavy))
                Text("of \(entitlement.messageLimit) left")
                    .font(.system(size: 10.5, weight: .bold))
            }
            .foregroundStyle(gateColor)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(entitlement.canReply ? Theme.Color.infoBg : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(entitlement.canReply ? Theme.Color.infoLight : Theme.Color.warningLight, lineWidth: 1)
            )
            .clipShape(Capsule())

            Text(entitlement.requiredReplyTier.map { "\($0) required" } ?? entitlement.resetCopy)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(1)
            Spacer(minLength: Spacing.s0)
            Button(action: onUpgrade) {
                HStack(spacing: 3) {
                    Text("Upgrade")
                    Icon(.arrowUpRight, size: 11, strokeWidth: 2.5, color: Theme.Color.primaryInk)
                }
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("chatFanQuotaUpgrade")
        }
        .padding(.leading, 14)
        .padding(.trailing, Spacing.s2)
        .frame(height: 50)
        .background(entitlement.canReply ? Theme.Color.appSurface : Theme.Color.warningBg)
        .overlay(alignment: .top) {
            Rectangle().fill(entitlement.canReply ? Theme.Color.appBorder : Theme.Color.warningLight).frame(height: 1)
        }
        .accessibilityIdentifier("chatFanQuotaGate")
    }

    private var gateColor: Color {
        entitlement.canReply ? Theme.Color.primary700 : Theme.Color.warning
    }
}

struct FanQuotaHero: View {
    let entitlement: ChatFanEntitlement

    var body: some View {
        HStack(spacing: 6) {
            Icon(.messageSquare, size: 13, strokeWidth: 2.5, color: Theme.Color.primaryInkStrong)
            Text("\(entitlement.messageLimit) messages")
                .font(.system(size: 12, weight: .heavy))
                .foregroundStyle(Theme.Color.primaryInkStrong)
            Text("this period")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInkStrong)
            Text("·")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.primary300)
            Text(entitlement.resetCopy)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 6)
        .background(Theme.Color.infoBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                .stroke(Theme.Color.infoLight, lineWidth: 1)
        )
        .clipShape(Capsule())
        .accessibilityIdentifier("chatFanQuotaHero")
    }
}

struct FanOpeners: View {
    let onSelect: @MainActor (String) -> Void

    /// Persona-neutral openers. The design's copy is sourdough-specific
    /// fixture text; there is no per-persona suggested-prompt payload on
    /// the wire, so these stay generic rather than pretending to know what
    /// this creator is about.
    private let openers: [FanOpener] = [
        FanOpener(
            id: "question",
            icon: .helpCircle,
            label: "Ask a question",
            title: "I have a question about"
        ),
        FanOpener(
            id: "photo",
            icon: .image,
            label: "Share something",
            title: "Sending a photo for your feedback"
        ),
        FanOpener(
            id: "hello",
            icon: .messageSquare,
            label: "Say hi",
            title: "Just joined — happy to be here!"
        )
    ]

    var body: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(openers, id: \.id) { opener in
                Button {
                    onSelect(opener.title)
                } label: {
                    HStack(spacing: 10) {
                        Icon(opener.icon, size: 14, color: Theme.Color.business)
                            .frame(width: 30, height: 30)
                            .background(Theme.Color.businessBg)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(opener.label.uppercased())
                                .font(.system(size: 9.5, weight: .bold))
                                .tracking(0.6)
                                .foregroundStyle(Theme.Color.appTextMuted)
                            Text(opener.title)
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                        Spacer(minLength: Spacing.s0)
                        Icon(.chevronRight, size: 14, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 50)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: Radii.lg)
                .accessibilityIdentifier("chatFanOpener_\(opener.id)")
            }
        }
        .accessibilityIdentifier("chatFanOpeners")
    }
}

struct FanOpener: Identifiable {
    let id: String
    let icon: PantopusIcon
    let label: String
    let title: String
}

struct FanTierUpgradePromptSheet: View {
    let entitlement: ChatFanEntitlement

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack(spacing: Spacing.s3) {
                Icon(.lock, size: 20, color: Theme.Color.primaryInk)
                    .frame(width: 44, height: 44)
                    .background(Theme.Color.primary50)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 3) {
                    Text("Upgrade to \(entitlement.requiredReplyTier ?? "Silver")")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Your \(entitlement.currentTier) support does not unlock this reply yet.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }

            VStack(alignment: .leading, spacing: 10) {
                FanUpgradeBenefit(icon: .messageSquare, title: "Read tier-locked replies")
                FanUpgradeBenefit(icon: .arrowUpRight, title: "Reply without the current tier gate")
                FanUpgradeBenefit(icon: .crown, title: "Keep supporting this creator")
            }

            Button {} label: {
                Text("Upgrade membership")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("chatFanUpgradeConfirm")
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s6)
        .background(Theme.Color.appSurface)
        .dismissesOnEscape()
        .accessibilityIdentifier("chatFanUpgradePromptSheet")
    }
}

struct FanUpgradeBenefit: View {
    let icon: PantopusIcon
    let title: String

    var body: some View {
        HStack(spacing: 10) {
            Icon(icon, size: 14, color: Theme.Color.primaryInk)
                .frame(width: 28, height: 28)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextStrong)
        }
    }
}
