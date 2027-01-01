//
//  StorefrontNotice.swift
//  Pantopus
//
//  What a shop's page has to say before anything is ordered: closed, a coupon waiting, or that what it sells couldn't be read.
//

import SwiftUI

/// A line that needs reading, in a tinted box.
@MainActor
struct StorefrontNotice: View {
    enum Tone {
        case info, warning, error, success
    }

    let icon: PantopusIcon
    /// What happened, in bold over the text.
    var title: String?
    let text: String
    var tone: Tone = .info

    private var ink: Color {
        switch tone {
        case .info: Theme.Color.business
        case .warning: Theme.Color.warningStrong
        case .error: Theme.Color.error
        case .success: Theme.Color.success
        }
    }

    private var fill: Color {
        switch tone {
        case .info: Theme.Color.businessBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        case .success: Theme.Color.successBg
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: ink)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                if let title {
                    Text(title)
                        .scaledFont(14, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Text(text)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(fill, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// What can be ordered couldn't be read: its items where at least they could be, and never a shop with nothing to sell.
@MainActor
struct StorefrontUnread: View {
    let storefront: Storefront
    let actions: StorefrontActions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            BizSectionHeader(title: "What it sells")
            StorefrontNotice(
                icon: .info,
                text: storefront.items.isEmpty
                    ? "We couldn't load what they sell."
                    : "We couldn't check what is in stock, so nothing can be ordered at the moment."
            )
            Button("Try again", action: actions.onReload)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .buttonStyle(.plain)
                .accessibilityIdentifier("storefront.reload")
            if !storefront.items.isEmpty { StorefrontRows(items: storefront.items, actions: actions) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storefront.unread")
    }
}
