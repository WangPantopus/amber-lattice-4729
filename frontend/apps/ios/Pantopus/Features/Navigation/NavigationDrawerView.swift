//
//  NavigationDrawerView.swift
//  Pantopus
//
//  §1C-b — Context-aware navigation drawer (LAUNCHER variant / Option A).
//  Design: docs/design/new/Navigation Drawer - Launcher.html
//
//  A left side panel (82% width, at most 400 pt on a wide screen such as the
//  iPhone Duo open) sliding over a dimmed scrim, opened from the Hub top-bar
//  menu button. The context pill opens the existing Identity Center; body
//  rows dispatch semantic destinations the host maps to routes.
//

import SwiftUI

struct NavigationDrawerView: View {
    let viewModel: NavigationDrawerViewModel
    @Binding var isPresented: Bool
    let onSelect: @MainActor (NavigationDrawerDestination) -> Void
    let onOpenIdentityCenter: @MainActor () -> Void
    let onBackToHub: @MainActor () -> Void
    /// Opens the viewer's profile from the Personal pill's name. Without it
    /// the whole pill opens the Identity Center.
    var onOpenProfile: (@MainActor () -> Void)?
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
                    if case .personal = viewModel.context, let onSendChristmasCard {
                        christmasCardRow(onSendChristmasCard)
                    }
                    ForEach(viewModel.sections) { section in
                        sectionView(section)
                    }
                    if viewModel.showsBackToHub {
                        backToHub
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

    @ViewBuilder
    private var contextPill: some View {
        let pillar = viewModel.pillar
        if viewModel.pillOpensProfile, let onOpenProfile {
            // Same layout as the single-button pill: the name opens the
            // profile, and the Switch chip opens the Identity Center.
            HStack(spacing: Spacing.s3) {
                Button {
                    dismiss()
                    onOpenProfile()
                } label: {
                    HStack(spacing: Spacing.s3) {
                        pillIdentity(pillar: pillar)
                        Spacer(minLength: Spacing.s2)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("navDrawer.contextPill.profile")
                .accessibilityLabel(viewModel.headerSubtitle)
                .accessibilityHint("Opens your profile")
                // Launch cut #2 (Personas): the identity Switch into the
                // Identity Center is hidden for the first launch.
                if LaunchFeatures.personas {
                    Button {
                        dismiss()
                        onOpenIdentityCenter()
                    } label: {
                        switchChip(pillar: pillar)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("navDrawer.contextPill.switch")
                    .accessibilityLabel("Switch context")
                    .accessibilityHint("Opens the Identity Center")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(pillar.tintBackground)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s12)
            .padding(.bottom, Spacing.s3)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("navDrawer.contextPill")
        } else {
            Button {
                dismiss()
                onOpenIdentityCenter()
            } label: {
                HStack(spacing: Spacing.s3) {
                    pillIdentity(pillar: pillar)
                    Spacer(minLength: Spacing.s2)
                    // Launch cut #2 (Personas): no identity Switch chip.
                    if LaunchFeatures.personas {
                        switchChip(pillar: pillar)
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .background(pillar.tintBackground)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
            }
            .buttonStyle(.plain)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s12)
            .padding(.bottom, Spacing.s3)
            .accessibilityIdentifier("navDrawer.contextPill")
            .accessibilityLabel("Switch context")
            .accessibilityHint("Opens the Identity Center")
        }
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

    private func switchChip(pillar: NavigationDrawerPillar) -> some View {
        HStack(spacing: 3) {
            Text("Switch")
                .font(.system(size: 11, weight: .bold))
            Icon(.chevronRight, size: 13, strokeWidth: 2.8, color: pillar.tint)
        }
        .foregroundStyle(pillar.tint)
        .padding(.leading, Spacing.s3)
        .padding(.trailing, Spacing.s2)
        .padding(.vertical, 4)
        .background(Theme.Color.appSurface)
        .clipShape(Capsule())
        .overlay {
            Capsule().stroke(pillar.tint, lineWidth: 1)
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
        onOpenIdentityCenter: {},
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
        onOpenIdentityCenter: {},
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
        onOpenIdentityCenter: {},
        onBackToHub: {}
    )
}
