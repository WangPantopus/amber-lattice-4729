//
//  VaultFolderColumn.swift
//  Pantopus
//
//  The Vault's folders in their own column beside the saved items, on a big
//  screen (`VaultListView`): the drawers over their folders, and a tap lists
//  that folder's items on the right.
//

import SwiftUI

struct VaultFolderColumn: View {
    @Bindable var viewModel: VaultListViewModel

    var body: some View {
        VStack(spacing: Spacing.s0) {
            TabStrip(tabs: VaultListViewModel.drawerTabs, selected: $viewModel.selectedTab)
                .background(Theme.Color.appSurface)
            Divider().background(Theme.Color.appBorderSubtle)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    row(nil, label: "All saved mail", icon: .archive)
                    if viewModel.folders.isEmpty, viewModel.isLoadingFolders {
                        ForEach(0..<5, id: \.self) { _ in
                            Shimmer(height: 44, cornerRadius: Radii.md)
                        }
                        .accessibilityHidden(true)
                    }
                    ForEach(viewModel.cabinets) { cabinet in
                        if let title = cabinet.title {
                            SectionHeader(title)
                                .padding(.horizontal, Spacing.s3)
                                .padding(.top, Spacing.s4)
                        }
                        ForEach(cabinet.folders) { folder in
                            row(folder, label: folder.label, icon: MailboxVaultFolderIcon.fromRaw(folder.icon).icon)
                        }
                    }
                }
                .padding(Spacing.s3)
            }
            .refreshable { await viewModel.refresh() }
        }
        .background(Theme.Color.appBg)
        .task(id: viewModel.needsHomeNames) { await viewModel.loadHomeNames() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("vaultFolders")
    }

    /// A folder, or everything saved (`folder` nil).
    private func row(_ folder: VaultFolderDTO?, label: String, icon: PantopusIcon) -> some View {
        let isListed = viewModel.isListed(folder)
        let ink = isListed ? Theme.Color.primaryInk : Theme.Color.appText
        let count = folder?.itemCount ?? 0
        return Button { viewModel.openFolder(folder) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 20, color: isListed ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                Text(label)
                    .font(.system(size: 15, weight: isListed ? .semibold : .regular))
                    .foregroundStyle(ink)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if count > 0 {
                    Text("\(count)")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 44)
            .background(
                isListed ? Theme.Color.primary50 : Color.clear,
                in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            )
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(count > 0 ? "\(label), \(count) saved" : label)
        .accessibilityAddTraits(isListed ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("vaultFolder_\(folder?.id ?? "all")")
    }
}
