//
//  SchedulingPackagesListView.swift
//  Pantopus
//
//  G8 Packages List (owner) — Stream I15. Active / Archived segmented list of
//  the owner's session packages, with the empty + payouts-gate states. Matches
//  `packageslist-frames.jsx`. Tokens only.
//

import SwiftUI

struct SchedulingPackagesListView: View {
    @State private var model: SchedulingPackagesListViewModel
    @Environment(\.dismiss) private var dismiss
    /// The list's height and that of what stands over the packages, for the note where there are none (`noteHeight`).
    @State private var pageHeight: CGFloat = 0
    @State private var aboveHeight: CGFloat = 0

    init(
        owner: SchedulingOwner,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient = .shared
    ) {
        _model = State(wrappedValue: SchedulingPackagesListViewModel(owner: owner, push: push, client: client))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            PkgTopBar(title: "Packages", onBack: { dismiss() }, trailing: {
                if model.phase != .comingSoon, model.canEdit {
                    PkgTopBarIconButton(icon: .plus, accessibilityLabel: "Create a package") { model.createPackage() }
                }
            })
            content
        }
        .cardGridScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .task { await model.load() }
        // Command-N, as the top bar's + while it is there.
        .offersKeys(create: model.phase != .comingSoon && model.canEdit
            ? AppCommandAction(title: "New Package") { model.createPackage() }
            : nil)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.packages.list")
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            loadingBody
        case .comingSoon:
            PkgComingSoon(title: "Packages")
        case let .error(message):
            PkgErrorState(message: message) { Task { await model.load() } }
        case .loaded:
            loadedBody
        }
    }

    // MARK: Loaded

    private var loadedBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    filterSegment
                    if model.canEdit {
                        if model.filter == .active { intro }
                    } else {
                        GatedLockBanner(text: "Your role can't change packages. Ask the owner.")
                            .overColumnsReadingWidth()
                    }
                    if let actionError = model.actionError {
                        PkgNote(tone: .error, icon: .alertTriangle, text: actionError)
                            .overColumnsReadingWidth()
                            .accessibilityIdentifier("packagesListActionError")
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { aboveHeight = $0 }
                stateForFilter
                Color.clear.frame(height: Spacing.s8)
            }
            .singleCardColumn(model.packages.count == 1)
            .wideColumnsMargins()
            .padding(.top, Spacing.s3)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
        .refreshable { await model.refresh() }
    }

    /// On a big screen the room left for the note of a list without packages, which stands in its middle; on phones the
    /// note keeps its own height, near the top.
    private var noteHeight: CGFloat {
        guard WideLayout.isBigScreen else { return 0 }
        return max(0, pageHeight - aboveHeight - Spacing.s3 * 3 - Spacing.s8)
    }

    @ViewBuilder
    private var stateForFilter: some View {
        if model.visiblePackages.isEmpty {
            if model.filter == .active {
                if model.showsPayoutsGate, model.canEdit {
                    payoutsGate
                } else {
                    emptyActive
                }
            } else {
                emptyArchived
            }
        } else {
            PackageCards(items: model.visiblePackages) { package in
                PackagePill(
                    package: package,
                    subtitle: model.subtitle(for: package),
                    soldLabel: model.soldLabel(for: package),
                    accent: model.accent,
                    accentBg: model.theme.accentBg,
                    canEdit: model.canEdit,
                    onTap: { model.openPackage(package) },
                    onArchive: { Task { await model.archive(package) } },
                    onRestore: { Task { await model.restore(package) } }
                )
            }
        }
    }

    private var filterSegment: some View {
        PkgSegmented(
            options: ["Active", "Archived"],
            selectedIndex: model.filter.rawValue,
            accent: model.accent
        ) { idx in model.filter = SchedulingPackagesListViewModel.Filter(rawValue: idx) ?? .active }
            .overLeadingColumn()
    }

    private var intro: some View {
        Text("Sell a bundle of sessions at a better rate. Buyers keep their price if you change it later.")
            .font(.system(size: 11.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Spacing.s1)
            .overColumnsReadingWidth()
    }

    // MARK: Empty / gate

    private var emptyActive: some View {
        EmptyState(
            icon: .layers,
            headline: "Sell a package of sessions",
            subcopy: "Bundle sessions so regulars can prepay and rebook fast.",
            cta: model.canEdit ? EmptyState.CTA(title: "Create a package") { await MainActor.run { model.createPackage() } } : nil,
            tint: model.theme.accentBg,
            accent: model.accent
        )
        // The list keeps the whole window; the note and its button keep the reading width, centered.
        .readableWidth()
        .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s10)
        .centeredClearOfFold(minHeight: noteHeight)
    }

    private var emptyArchived: some View {
        EmptyState(
            icon: .archive,
            headline: "No archived packages",
            subcopy: "Packages you archive will appear here.",
            tint: Theme.Color.appSurfaceSunken,
            accent: Theme.Color.appTextSecondary
        )
        .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s10)
        .centeredClearOfFold(minHeight: noteHeight)
    }

    private var payoutsGate: some View {
        VStack(spacing: Spacing.s4) {
            ZStack {
                Circle().fill(model.theme.accentBg).frame(width: 72, height: 72)
                Icon(.layers, size: 32, color: model.accent)
            }
            Text("Sell a package of sessions")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            Text("Bundle sessions so regulars can prepay and rebook fast.")
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            VStack(spacing: 10) {
                HStack(alignment: .top, spacing: 9) {
                    Icon(.lock, size: 16, color: Theme.Color.warning).padding(.top, 1)
                    Text("Set up payouts to sell packages.")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.warning)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                Button(
                    action: { model.connectPayments() },
                    label: {
                        HStack(spacing: 6) {
                            Icon(.externalLink, size: 14, color: Theme.Color.appTextInverse)
                            Text("Connect payments")
                                .font(.system(size: 12.5, weight: .bold))
                                .foregroundStyle(Theme.Color.appTextInverse)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(Theme.Color.primarySolid)
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .pointerLift(cornerRadius: 9)
                        .hitAreaOnBigScreens(vertical: 3)
                    }
                )
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .frame(maxWidth: 260)
            .background(Theme.Color.warningBg)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.warningLight, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        }
        .centeredClearOfFold(minHeight: noteHeight)
        .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s8)
        .padding(.horizontal, Spacing.s4)
    }

    // MARK: Loading

    private var loadingBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 36, cornerRadius: 9)
                    .overLeadingColumn()
                PackageCards(items: PackagePlaceholder.all) { _ in
                    HStack(spacing: 11) {
                        Shimmer(width: 38, height: 38, cornerRadius: 11)
                        VStack(alignment: .leading, spacing: 6) {
                            Shimmer(width: 150, height: 12)
                            Shimmer(width: 190, height: 9)
                            Shimmer(width: 64, height: 15, cornerRadius: Radii.pill)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 13)
                }
            }
            .wideColumnsMargins()
            .padding(.top, Spacing.s3)
        }
    }
}

// MARK: - Cards

/// The packages: the rows of one card on phones; on a big screen a card each, as many across as fit.
private struct PackageCards<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        if WideLayout.isBigScreen {
            SchedulingCardGrid(spacing: Spacing.s3) {
                ForEach(items) { item in
                    PkgRowCard { row(item) }
                }
            }
        } else {
            PkgRowCard {
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    row(item)
                    if index < items.count - 1 {
                        Divider().background(Theme.Color.appBorder)
                    }
                }
            }
        }
    }
}

/// A row still to come, while the list loads.
private struct PackagePlaceholder: Identifiable {
    let id: Int

    static let all = (0..<3).map(PackagePlaceholder.init)
}

// MARK: - Row

private struct PackagePill: View {
    let package: SchedulingPackageDTO
    let subtitle: String
    let soldLabel: String?
    let accent: Color
    let accentBg: Color
    let canEdit: Bool
    let onTap: () -> Void
    let onArchive: () -> Void
    let onRestore: () -> Void

    private var isArchived: Bool {
        package.isActive == false
    }

    /// A tap opens it to edit.
    private var opens: Bool {
        !isArchived && canEdit
    }

    private var accessibilityLabel: String {
        var parts = [package.name, subtitle, isArchived ? "archived" : "active"]
        if let sold = package.soldCount, sold > 0 { parts.append("\(sold) sold") }
        return parts.joined(separator: ", ")
    }

    var body: some View {
        HStack(spacing: 11) {
            Icon(.layers, size: 19, color: isArchived ? Theme.Color.appTextSecondary : accent)
                .frame(width: 38, height: 38)
                .background(isArchived ? Theme.Color.appSurfaceSunken : accentBg)
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(package.name)
                    .font(.system(size: 13.5, weight: .bold))
                    .tracking(-0.1)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                HStack(spacing: 7) {
                    PkgChip(text: isArchived ? "Archived" : "Active", tone: isArchived ? .neutral : .success, uppercased: true)
                    if let soldLabel {
                        Text(soldLabel)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .lineLimit(1)
                    }
                }
                .padding(.top, 3)
            }
            Spacer(minLength: Spacing.s2)
            if canEdit { trailing }
        }
        .padding(.vertical, 12)
        .cardRowKeysAndPointer(inset: PkgRowCardInset.side, opens: opens)
        .opacity(isArchived ? 0.6 : 1)
        .contentShape(Rectangle())
        .onTapGesture { if opens { onTap() } }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
    }

    @ViewBuilder
    private var trailing: some View {
        if isArchived {
            Button(action: onRestore) {
                Text("Restore")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                    .clickTakesAll()
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .hitAreaOnBigScreens(vertical: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Restore \(package.name)")
        } else {
            Menu {
                Button { onTap() } label: { Label { Text("Edit") } icon: { Icon(.pencil, size: 16, color: Theme.Color.appText) } }
                Button(role: .destructive, action: onArchive) { Label { Text("Archive") } icon: { Icon(
                    .archive,
                    size: 16,
                    color: Theme.Color.error
                )
                }
                }
            } label: {
                Icon(.moreVertical, size: 18, color: Theme.Color.appTextMuted)
                    .frame(width: 32, height: 32)
                    .clickTakesAll()
                    .pointerHighlight()
                    .menuRoom(horizontal: 6, vertical: 6)
            }
            .accessibilityLabel("More actions for \(package.name)")
            .menuRoomBack(horizontal: 6, vertical: 6)
        }
    }
}
