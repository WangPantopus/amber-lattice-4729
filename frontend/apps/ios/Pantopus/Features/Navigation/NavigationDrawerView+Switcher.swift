//
//  NavigationDrawerView+Switcher.swift
//  Pantopus
//
//  The side menu's switcher (founder, 2026-12-03; the original design's
//  "Switcher expanded" frame in docs/design/new/nav-drawer-frames.jsx),
//  dropped down from the context pill in place of the rows: Personal, each of
//  the person's Homes with "Add a home", each of their Businesses with "Add a
//  business". Android draws the same in NavigationDrawerSwitcher.kt.
//

import SwiftUI

extension NavigationDrawerView {
    /// The dropped-down switcher, in place of the rows (the design's
    /// "Switcher expanded" frame).
    var switcherList: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            switchRow(
                .personal,
                title: "Personal",
                subtitle: viewModel.personalName.isEmpty ? "You" : viewModel.personalName,
                face: NavigationDrawerFace(pillar: .personal, name: viewModel.personalName, photo: personalPhoto)
            )
            switchLabel("Your homes")
            ForEach(viewModel.homes) { home in
                switchRow(.home(home), title: home.title, subtitle: home.subtitle, face: NavigationDrawerFace(pillar: .home))
            }
            if viewModel.homesLoaded {
                addRow(.addHome, title: "Add a home")
            }
            switchLabel("Your businesses")
            ForEach(viewModel.businesses) { business in
                switchRow(
                    .business(business),
                    title: business.title,
                    subtitle: business.subtitle,
                    face: NavigationDrawerFace(pillar: .business, name: business.title, photo: business.logo),
                    badge: ActiveNowStore.shared.newOrders(businessId: business.id)
                )
            }
            if viewModel.businessesLoaded {
                // "+ List a business" (spec 2.2).
                addRow(.addBusiness, title: "List a business")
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
        title: String,
        subtitle: String,
        face: NavigationDrawerFace,
        badge: Int = 0
    ) -> some View {
        let picked = viewModel.isPicked(choice)
        return Button {
            pick(choice)
        } label: {
            HStack(spacing: Spacing.s3) {
                face
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(subtitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: Spacing.s2)
                // A business's new orders (spec 2.2: "with live pending-order badge").
                if badge > 0 {
                    Text("\(badge) new")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, 7)
                        .frame(minHeight: 20)
                        .background(Theme.Color.errorSolid, in: Capsule())
                }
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
            .pointerRowHover(cornerRadius: Radii.lg)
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
            .pointerRowHover(cornerRadius: Radii.lg)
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
        clearing(NavigationDrawerClearing(switchTo: choice, from: viewModel.context)) {
            viewModel.pick(choice)
            dismiss()
            onSwitch(choice)
        }
    }
}
