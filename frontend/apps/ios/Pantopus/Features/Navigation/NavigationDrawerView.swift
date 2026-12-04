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

    /// The panel's widest: more than it is on any iPhone (440 × 0.82 = 361 pt), so only a wide screen is capped.
    private static let maxPanelWidth: CGFloat = 400

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                if isPresented {
                    scrim
                    panel(bottomInset: geo.safeAreaInsets.bottom)
                        .frame(width: min(geo.size.width * 0.82, Self.maxPanelWidth))
                        .frame(maxHeight: .infinity, alignment: .top)
                        .transition(.move(edge: .leading))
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
        VStack(spacing: Spacing.s0) {
            contextPill
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    if viewModel.isSwitcherOpen {
                        switcherList
                    } else {
                        if case .personal = viewModel.context, let onSendChristmasCard {
                            christmasCardRow(onSendChristmasCard)
                        }
                        ForEach(viewModel.sections) { section in
                            sectionView(section)
                        }
                        if viewModel.showsBackToHub {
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

    // MARK: Context pill

    /// The pill drops the switcher down (and folds it back up): Personal, the
    /// person's Homes and Businesses (founder, 2026-12-03).
    private var contextPill: some View {
        let pillar = viewModel.pillar
        let open = viewModel.isSwitcherOpen
        return Button {
            withAnimation(.easeOut(duration: 0.18)) { viewModel.isSwitcherOpen.toggle() }
            if !open { onSwitcherOpened?() }
        } label: {
            HStack(spacing: Spacing.s3) {
                pillIdentity(pillar: pillar)
                Spacer(minLength: Spacing.s2)
                Icon(open ? .chevronUp : .chevronDown, size: 18, strokeWidth: 2.6, color: pillar.tint)
                    .frame(width: 24, height: 24)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(pillar.tintBackground)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg)
                    .stroke(open ? pillar.tint : Color.clear, lineWidth: 1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s12)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier("navDrawer.contextPill")
        .accessibilityLabel("\(viewModel.headerTitle), \(viewModel.headerSubtitle)")
        .accessibilityValue(open ? "Expanded" : "Collapsed")
        .accessibilityHint(open ? "Closes the list" : "Switch between Personal, your homes and your businesses")
    }

    // MARK: Switcher

    /// The dropped-down switcher, in place of the rows (the design's
    /// "Switcher expanded" frame).
    private var switcherList: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            switchRow(.personal, pillar: .personal, title: "Personal", subtitle: viewModel.personalName.isEmpty ? "You" : viewModel.personalName)
            switchLabel("Your homes")
            ForEach(viewModel.homes) { home in
                switchRow(.home(home), pillar: .home, title: home.title, subtitle: home.subtitle)
            }
            if viewModel.homesLoaded {
                addRow(.addHome, title: "Add a home")
            }
            switchLabel("Your businesses")
            ForEach(viewModel.businesses) { business in
                switchRow(.business(business), pillar: .business, title: business.title, subtitle: business.subtitle)
            }
            if viewModel.businessesLoaded {
                addRow(.addBusiness, title: "Add a business")
            }
        }
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier("navDrawer.switcher")
    }

    private func switchLabel(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold))
            .kerning(1.0)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
    }

    private func switchRow(
        _ choice: NavigationDrawerSwitchChoice,
        pillar: NavigationDrawerPillar,
        title: String,
        subtitle: String
    ) -> some View {
        let picked = viewModel.isPicked(choice)
        return Button {
            pick(choice)
        } label: {
            HStack(spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: Radii.md)
                    .fill(pillar.tintBackground)
                    .frame(width: 38, height: 38)
                    .overlay { Icon(pillar.icon, size: 19, strokeWidth: 2.2, color: pillar.tint) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: Spacing.s2)
                if picked {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 22, height: 22)
                        .overlay { Icon(.check, size: 13, strokeWidth: 3.2, color: Theme.Color.appTextInverse) }
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(picked ? Theme.Color.primary50 : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg)
                    .stroke(picked ? Theme.Color.primary100 : Color.clear, lineWidth: 1)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(picked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("navDrawer.switch.\(Self.switchSlug(choice))")
    }

    private func addRow(_ choice: NavigationDrawerSwitchChoice, title: String) -> some View {
        Button {
            pick(choice)
        } label: {
            HStack(spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: Radii.sm)
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(width: 34, height: 34)
                    .overlay { Icon(.plus, size: 17, strokeWidth: 2.2, color: Theme.Color.appTextSecondary) }
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: Spacing.s2)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceMuted)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg)
                    .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("navDrawer.switch.\(Self.switchSlug(choice))")
    }

    /// `navDrawer.switch.<slug>`: personal, home-<id>, business-<id>, add-home, add-business (Android's tags match).
    static func switchSlug(_ choice: NavigationDrawerSwitchChoice) -> String {
        switch choice {
        case .personal: "personal"
        case let .home(target): "home-\(target.id)"
        case let .business(target): "business-\(target.id)"
        case .addHome: "add-home"
        case .addBusiness: "add-business"
        }
    }

    private func pick(_ choice: NavigationDrawerSwitchChoice) {
        viewModel.pick(choice)
        dismiss()
        onSwitch(choice)
    }

    /// The pill's avatar, context title and subtitle.
    private func pillIdentity(pillar: NavigationDrawerPillar) -> some View {
        HStack(spacing: Spacing.s3) {
            Circle()
                .fill(pillar.tint)
                .frame(width: 38, height: 38)
                .overlay {
                    Icon(pillar.icon, size: 19, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(viewModel.headerTitle)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(viewModel.headerSubtitle)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(pillar.tint)
                    .lineLimit(1)
            }
        }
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

    private func rowView(_ item: NavigationDrawerItem) -> some View {
        Button {
            dismiss()
            onSelect(item.destination)
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(
                    item.icon,
                    size: 20,
                    strokeWidth: 2,
                    color: item.isActive ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                )
                Text(item.label)
                    .font(.system(size: 14.5, weight: item.isActive ? .bold : .medium))
                    .foregroundStyle(item.isActive ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                NavigationDrawerCountPill(number: item.count ?? 0, slug: item.slug)
                if item.isActive {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 6, height: 6)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 46)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(item.isActive ? Theme.Color.primary50 : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md))
            .padding(.horizontal, Spacing.s2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("navDrawer.item.\(item.slug)")
        .accessibilityValue(item.count.map { $0 > 0 ? "\($0)" : "" } ?? "")
    }

    // MARK: Christmas card

    /// The cream row with the red envelope (drawing SideMenu): the card flow.
    private func christmasCardRow(_ action: @escaping @MainActor () -> Void) -> some View {
        Button {
            dismiss()
            action()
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
                Spacer(minLength: Spacing.s2)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(MailPaper.cardNote, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(MailPaper.cardRowLine, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s1)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("navDrawer.item.send-a-christmas-card")
    }

    // MARK: Back to Hub

    private var backToHub: some View {
        VStack(spacing: Spacing.s0) {
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(height: 1)
                .padding(.top, Spacing.s2)
            Button {
                dismiss()
                onBackToHub()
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
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("navDrawer.backToHub")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s2)
    }

    // MARK: Actions

    private func dismiss() {
        isPresented = false
        viewModel.isSwitcherOpen = false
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
