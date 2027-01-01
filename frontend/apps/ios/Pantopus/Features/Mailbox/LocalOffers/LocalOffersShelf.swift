//
//  LocalOffersShelf.swift
//  Pantopus
//
//  The "Local Offers" shelf (Wave E, decision E1): one calm, collapsible card
//  under the Home drawer's Incoming mail, holding the morning round's offers
//  from verified businesses nearby. It is never part of the mail above it and
//  never counts in the Mail badge: its own quiet pill says how many are new.
//  Drawn only while the server sends `local_offers_shelf`.
//

import SwiftUI

@MainActor
struct LocalOffersShelf: View {
    let shelf: LocalOffersShelfDTO
    let onOpen: @MainActor (LocalOfferItemDTO) -> Void
    /// Takes a piece off the shelf.
    let onRemove: @MainActor (LocalOfferItemDTO) -> Void
    let onManage: @MainActor () -> Void

    /// Folded away by the person; kept across launches.
    @AppStorage("mailbox.localOffers.collapsed") private var collapsed = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header
            if !collapsed {
                // Two across where the Mailbox has a big screen to itself, a phone's width each.
                MailCardGrid(minimum: 280, spacing: Spacing.s2) {
                    ForEach(shelf.items) { item in
                        LocalOfferRow(item: item, onOpen: { onOpen(item) }, onRemove: { onRemove(item) })
                            .notesOfferOnScreen(item.deliveryId)
                    }
                }
                .padding(.top, Spacing.s3)
                Text(footnote)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 10)
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOffersShelf")
    }

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button {
                collapsed.toggle()
            } label: {
                HStack(spacing: Spacing.s2) {
                    Circle()
                        .fill(Theme.Color.warningSolid)
                        .frame(width: 8, height: 8)
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text("Local Offers")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(Theme.Color.appText)
                            if shelf.unreadCount > 0 {
                                // The shelf's own quiet pill: never the Mail badge.
                                Text("\(shelf.unreadCount) new")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(Theme.Color.warningStrong)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(Theme.Color.warningBg)
                                    .clipShape(Capsule())
                                    .overlay(Capsule().stroke(Theme.Color.warningLight, lineWidth: 1))
                                    .accessibilityIdentifier("localOffersShelf.pill")
                            }
                        }
                        Text(subtitle)
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: Spacing.s1)
                    Icon(collapsed ? .chevronDown : .chevronUp, size: 16, color: Theme.Color.appTextMuted)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .mailRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Local Offers, \(subtitle)")
            .accessibilityHint(collapsed ? "Shows the offers" : "Hides the offers")
            .accessibilityIdentifier("localOffersShelf.toggle")
            Button {
                onManage()
            } label: {
                Icon(.settings, size: 17, color: Theme.Color.appTextSecondary)
                    .frame(width: 40, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Household offer settings")
            .accessibilityIdentifier("localOffersShelf.manage")
        }
    }

    private var subtitle: String {
        let notes = shelf.items.allSatisfy { $0.kind == "customer_note" }
        if notes { return shelf.count == 1 ? "1 note from a business you know" : "\(shelf.count) notes from businesses you know" }
        return shelf.count == 1 ? "1 from a verified business nearby" : "\(shelf.count) from verified businesses nearby"
    }

    private var footnote: String {
        let limit = shelf.homes.map(\.maxOffersPerWeek).max()
        let cap = limit.map { " Up to \($0) a week." } ?? ""
        return "Never mixed with bills or personal mail.\(cap)"
    }
}

/// One offer on the shelf: an amber accent bar, the business, the offer in a few words, how far and how long.
@MainActor
private struct LocalOfferRow: View {
    let item: LocalOfferItemDTO
    let onOpen: @MainActor () -> Void
    let onRemove: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s0) {
            openButton
            removeButton
        }
        // As tall as the one beside it on a big screen.
        .frame(maxHeight: WideLayout.isBigScreen ? .infinity : nil)
        .background(Theme.Color.appBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(item.unread ? Theme.Color.warningLight : Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
    }

    private var removeButton: some View {
        Button { onRemove() } label: {
            Icon(.x, size: 15, color: Theme.Color.appTextMuted)
                .frame(width: 40)
                .frame(minHeight: 44, maxHeight: .infinity)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove the offer from \(item.business.name)")
        .accessibilityIdentifier("localOffer.remove.\(item.deliveryId)")
    }

    private var openButton: some View {
        Button {
            onOpen()
        } label: {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 2, style: .continuous)
                    .fill(Theme.Color.warningSolid.opacity(item.unread ? 1 : 0.35))
                    .frame(width: 3)
                    .padding(.vertical, Spacing.s1)
                LocalOfferMonogram(
                    text: item.business.monogram,
                    logoURL: item.business.logoUrl.flatMap(URL.init(string:)),
                    size: 36
                )
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Spacing.s1) {
                        Text(item.business.name)
                            .font(.system(size: 13, weight: item.unread ? .bold : .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(Self.lines)
                        if item.business.verified {
                            Icon(.badgeCheck, size: 13, strokeWidth: 2.2, color: Theme.Color.success)
                        }
                    }
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(Self.lines)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s1)
                VStack(alignment: .trailing, spacing: 3) {
                    if let pill = item.offerPill {
                        Text(pill)
                            .font(.system(size: 11.5, weight: .heavy))
                            .foregroundStyle(Theme.Color.warningStrong)
                            .padding(.horizontal, Spacing.s2)
                            .padding(.vertical, 3)
                            .background(Theme.Color.warningBg)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                                    .stroke(Theme.Color.warningLight, lineWidth: 1)
                            )
                    }
                    Text(trailingNote)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(trailingInk)
                        .lineLimit(1)
                }
            }
            .padding(.vertical, 10)
            .padding(.leading, Spacing.s2)
            .frame(maxHeight: WideLayout.isBigScreen ? .infinity : nil)
            .contentShape(Rectangle())
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("localOffer.\(item.deliveryId)")
    }

    /// A name and an offer take two lines on a big screen before they are cut; one on phones.
    private static var lines: Int {
        WideLayout.isBigScreen ? 2 : 1
    }

    /// "25% off your next visit · ★ 4.8".
    private var detail: String {
        let facts = LocalOfferTicketModel.metaLine(rating: item.business.rating, distanceMiles: nil)
        return [item.headline ?? item.subline, facts]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: " \u{00B7} ")
    }

    /// What a verified read of this piece can still pay this reader (tier E3), only when the server says so.
    private var reward: Int? {
        guard let earn = item.earn, earn.eligible, earn.rewardCents > 0 else { return nil }
        return earn.rewardCents
    }

    /// The reward where one is still to be had; else how far it is (or that the home has clipped it) and the days
    /// left, beside each other where a long headline can't push them off the row.
    private var trailingNote: String {
        if !item.clipped, let reward { return "+\(reward)\u{00A2} read" }
        return [
            item.clipped ? "Clipped" : LocalOfferTicketModel.distanceText(item.distanceMiles),
            LocalOfferTicketModel.daysLeftText(item.daysLeft)
        ]
        .compactMap { $0 }
        .joined(separator: " \u{00B7} ")
    }

    private var trailingInk: Color {
        if item.clipped || reward != nil { return Theme.Color.success }
        return item.daysLeft <= 3 ? Theme.Color.error : Theme.Color.appTextMuted
    }

    private var spoken: String {
        var parts = [item.business.name]
        if item.business.verified { parts.append("verified business") }
        if let pill = item.offerPill { parts.append(pill) }
        if !detail.isEmpty { parts.append(detail) }
        if let distance = LocalOfferTicketModel.distanceText(item.distanceMiles) { parts.append(distance) }
        if let days = LocalOfferTicketModel.daysLeftText(item.daysLeft) { parts.append(days) }
        if item.unread { parts.append("new") }
        return parts.joined(separator: ", ")
    }
}

/// What the shelf opens: an offer by its delivery, the Home it came to, and its filed copy when it was opened
/// from the Vault.
struct LocalOfferOpen: Hashable, Identifiable {
    let deliveryId: String
    let homeId: String?
    let savedMailId: String?

    var id: String {
        deliveryId
    }

    /// The person's own savings, open where an offer would be.
    static let savings = LocalOfferOpen(deliveryId: "savings", homeId: nil, savedMailId: nil)

    var isSavings: Bool {
        self == .savings
    }
}

/// The Home whose offer settings are shown, and the person's Homes the sheet can switch between.
struct LocalOfferHome: Hashable, Identifiable {
    struct Choice: Hashable, Identifiable {
        let id: String
        let name: String
    }

    let id: String
    let homes: [Choice]
}

/// Where the shelf would be when nothing is on it: one quiet line with the way to the household's settings.
@MainActor
private struct LocalOffersEmptyLine: View {
    let text: String
    let onManage: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Button { onManage() } label: {
                Text("Offer settings")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .mailWordHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("localOffersShelf.off.manage")
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOffersShelf.off")
    }
}

/// The shelf and, where Earn is open (tier E3), the small wallet card under it, in the Home drawer's Incoming list.
/// With nothing on it, one line and the household's settings; nothing at all while mail campaigns are off.
@MainActor
struct MailLocalOffersSection: View {
    let viewModel: MailboxRootViewModel

    var body: some View {
        if viewModel.showsLocalOffers, let shelf = viewModel.localOffers {
            VStack(spacing: Spacing.s3) {
                LocalOffersShelf(
                    shelf: shelf,
                    onOpen: { viewModel.openLocalOffer($0) },
                    onRemove: { item in Task { await viewModel.removeLocalOffer(item) } },
                    onManage: { viewModel.openOfferSettings() }
                )
                if let line = viewModel.savings?.line { MailSavingsLine(text: line) { viewModel.openSavings() } }
                if let earn = viewModel.earnSummary {
                    MailEarnWalletCard(summary: earn) { viewModel.showsEarnWallet = true }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
            // The last piece's × clears the round "Write a letter" button over the end of the list.
            .padding(.bottom, Spacing.s16)
        } else if let line = viewModel.emptyShelfLine {
            VStack(spacing: Spacing.s1) {
                if let saved = viewModel.savings?.line { MailSavingsLine(text: saved) { viewModel.openSavings() } }
                LocalOffersEmptyLine(text: line) { viewModel.openOfferSettings() }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
        }
    }
}

/// What the shelf opens, over the Mailbox: an offer, the household's settings, the Earn wallet. The shelf is read
/// again whenever an offer or the settings change.
@MainActor
struct MailLocalOffersNavigation: ViewModifier {
    @Bindable var viewModel: MailboxRootViewModel
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.mailHingeMargin) private var hingeMargin

    func body(content: Content) -> some View {
        content
            .navigationDestination(item: $viewModel.openOffer) { open in
                Group {
                    // The savings take an offer's place here, not a destination of their own: one shown by a flag was made anew
                    // each time the Mailbox beside it was drawn, without an end, and the open Duo stood still.
                    if open.isSavings {
                        MailSavingsView(seed: viewModel.savings) { viewModel.openReadyOffer($0) }
                    } else {
                        LocalOfferDetailView(
                            deliveryId: open.deliveryId,
                            homeId: open.homeId,
                            onOpenSavedCopy: open.savedMailId.map { mailId in { viewModel.openSavedCopy(mailId) } }
                        ) { ordering in
                            viewModel.isOrderingWithOffer = ordering
                        }
                    }
                }
                // Beside the Mailbox one offer can take another's place: each reads its own.
                .id(open.id)
                // A pushed screen gets no column from the Mailbox's: on the open Duo it ran edge to edge.
                .readableColumn()
                .safeAreaPadding(.leading, hingeMargin)
            }
            .navigationDestination(item: $viewModel.showsEarnWallet.asPage) { _ in
                MailEarnWalletView(seed: viewModel.earnSummary)
                    .readableColumn()
                    .safeAreaPadding(.leading, hingeMargin)
                    // For the Wallet it opens: a pushed screen reads nothing from the Mailbox's half.
                    .environment(\.mailHingeMargin, hingeMargin)
                    .pushedPage(hingeMargin)
            }
            .sheet(item: $viewModel.offerSettingsHome) { home in
                HomeOfferSettingsSheet(homeId: home.id, homes: home.homes)
            }
            .onReceive(NotificationCenter.default.publisher(for: .localOffersChanged)) { _ in
                Task { await viewModel.reloadLocalOffers() }
            }
            // A coupon on a business's Moment: the Home drawer, where the offers are.
            .onReceive(NotificationCenter.default.publisher(for: .mailboxShowOffers)) { _ in
                viewModel.showOffersIfPending(in: sceneID)
            }
            .onAppear { viewModel.showOffersIfPending(in: sceneID) }
    }
}
