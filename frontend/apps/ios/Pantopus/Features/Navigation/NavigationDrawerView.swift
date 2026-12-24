//
//  NavigationDrawerView.swift
//  Pantopus
//
//  §1C-b — Context-aware navigation drawer (LAUNCHER variant / Option A).
//  Design: docs/design/new/Navigation Drawer - Launcher.html
//
//  A left side panel (82% width, at most 400 pt on a wide screen such as the
//  iPhone Duo open) sliding over a dimmed scrim, opened from the Hub top-bar
//  menu button. The context pill drops down the switcher (Personal, Homes,
//  Businesses); body rows dispatch semantic destinations the host maps to routes.
//

import SwiftUI

struct NavigationDrawerView: View {
    let viewModel: NavigationDrawerViewModel
    @Binding var isPresented: Bool
    let onSelect: @MainActor (NavigationDrawerDestination) -> Void
    /// A pick in the pill's switcher: open that Home's or Business's overview,
    /// Place for Personal, or start adding one.
    let onSwitch: @MainActor (NavigationDrawerSwitchChoice) -> Void
    let onBackToHub: @MainActor () -> Void
    /// The switcher dropped down: the host reads the person's Homes and Businesses again.
    var onSwitcherOpened: (@MainActor () -> Void)?
    /// "Send a Christmas card" above Manage in the personal menu, while cards
    /// are open (TABCARD): the send flow. Nil leaves the row out.
    var onSendChristmasCard: (@MainActor () -> Void)?
    /// The person's own photo, on the Personal card and in the switcher.
    var personalPhoto: URL?
    /// "Live page" under a business's name: its public page.
    var onOpenLivePage: (@MainActor () -> Void)?

    /// The menu as a sidebar beside the tabs (`RootSideMenuHost`): always open, with no scrim, and a pick opens its screen
    /// beside it instead of closing it.
    var pinned = false
    /// The row whose screen is on view, lit in the sidebar.
    var litRow: NavigationDrawerDestination?
    /// The sidebar's sub-tabs of the Business Mode tab on screen, and a pick of one.
    var onBusinessSubTab: (@MainActor (BusinessSubTab) -> Void)?
    var businessSubTabs: BusinessSidebarSection?
    /// Picks that take screens off a stack go through here, in the sidebar and in the menu that slides over: a form
    /// there may hold something unfinished, and the person is asked first. Nil runs them at once.
    var onClearing: (@MainActor (NavigationDrawerClearing, @escaping @MainActor () -> Void) -> Void)?

    /// The panel's widest: more than it is on any iPhone (440 × 0.82 = 361 pt), so only a wide screen is capped.
    private static let maxPanelWidth: CGFloat = 400

    var body: some View {
        if pinned {
            sidebar
        } else {
            drawer
        }
    }

    /// The menu sliding over the screen, on its scrim.
    private var drawer: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                if isPresented {
                    scrim
                    panel(bottomInset: geo.safeAreaInsets.bottom)
                        .frame(width: min(geo.size.width * 0.82, Self.maxPanelWidth))
                        .frame(maxHeight: .infinity, alignment: .top)
                        .menuSwipesAway { dismiss() }
                        .transition(.move(edge: .leading))
                        // Each opening, and each Home or Business picked: what
                        // the person may open there decides its rows.
                        .task(id: viewModel.accessKey) { await viewModel.loadAccess() }
                        .task(id: viewModel.accessKey) { await viewModel.loadOrdersNow() }
                        // Over the scrim while both leave, too: without it the menu went dark as it closed.
                        .zIndex(1)
                }
            }
            .animation(.easeOut(duration: 0.22), value: isPresented)
        }
        .allowsHitTesting(isPresented)
        // When closed the overlay must be inert for both touch and
        // accessibility — otherwise the full-bleed GeometryReader occludes the
        // Hub's scroll view and breaks XCUITest's scroll-to-visible actions.
        .accessibilityHidden(!isPresented)
        .accessibilityIdentifier("navDrawer")
        .closesOnEscape("Close menu", enabled: isPresented) { dismiss() }
        // Every way out folds the pill's drop-down, a tab picked with the keyboard too.
        .onChange(of: isPresented) { _, open in if !open { viewModel.isSwitcherOpen = false } }
    }

    // MARK: Scrim

    private var scrim: some View {
        Color.black.opacity(0.45)
            .ignoresSafeArea()
            .transition(.opacity)
            .onTapGesture { dismiss() }
            .accessibilityIdentifier("navDrawer.scrim")
            .accessibilityLabel("Close menu")
    }

    // MARK: Panel

    /// `bottomInset` is the host's bottom safe area (home indicator plus the
    /// floating tab bar). The panel ignores it so its surface reaches the
    /// screen edge; the scroll content adds it back so the last row can
    /// scroll clear of the tab bar.
    private func panel(bottomInset: CGFloat) -> some View {
        menu(bottomInset: bottomInset)
            .background(Theme.Color.appSurface)
            .clipShape(
                UnevenRoundedRectangle(
                    topLeadingRadius: 0,
                    bottomLeadingRadius: 0,
                    bottomTrailingRadius: Radii.xl2,
                    topTrailingRadius: Radii.xl2
                )
            )
            .shadow(color: Color.black.opacity(0.28), radius: 20, x: 8, y: 0)
            .ignoresSafeArea(edges: .bottom)
    }

    /// The pill over its rows.
    func menu(bottomInset: CGFloat) -> some View {
        VStack(spacing: Spacing.s0) {
            contextPill
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    if viewModel.isSwitcherOpen {
                        switcherList
                    } else {
                        if case .personal = viewModel.context {
                            businessChip
                            if let onSendChristmasCard { christmasCardRow(onSendChristmasCard) }
                            activeNowPill
                        }
                        // Business Mode's way out, first under the pill (spec 3.3).
                        if case .business = viewModel.context {
                            backToPersonal
                            if let businessSubTabs { businessSubTabRows(businessSubTabs) }
                        }
                        ForEach(viewModel.sections) { section in
                            sectionView(section)
                        }
                        if case .personal = viewModel.context {
                            moreGroup
                            settingsHelpFoot
                        }
                        if case .home = viewModel.context {
                            backToHub
                        }
                    }
                    // Bottom inset so the last row clears the home indicator —
                    // otherwise it renders flush against the screen edge where
                    // XCUITest's scroll-to-visible can't settle.
                    Spacer(minLength: Spacing.s10 + bottomInset)
                }
            }
            .accessibilityIdentifier("navDrawer.scroll")
        }
    }

    // MARK: Context pill

    /// The pill drops the switcher down (and folds it back up): Personal, the
    /// person's Homes and Businesses (founder, 2026-12-03). In a business, its
    /// state is on a line under it (spec 3.3).
    private var contextPill: some View {
        let pillar = viewModel.pillar
        let open = viewModel.isSwitcherOpen
        return VStack(alignment: .leading, spacing: Spacing.s0) {
            Button {
                withAnimation(.easeOut(duration: 0.18)) { viewModel.isSwitcherOpen.toggle() }
                if !open { onSwitcherOpened?() }
            } label: {
                // The whole name: "Switch" beside it where both fit on a line, else under it.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s3) {
                        pillAvatar(pillar)
                        pillNames(pillar, lines: 1)
                        Spacer(minLength: Spacing.s2)
                        switchCue(pillar, open: open)
                    }
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        pillAvatar(pillar)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            pillNames(pillar, lines: 2)
                            switchCue(pillar, open: open)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("navDrawer.contextPill")
            .accessibilityLabel("\(viewModel.headerTitle), \(viewModel.headerSubtitle)")
            .accessibilityValue(open ? "Expanded" : "Collapsed")
            .accessibilityHint(open ? "Closes the list" : "Switch between Personal, your homes and your businesses")
            businessState
        }
        .background(pillar.tintBackground)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg)
                .stroke(open ? pillar.tint : Color.clear, lineWidth: 1)
        }
        .padding(.horizontal, Spacing.s3)
        // The menu that slides over clears the status bar here; the sidebar starts under it.
        .padding(.top, pinned ? Spacing.s2 : Spacing.s12)
        .padding(.bottom, Spacing.s3)
    }

    /// The explicit "Switch ⌄" cue (spec NAV-4, 2026-12-20).
    private func switchCue(_ pillar: NavigationDrawerPillar, open: Bool) -> some View {
        HStack(spacing: 3) {
            Text("Switch")
                .font(.system(size: 12.5, weight: .bold))
                .foregroundStyle(pillar.tint)
                .lineLimit(1)
                .fixedSize()
            Icon(open ? .chevronUp : .chevronDown, size: 14, strokeWidth: 2.6, color: pillar.tint)
        }
        .padding(.horizontal, Spacing.s2)
        .frame(minHeight: 28)
        .background(Theme.Color.appSurface.opacity(0.7), in: Capsule())
        .overlay(Capsule().stroke(pillar.tint.opacity(0.35), lineWidth: 1))
        .accessibilityHidden(true)
    }

    /// The person's photo or the business's logo (2026-12-21); a Home keeps its icon.
    private func pillAvatar(_ pillar: NavigationDrawerPillar) -> NavigationDrawerFace {
        switch viewModel.context {
        case let .personal(name):
            NavigationDrawerFace(pillar: pillar, name: name, photo: personalPhoto, isCard: true)
        case .home:
            NavigationDrawerFace(pillar: pillar, isCard: true)
        case let .business(id, title, _):
            NavigationDrawerFace(
                pillar: pillar,
                name: title,
                photo: viewModel.businesses.first { $0.id == id }?.logo,
                isCard: true
            )
        }
    }

    /// The pill's context title and subtitle.
    private func pillNames(_ pillar: NavigationDrawerPillar, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(viewModel.headerTitle)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(lines)
            Text(viewModel.headerSubtitle)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(pillar.tint)
                .lineLimit(lines)
        }
        .multilineTextAlignment(.leading)
    }

    // MARK: Sections

    private func sectionView(_ section: NavigationDrawerSection) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let overline = section.overline {
                Text(overline.uppercased())
                    .font(.system(size: 11, weight: .bold))
                    .kerning(0.9)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s4)
                    .padding(.bottom, Spacing.s2)
                    .accessibilityAddTraits(.isHeader)
            } else {
                Spacer().frame(height: Spacing.s2)
            }
            ForEach(section.items) { item in
                rowView(item)
            }
        }
    }

    func rowView(_ item: NavigationDrawerItem) -> some View {
        let isLit = pinned ? item.destination == litRow : item.isActive
        return Button {
            clearing(NavigationDrawerClearing(row: item.destination, in: viewModel.context)) {
                dismiss()
                onSelect(item.destination)
            }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(
                    item.icon,
                    size: 20,
                    strokeWidth: 2,
                    color: isLit ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                )
                Text(item.label)
                    .font(.system(size: 14.5, weight: isLit ? .bold : .medium))
                    .foregroundStyle(isLit ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                NavigationDrawerCountPill(number: item.count ?? 0, slug: item.slug)
                if isLit {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 6, height: 6)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 46)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isLit ? Theme.Color.primary50 : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md))
            .pointerRowHover(cornerRadius: Radii.md)
            .padding(.horizontal, Spacing.s2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("navDrawer.item.\(item.slug)")
        .accessibilityValue(item.count.map { $0 > 0 ? "\($0)" : "" } ?? "")
        .accessibilityAddTraits(pinned && isLit ? .isSelected : [])
    }
}

extension NavigationDrawerView {
    // MARK: Back to Hub

    private var backToHub: some View {
        VStack(spacing: Spacing.s0) {
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(height: 1)
                .padding(.top, Spacing.s2)
            Button {
                clearing(.place) {
                    dismiss()
                    onBackToHub()
                }
            } label: {
                HStack(spacing: Spacing.s3) {
                    Circle()
                        .fill(Theme.Color.appSurface)
                        .frame(width: 32, height: 32)
                        .overlay {
                            Icon(.arrowLeft, size: 17, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                        }
                        .overlay {
                            Circle().stroke(Theme.Color.primary100, lineWidth: 1)
                        }
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Back to Place")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(Theme.Color.primaryInkStrong)
                        Text("Return to Your Place")
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: Spacing.s2)
                    Icon(.undo2, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                }
                .padding(Spacing.s3)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("navDrawer.backToHub")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s2)
    }

    // MARK: Actions

    func dismiss() {
        isPresented = false
        // The sidebar stays where it is, so its own drop-down folds here.
        viewModel.isSwitcherOpen = false
    }
}

// MARK: - Christmas card

private extension NavigationDrawerView {
    /// The cream row with the red envelope (drawing SideMenu): the card flow. Its ✕ puts it away until next
    /// Christmas on this phone; cards stay in Mail (2026-12-21).
    func christmasCardRow(_ action: @escaping @MainActor () -> Void) -> some View {
        HStack(spacing: Spacing.s0) {
            christmasCardButton(action)
            Button {
                withAnimation(.easeOut(duration: 0.18)) { HolidayCardDoors.shared.hideMenuRow() }
            } label: {
                Icon(.x, size: 14, strokeWidth: 2.4, color: MailPaper.cardTextSoft)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Hide until next season")
            .accessibilityIdentifier("navDrawer.item.send-a-christmas-card.hide")
        }
        .background(MailPaper.cardNote, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(MailPaper.cardRowLine, lineWidth: 1))
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s1)
    }

    func christmasCardButton(_ action: @escaping @MainActor () -> Void) -> some View {
        Button {
            clearing(.mail) {
                dismiss()
                action()
            }
        } label: {
            HStack(spacing: Spacing.s3) {
                ChristmasMailIcon(size: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(HolidayCardDoors.shared.entryTitle)
                        .font(.system(size: 14.5, weight: .bold))
                        .foregroundStyle(MailPaper.wax)
                        .fixedSize(horizontal: false, vertical: true)
                    if let until = HolidayCardDoors.shared.entryUntil {
                        Text(until)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(MailPaper.cardTextSoft)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.leading, Spacing.s3)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("navDrawer.item.send-a-christmas-card")
    }
}

/// The number beside a row's label ("To pay"), as the tab bar's badges draw it; nothing at 0.
private struct NavigationDrawerCountPill: View {
    let number: Int
    let slug: String

    var body: some View {
        if number > 0 {
            Text(number > 99 ? "99+" : "\(number)")
                .font(.system(size: 12, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, 7)
                .frame(minWidth: 22, minHeight: 22)
                .background(Theme.Color.errorSolid, in: Capsule())
                .accessibilityIdentifier("navDrawer.item.\(slug).count")
        }
    }
}

#Preview("Personal") {
    NavigationDrawerView(
        viewModel: NavigationDrawerViewModel(context: .personal(name: "Maria Lopez")),
        isPresented: .constant(true),
        onSelect: { _ in },
        onSwitch: { _ in },
        onBackToHub: {}
    )
}

#Preview("Home") {
    NavigationDrawerView(
        viewModel: NavigationDrawerViewModel(
            context: .home(id: "h1", title: "Maple Street", subtitle: "123 Maple St")
        ),
        isPresented: .constant(true),
        onSelect: { _ in },
        onSwitch: { _ in },
        onBackToHub: {}
    )
}

#Preview("Business") {
    NavigationDrawerView(
        viewModel: NavigationDrawerViewModel(
            context: .business(id: "b1", title: "Cortado Coffee", subtitle: "Coffee shop · Downtown")
        ),
        isPresented: .constant(true),
        onSelect: { _ in },
        onSwitch: { _ in },
        onBackToHub: {}
    )
}
