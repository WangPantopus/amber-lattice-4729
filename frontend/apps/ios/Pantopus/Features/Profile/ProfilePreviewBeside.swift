//
//  ProfilePreviewBeside.swift
//  Pantopus
//
//  "Preview as" on a big screen wide enough for a sidebar: the audiences on the left and your profile as the one
//  picked sees it beside them, so looking as the next one is a tap. In a narrower iPad window and on the open iPhone
//  Duo the preview's banner opens the same list as a menu. Phones show the preview alone, as before (Done, then Preview
//  as again).
//

import SwiftUI

/// The audiences a preview's own banner can change to, where no list of them stands beside the page.
struct ProfilePreviewChoices {
    let audiences: [ProfileAudience]
    let pick: @MainActor (ProfileAudience) -> Void
}

extension EnvironmentValues {
    @Entry var profilePreviewChoices: ProfilePreviewChoices?
}

struct ProfilePreviewBeside<Page: View>: View {
    let audiences: [ProfileAudience]
    @ViewBuilder let page: (ProfileAudience) -> Page

    @State private var audience: ProfileAudience
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(
        audiences: [ProfileAudience],
        first: ProfileAudience,
        @ViewBuilder page: @escaping (ProfileAudience) -> Page
    ) {
        self.audiences = audiences
        self.page = page
        _audience = State(initialValue: first)
    }

    var body: some View {
        if WideLayout.mayBeBigScreen {
            HStack(spacing: Spacing.s0) {
                if showsList {
                    sidebar
                    Divider().background(Theme.Color.appBorderSubtle)
                }
                // Each audience's page reads its own profile.
                page(audience).id(audience)
                    .environment(\.profilePreviewChoices, bannerChoices)
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        } else {
            page(audience)
        }
    }

    private var showsList: Bool {
        WideLayout.showsSidebar(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    private var bannerChoices: ProfilePreviewChoices? {
        guard WideLayout.isBigScreen, width > 0, !showsList, audiences.count > 1 else { return nil }
        return ProfilePreviewChoices(audiences: audiences) { audience = $0 }
    }

    private var sidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Preview your profile as")
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.bottom, Spacing.s2)
                ForEach(audiences) { row($0) }
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s4)
        }
        .frame(width: 300)
        .background(Theme.Color.appSurface)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profilePreviewSidebar")
    }

    private func row(_ item: ProfileAudience) -> some View {
        let isShown = item == audience
        return Button { audience = item } label: {
            HStack(spacing: Spacing.s3) {
                Icon(item.icon, size: 18, color: item.tint)
                    .frame(width: 36, height: 36)
                    .background(item.tintBackground)
                    .clipShape(Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(item.detail)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(
                isShown ? Theme.Color.primary50 : Color.clear,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isShown ? .isSelected : [])
        .accessibilityIdentifier("profilePreviewSidebar_\(item.rawValue)")
    }
}
