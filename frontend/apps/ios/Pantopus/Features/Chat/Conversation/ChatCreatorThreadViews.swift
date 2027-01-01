//
//  ChatCreatorThreadViews.swift
//  Pantopus
//
//  A creator's thread with a fan: audience strip, quota meter and the upgrade
//  card.
//

import SwiftUI

struct ChatCreatorAudienceStrip: View {
    let context: ChatCreatorThreadContext
    let onOpenAudienceProfile: @MainActor () -> Void

    var body: some View {
        Button(action: onOpenAudienceProfile) {
            HStack(spacing: 10) {
                Icon(.users, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    .frame(width: 28, height: 28)
                    .background(Theme.Color.businessSolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(context.personaName.map { "Creator inbox · \($0)" } ?? "Creator inbox")
                        .font(.system(size: 11.5, weight: .bold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.Color.business)
                        .textCase(.uppercase)
                        .lineLimit(1)
                    // Reach / engagement line only when the caller has real
                    // analytics — there is no per-thread analytics payload.
                    if let summary = context.audienceSummary {
                        Text(summary)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, strokeWidth: 2.4, color: Theme.Color.business)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.business.opacity(0.18), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .padding(.horizontal, Spacing.s3)
        .padding(.top, 10)
        .accessibilityLabel("Open audience profile")
        .accessibilityIdentifier("chatCreatorAudienceStrip")
    }
}

struct ChatCreatorQuotaMeter: View {
    let quota: ChatCreatorQuota

    private var progress: CGFloat {
        guard quota.total > 0 else { return 0 }
        return min(max(CGFloat(quota.used) / CGFloat(quota.total), 0), 1)
    }

    private var fillColor: Color {
        quota.isMaxed ? Theme.Color.error : Theme.Color.primary600
    }

    private var countColor: Color {
        quota.isMaxed ? Theme.Color.error : Theme.Color.appText
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                HStack(spacing: 5) {
                    Icon(.messageSquare, size: 11, strokeWidth: 2.5, color: Theme.Color.business)
                    Text("Replies this week")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
                Text("\(quota.used) of \(quota.total) replies this week")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(countColor)
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(Theme.Color.appSurfaceSunken)
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(fillColor)
                        .frame(width: proxy.size.width * progress)
                }
            }
            .frame(height: 4)
            HStack(spacing: Spacing.s1) {
                Icon(.refreshCw, size: 10, strokeWidth: 2.4, color: Theme.Color.appTextMuted)
                Text(quota.resetCopy)
                    .font(.system(size: 10))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier(quota.isMaxed ? "chatCreatorQuotaMeterMaxed" : "chatCreatorQuotaMeter")
    }
}

struct CreatorQuotaExhaustedPill: View {
    let tierName: String
    let fanName: String
    let total: Int

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertTriangle, size: 12, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("You've used your \(total) weekly \(tierName) replies with \(fanName)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.warningLight).frame(height: 1)
        }
        .accessibilityIdentifier("chatCreatorQuotaExhaustedPill")
    }
}

/// A15.4 `.upgrade-card` — head, optional creator-authored body, perk
/// rows, and the "Not now" / "Send offer" pair. Every string comes from
/// `ChatCreatorUpgradeOffer` (real tier data); nothing is synthesised
/// here, and the whole card is omitted upstream when the offer is nil.
struct CreatorUpgradeFanCard: View {
    let fanName: String
    let currentTierName: String
    let offer: ChatCreatorUpgradeOffer
    let onDismiss: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            head
            if let summary = offer.summary {
                Text(summary)
                    .pantopusTextStyle(.caption)
                    .lineSpacing(5)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !offer.perks.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    ForEach(offer.perks, id: \.self) { perk in
                        HStack(spacing: 6) {
                            Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.success)
                            Text(perk)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextStrong)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(.vertical, 2)
                .accessibilityIdentifier("chatCreatorUpgradeFanPerks")
            }
            actions
            if !offer.canSendOffer {
                Text("Sending upgrade offers isn't available yet.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityIdentifier("chatCreatorUpgradeFanCardUnavailable")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .accessibilityIdentifier("chatCreatorUpgradeFanCard")
    }

    private var head: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.crown, size: 15, strokeWidth: 2.4, color: Theme.Color.warning)
                .frame(width: 30, height: 30)
                .background(Theme.Color.warningLight)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text("Invite \(fanName) to \(offer.tierName)")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    /// Price plus the fan's current tier — both known values, no perk claim.
    private var subtitle: String? {
        guard let price = offer.priceLabel else { return nil }
        return "\(price) · currently on \(currentTierName)"
    }

    private var actions: some View {
        HStack(spacing: 6) {
            Button(action: onDismiss) {
                Text("Not now")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.md)
            .accessibilityIdentifier("chatCreatorUpgradeFanDismiss")
            // Enabled only once a creator→fan upgrade-offer endpoint
            // exists; there is none on the wire today.
            Button {} label: {
                HStack(spacing: 5) {
                    Icon(.send, size: 13, strokeWidth: 2.5, color: Theme.Color.appTextInverse)
                    Text("Send offer")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(offer.canSendOffer ? Theme.Color.warningSolid : Theme.Color.appTextMuted)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .opacity(offer.canSendOffer ? 1 : 0.6)
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.md)
            .disabled(!offer.canSendOffer)
            .accessibilityIdentifier("chatCreatorUpgradeFanSend")
        }
    }
}

/// A15.4 `.lock-row` — sits under the composer while the creator's weekly
/// reply allowance for this fan is spent.
struct CreatorQuotaLockRow: View {
    let tierName: String
    let fanName: String

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.alertTriangle, size: 11, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("\(tierName) cap reached. Upgrade \(fanName) or wait for the reset.")
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .accessibilityIdentifier("chatCreatorQuotaLockRow")
    }
}

struct CreatorTierChip: View {
    let name: String
    let rank: Int

    var body: some View {
        HStack(spacing: 3) {
            if rank >= 4 {
                Icon(.crown, size: 9, strokeWidth: 2.4, color: creatorTierColor(rank: rank))
            } else if rank >= 2 {
                Icon(.shield, size: 9, strokeWidth: 2.4, color: creatorTierColor(rank: rank))
            }
            Text(name.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(creatorTierColor(rank: rank))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(creatorTierBgColor(rank: rank))
        .clipShape(Capsule())
        .accessibilityIdentifier("chatCreatorTierChip")
    }
}

func creatorTierColor(rank: Int) -> Color {
    switch rank {
    case 1:
        Theme.Color.appTextSecondary
    case 2:
        Theme.Color.warning
    case 3:
        Theme.Color.appTextStrong
    case 4:
        Theme.Color.warning
    default:
        Theme.Color.appTextSecondary
    }
}

func creatorTierBgColor(rank: Int) -> Color {
    switch rank {
    case 1:
        Theme.Color.appSurfaceSunken
    case 2:
        Theme.Color.warningBg
    case 3:
        Theme.Color.appSurfaceSunken
    case 4:
        Theme.Color.warningLight
    default:
        Theme.Color.appSurfaceSunken
    }
}
