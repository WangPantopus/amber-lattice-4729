//
//  NavigationDrawerView+Personal.swift
//  Pantopus
//
//  The Personal menu's own pieces (Navigation & UX Simplification, founder 2026-12-20, spec 2.2): the "Open
//  <Business>" chip under the pill (NAV-4, with its new orders), "Active now" (only while something is going on:
//  nothing at all for a new person), the collapsed More group that keeps every row the spec doesn't place (BRIEF R3),
//  and the Settings | Help foot (Help stays one tap from ☰). And Business Mode's: the state under the business's name
//  and "← Back to Personal" (spec 3.3).
//

import SwiftUI

extension NavigationDrawerView {
    // MARK: Open <Business>

    /// One tap into the business (the one picked last, or the only one); with several and none picked yet,
    /// "N businesses" drops the switcher down.
    @ViewBuilder var businessChip: some View {
        let businesses = viewModel.businesses
        if !businesses.isEmpty {
            let target = viewModel.chipBusiness
            let newOrders = target.map { ActiveNowStore.shared.newOrders(businessId: $0.id) } ?? ActiveNowStore.shared.newBusinessOrders
            Button {
                if let target {
                    clearing(.business) {
                        viewModel.pick(.business(target))
                        dismiss()
                        onSwitch(.business(target))
                    }
                } else {
                    withAnimation(.easeOut(duration: 0.18)) { viewModel.isSwitcherOpen = true }
                    onSwitcherOpened?()
                }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.store, size: 17, strokeWidth: 2.2, color: Theme.Color.business)
                    Text(target.map { "Open \($0.title)" } ?? "\(businesses.count) businesses")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    if newOrders > 0 {
                        Text("\(newOrders) new")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, 7)
                            .fixedSize()
                            .frame(minHeight: 22)
                            .background(Theme.Color.errorSolid, in: Capsule())
                    }
                    Icon(.chevronRight, size: 15, strokeWidth: 2.4, color: Theme.Color.business)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 6)
                .frame(minHeight: 46)
                .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, Spacing.s3)
            .padding(.bottom, Spacing.s2)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("navDrawer.businessChip")
        }
    }

    // MARK: Active now

    /// "● 1 pickup order ready · 1 bill to pay →", only while the active total is over 0 (spec 2.2): it opens
    /// "Orders, bookings & rewards" on Active.
    @ViewBuilder var activeNowPill: some View {
        let store = ActiveNowStore.shared
        if store.activeTotal > 0 {
            Button {
                dismiss()
                onSelect(.activeNow)
            } label: {
                HStack(spacing: Spacing.s2) {
                    Circle()
                        .fill(Theme.Color.warningSolid)
                        .frame(width: 8, height: 8)
                    Text(store.activeSummary)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    Icon(.chevronRight, size: 15, strokeWidth: 2.4, color: Theme.Color.warning)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 10)
                .background(Theme.Color.warningBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.warningLight, lineWidth: 1)
                )
                .hitArea(vertical: 4)
                .pointerRowHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Active now: \(store.activeSummary)")
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("navDrawer.activeNow")
        }
    }

    // MARK: More

    /// Every row the spec doesn't place, folded under "More" (BRIEF R3); one tap opens it.
    @ViewBuilder var moreGroup: some View {
        let items = viewModel.moreItems
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Button {
                    withAnimation(.easeOut(duration: 0.18)) { viewModel.isMoreOpen.toggle() }
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Text("MORE")
                            .font(.system(size: 11, weight: .bold))
                            .kerning(0.9)
                            .foregroundStyle(Theme.Color.appTextMuted)
                        Spacer(minLength: Spacing.s2)
                        Icon(viewModel.isMoreOpen ? .chevronUp : .chevronDown, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s5)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                .padding(.top, Spacing.s2)
                .accessibilityLabel("More")
                .accessibilityValue(viewModel.isMoreOpen ? "Expanded" : "Collapsed")
                .accessibilityIdentifier("navDrawer.more")
                if viewModel.isMoreOpen {
                    ForEach(items) { item in
                        rowView(item)
                    }
                }
            }
        }
    }

    // MARK: Settings | Help

    /// The foot: Settings and Help side by side (R7), Help one tap from ☰.
    var settingsHelpFoot: some View {
        HStack(spacing: Spacing.s2) {
            footButton(icon: .slidersHorizontal, title: "Settings", destination: .settings, identifier: "navDrawer.item.settings")
            footButton(icon: .helpCircle, title: "Help", destination: .helpSupport, identifier: "navDrawer.item.help")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s4)
    }

    private func footButton(
        icon: PantopusIcon,
        title: String,
        destination: NavigationDrawerDestination,
        identifier: String
    ) -> some View {
        // Its screen is on view: lit in the sidebar, as the rows above are.
        let isLit = pinned && litRow == destination
        return Button {
            dismiss()
            onSelect(destination)
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 18, strokeWidth: 2, color: isLit ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                Text(title)
                    .font(.system(size: 14.5, weight: isLit ? .bold : .semibold))
                    .foregroundStyle(isLit ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(
                isLit ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken,
                in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            )
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .accessibilityAddTraits(isLit ? .isSelected : [])
    }

    // MARK: The business's state

    /// "● Open for orders · Live page ↗" under a business's name (spec 3.3), each part only when it is known: amber
    /// while it paused orders, none for one that takes no orders. "Not published" stands alone: nobody can order from a
    /// page that isn't live.
    @ViewBuilder var businessState: some View {
        let published = viewModel.pageIsPublished
        let orders = published == false ? nil : viewModel.ordersNow
        if orders != nil || published != nil {
            HStack(spacing: 6) {
                if let orders {
                    Circle()
                        .fill(orders == .open ? Theme.Color.successSolid : Theme.Color.warningSolid)
                        .frame(width: 7, height: 7)
                    Text(orders == .open ? "Open for orders" : "Orders paused")
                        .foregroundStyle(orders == .open ? Theme.Color.success : Theme.Color.warning)
                        .accessibilityIdentifier("navDrawer.business.orders")
                    if published != nil {
                        Text("\u{00B7}")
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                }
                if published == true, let onOpenLivePage {
                    Button {
                        clearing(.businessTab) { onOpenLivePage() }
                    } label: {
                        HStack(spacing: 2) {
                            Text("Live page")
                            Icon(.arrowUpRight, size: 13, strokeWidth: 2.4, color: Theme.Color.business)
                        }
                        .foregroundStyle(Theme.Color.business)
                        .hitArea(horizontal: 6, vertical: 14)
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens your page as people see it")
                    .accessibilityIdentifier("navDrawer.business.livePage")
                } else if published == false {
                    Text("Not published")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("navDrawer.business.notPublished")
                }
                Spacer(minLength: Spacing.s0)
            }
            .font(.system(size: 12.5, weight: .semibold))
            .lineLimit(1)
            // Under the name, past the avatar.
            .padding(.leading, Spacing.s3 + 38 + Spacing.s3)
            .padding(.trailing, Spacing.s3)
            .padding(.bottom, 10)
        }
    }

    // MARK: ← Back to Personal

    /// One tap out of Business Mode (spec 3.1, 3.3; R6) or a Home: the Personal bar and menu.
    func backToPersonal(from stacks: NavigationDrawerClearing) -> some View {
        Button {
            clearing(stacks) {
                dismiss()
                onBackToHub()
            }
        } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.arrowLeft, size: 17, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                Text("Back to Personal")
                    .font(.system(size: 14.5, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInkStrong)
                Spacer(minLength: Spacing.s2)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 46)
            .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s1)
        .accessibilityIdentifier("navDrawer.backToPersonal")
    }
}

/// The number beside a row's label ("To pay"), as the tab bar's badges draw it; nothing at 0.
struct NavigationDrawerCountPill: View {
    let number: Int
    let slug: String
    /// "Taken care of": nothing waits on the person there, so the number is plain, in Pantopus's violet.
    var isQuiet = false

    var body: some View {
        if number > 0 {
            Text(number > 99 ? "99+" : "\(number)")
                .font(.system(size: isQuiet ? 14 : 12, weight: isQuiet ? .semibold : .bold))
                .monospacedDigit()
                .foregroundStyle(isQuiet ? Theme.Color.magicInk : Theme.Color.appTextInverse)
                .padding(.horizontal, isQuiet ? 0 : 7)
                .frame(minWidth: 22, minHeight: 22)
                .background(isQuiet ? Color.clear : Theme.Color.errorSolid, in: Capsule())
                .accessibilityIdentifier("navDrawer.item.\(slug).count")
        }
    }
}
