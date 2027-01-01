//
//  AddHomeShortSteps.swift
//  Pantopus
//
//  Add Home in two steps (FASTVERIFY drawings 1 and 2, `home_short_add`):
//  "Find your home" with the checked address and its unit, then "How do you
//  live here?". The same wizard, view model and checks as the four steps;
//  only what the person sees and fills in is shorter.
//

import SwiftUI

/// The small green label above a two-step heading: "Your home", or the address on the second step.
struct AddHomeShortLabel: View {
    let text: String

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.house, size: 13, strokeWidth: 2.25, color: Theme.Color.success)
                .accessibilityHidden(true)
            Text(text, style: .overline)
                .foregroundStyle(Theme.Color.success)
                .lineLimit(2)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .background(Capsule().fill(Theme.Color.successBg))
        .accessibilityElement(children: .combine)
    }
}

/// The founder's line about the typed address, on "1 of 2" from the first keystroke to the checked address.
struct AddHomeShortPrivacyLine: View {
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            // The founder's line, verbatim (no closing period).
            Text("Only you see the address you type, others see your first name and last initial, never your address")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("addHome_short_privacyLine")
    }
}

// MARK: - 1 of 2: the checked address

struct AddHomeShortFindStep: View {
    @Bindable var viewModel: AddHomeWizardViewModel
    @FocusState private var unitFocused: Bool

    var body: some View {
        // As on the page before it, so the map stays where it was.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                AddHomeShortLabel(text: "Your home")
                HeadlineBlock("Find your home", subtitle: "Type your street address and pick it from the list.")
            }
            .placeColumn(.leading, order: 0)
            address
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 1)
            AddHomeCheckedMap(
                address: viewModel.geocodedAddress,
                isChecking: viewModel.isCheckingAddress,
                found: viewModel.foundPlace
            )
            .placeColumn(.trailing, order: 2)
        }
    }

    private var address: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            searchedAddress
            if let mismatch = viewModel.zipMismatch {
                ZipMismatchBanner(mismatch: mismatch) { viewModel.applyGeocodedZip() }
            } else if let address = viewModel.geocodedAddress, viewModel.isGeocodeResolved {
                checkedAddress(address)
            } else if viewModel.isCheckingAddress {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel("Checking the address")
            }
            AddHomeShortPrivacyLine()
        }
    }

    /// The picked address in the search box; a tap goes back to the search to change it.
    private var searchedAddress: some View {
        Button(action: viewModel.leadingTapped) {
            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 18, color: Theme.Color.appTextSecondary)
                Text(viewModel.homeSearchQuery.isEmpty ? viewModel.form.address.street : viewModel.homeSearchQuery)
                    .font(Theme.Font.body)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.primary600, lineWidth: 1.5)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Search by address or nearby")
        .accessibilityValue(viewModel.homeSearchQuery)
        .accessibilityHint("Change the address")
        .accessibilityIdentifier("addHome_short_searchedAddress")
    }

    private func checkedAddress(_ address: AddHomeGeocodedAddress) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) {
                    checkedLabel
                    Spacer(minLength: 0)
                    if viewModel.uspsConfirmed { confirmedChip }
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    checkedLabel
                    if viewModel.uspsConfirmed { confirmedChip }
                }
            }
            Text(address.street)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text("\(address.city), \(address.state) \(address.zipCode)")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let notice = viewModel.postalNotice {
                AddHomePostalNoticeRow(notice: notice)
            }
            Text("Apartment or unit")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s2)
            TextField("Apartment or unit", text: $viewModel.shortUnitInput, prompt: Text("None for this home"))
                .font(Theme.Font.body)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .focused($unitFocused)
                .submitLabel(.done)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 48)
                .typesInFieldOnTap($unitFocused)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("addHome_short_unit")
            Text("Leave empty if your home has none.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("addHome_short_checkedAddress")
    }

    private var checkedLabel: some View {
        Text(viewModel.validatedAddressId == nil ? "Your address" : "Checked address", style: .overline)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private var confirmedChip: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.success)
            Text("Confirmed with USPS")
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(Theme.Color.success)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(Capsule().fill(Theme.Color.successBg))
        // A label, not reading text: capped so it stays a chip beside the address at the largest sizes.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("addHome_short_uspsConfirmed")
    }
}

// MARK: - 2 of 2: how you live here

struct AddHomeShortRoleStep: View {
    @Bindable var viewModel: AddHomeWizardViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The step's width, for the cards' row.
    @State private var width: CGFloat = 0
    /// The half-folded Duo's crease where it runs through the cards.
    @State private var fold: CGRect?

    var body: some View {
        // One column on every screen, all of it in the leading one of two: so on the half-folded Duo it keeps to one side
        // of the crease.
        WideColumns {
            AddHomeShortLabel(text: viewModel.form.address.street)
                .placeColumn(.leading, order: 0)
            HeadlineBlock("How do you live here?", subtitle: "Pick the one that fits. It sets which tools you get.")
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 1)
            roles
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 2)
            countyNote
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 3)
        }
    }

    /// For a home somebody already added nothing is filled in: an owner shows that they own it, everybody else asks.
    private var whatHappensNext: String {
        if viewModel.asksToJoin { return "We tell the people there who can let you in. Until then you see nothing of the home." }
        return viewModel.isClaimingExistingHome
            ? "Next you show that you own it."
            : "We fill in your home's type, size and year built from the county record. Check them anytime in Place."
    }

    private var countyNote: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 16, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(whatHappensNext)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("addHome_short_countyNote")
    }

    /// One under the other on phones, in a narrow window and where the half-folded Duo's crease runs down through them;
    /// side by side on a big screen where each card gets about 190 pt, below the accessibility text sizes.
    private var roles: some View {
        let isCreased = fold.map { $0.height > $0.width } ?? false
        let across = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && width >= 600 && !isCreased
        let layout = across
            ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s2)) : AnyLayout(VStackLayout(spacing: Spacing.s2))
        return layout {
            ForEach(AddHomeRole.allCases, id: \.self) { role in
                row(role, fillsHeight: across)
            }
        }
        // The cards side by side are as tall as the tallest.
        .fixedSize(horizontal: false, vertical: across)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsActiveFold($fold)
    }

    private func row(_ role: AddHomeRole, fillsHeight: Bool) -> some View {
        let selected = viewModel.form.role == role
        return Button { viewModel.selectRole(role) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .stroke(selected ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 2)
                        .frame(width: 22, height: 22)
                    if selected {
                        Circle().fill(Theme.Color.primary600).frame(width: 12, height: 12)
                    }
                }
                .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(Self.title(role))
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(Self.detail(role))
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(Spacing.s3)
            .frame(maxHeight: fillsHeight ? .infinity : nil, alignment: .top)
            .background(selected ? Theme.Color.infoBg : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(selected ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: selected ? 2 : 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("addHome_role_\(role.rawValue)")
    }

    static func title(_ role: AddHomeRole) -> String {
        switch role {
        case .owner: "I own it"
        case .tenant: "I rent it"
        case .householdMember: "I live here with family or friends"
        }
    }

    static func detail(_ role: AddHomeRole) -> String {
        switch role {
        case .owner: "You can confirm ownership with a document later."
        case .tenant: "The lease is in your name or a housemate's."
        case .householdMember: "Someone else owns or rents it."
        }
    }
}
