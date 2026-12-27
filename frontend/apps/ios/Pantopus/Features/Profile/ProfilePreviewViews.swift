//
//  ProfilePreviewViews.swift
//  Pantopus
//
//  Preview as, on your own profile (the 11-01 redesign, `PreviewMenu.dc.html`,
//  `PreviewAnyone.dc.html`): the audiences, the chooser, the preview's banner,
//  and what signed-out visitors get instead of posts. The server answers
//  exactly as each audience (`?as=`, owner only).
//

import SwiftUI

// MARK: - Audiences

/// Who your profile is previewed as. The server answers exactly as that
/// audience (`?as=`, owner only). The distances (phase 5, board 15) are a
/// signed-in person that far from your home who isn't connected; only the
/// profile with sources knows them, and only while its `preview_as` action
/// lists them.
public enum ProfileAudience: String, CaseIterable, Sendable, Hashable, Identifiable {
    case anyone
    case neighbors
    case connections
    case world
    case country
    case region
    case city
    case town
    case nearby

    public var id: String {
        rawValue
    }

    /// Preview as's three audiences, for a page that doesn't draw distances (and today's profile).
    static let everyone: [ProfileAudience] = [.anyone, .neighbors, .connections]
    /// With distances, farthest first: anyone with the link, each distance, then a connection.
    static let byDistance: [ProfileAudience] = [.anyone, .world, .country, .region, .city, .town, .nearby, .connections]

    /// The audiences a page's `preview_as` action offers: by distance when it lists `world`.
    static func offered(_ views: [String]?) -> [ProfileAudience] {
        views?.contains("world") == true ? byDistance : everyone
    }

    /// The same audience in the page with sources' words (`?as=` on `GET /api/profile-page/…`).
    var sourcesView: String {
        switch self {
        case .anyone: "link"
        case .neighbors: "member"
        case .connections: "connection"
        default: rawValue
        }
    }

    /// The same audience for today's reads (the old profile read, posts, pinned posts), which know three: a distance
    /// is a signed-in person you aren't connected to.
    var oldAudience: String {
        switch self {
        case .anyone, .connections: rawValue
        default: ProfileAudience.neighbors.rawValue
        }
    }

    /// A signed-in person who isn't connected: the audience whose buttons are Connect and Message.
    var isSignedInStranger: Bool {
        self != .anyone && self != .connections
    }

    var title: String {
        switch self {
        case .anyone: "Anyone with the link"
        case .neighbors: "People on Pantopus"
        case .connections: "Your connections"
        case .world: "Someone far away"
        case .country: "Someone in your country"
        case .region: "Someone in your region"
        case .city: "Someone in your city"
        case .town: "Someone in your town"
        case .nearby: "Someone nearby"
        }
    }

    var detail: String {
        switch self {
        case .anyone: "People who aren't signed in, like someone you text your link to."
        case .neighbors: "Signed-in people you aren't connected to."
        case .connections: "They also see posts you shared only with connections."
        case .world: "Signed in, in another country or without a verified home."
        case .country: "Signed in, more than 150 miles from your home."
        case .region: "Signed in, within 150 miles of your home."
        case .city: "Signed in, within 25 miles of your home."
        case .town: "Signed in, within 5 miles of your home."
        case .nearby: "Signed in, within a mile of your home."
        }
    }

    var bannerTitle: String {
        switch self {
        case .anyone: "Previewing as anyone with the link"
        case .neighbors: "Previewing as people on Pantopus"
        case .connections: "Previewing as a connection"
        default: "Previewing as \(title.prefix(1).lowercased() + title.dropFirst())"
        }
    }

    var bannerDetail: String {
        switch self {
        case .anyone: "What people who aren't signed in see."
        case .neighbors: "What people you aren't connected to see."
        case .connections: "What your connections see."
        default: detail
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .anyone: .globe
        case .neighbors, .world: .home
        case .connections: .users
        default: .mapPin
        }
    }

    var tint: Color {
        switch self {
        case .anyone: Theme.Color.primaryInk
        case .connections: Theme.Color.magic
        default: Theme.Color.home
        }
    }

    var tintBackground: Color {
        switch self {
        case .anyone: Theme.Color.primary100
        case .connections: Theme.Color.magicBg
        default: Theme.Color.homeBg
        }
    }
}

// MARK: - Preview as

/// "Preview your profile as" (`PreviewMenu.dc.html`).
@MainActor
struct ProfilePreviewMenu: View {
    /// The audiences to offer: `ProfileAudience.offered(_:)` from the page's `preview_as` action.
    var audiences: [ProfileAudience] = ProfileAudience.everyone
    let onPick: @MainActor (ProfileAudience) -> Void

    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var disc: CGFloat = 40

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text("Preview your profile as")
                    .scaledFont(22, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, Spacing.s1)
                Text("See it exactly the way each group does.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.horizontal, Spacing.s1)
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s4)
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(audiences.enumerated()), id: \.element.id) { index, audience in
                        Button {
                            onPick(audience)
                        } label: {
                            audienceRow(audience)
                        }
                        .buttonStyle(.plain)
                        .pointerRowHover(cornerRadius: Radii.xl)
                        .accessibilityIdentifier("profilePreviewAs_\(audience.rawValue)")
                        if index < audiences.count - 1 {
                            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).padding(.leading, 66)
                        }
                    }
                }
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                Button {
                    dismiss()
                } label: {
                    Text("Cancel")
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: 14)
                .padding(.top, 14)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s6)
            .padding(.bottom, Spacing.s5)
        }
        .background(Theme.Color.appSurface)
        .closesOnEscape("Cancel") { dismiss() }
        .accessibilityIdentifier("profilePreviewMenu")
    }

    private func audienceRow(_ audience: ProfileAudience) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(audience.icon, size: disc * 0.5, color: audience.tint)
                .frame(width: disc, height: disc)
                .background(audience.tintBackground)
                .clipShape(Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(audience.title)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(audience.detail)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 76)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// "Previewing as anyone with the link" with Done, in place of the top bar. On a big screen without the list of
/// audiences beside the page, its words open that list as a menu (`ProfilePreviewBeside`).
@MainActor
struct ProfilePreviewBanner: View {
    let audience: ProfileAudience
    let onDone: @MainActor () -> Void
    @Environment(\.profilePreviewChoices) private var choices

    var body: some View {
        HStack(spacing: 10) {
            if let choices {
                Menu {
                    Section("Preview your profile as") {
                        ForEach(choices.audiences) { item in
                            // A second text in a menu item is its small line.
                            Toggle(isOn: Binding(get: { item == audience }, set: { _ in choices.pick(item) })) {
                                Text(item.title)
                                Text(item.detail)
                            }
                        }
                    }
                } label: {
                    words(opensMenu: true)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .menuStyle(.button)
                .buttonStyle(.plain)
                .accessibilityLabel("\(audience.bannerTitle). \(audience.bannerDetail)")
                .accessibilityHint("Shows the others you can preview as")
                .accessibilityIdentifier("profilePreviewChoose")
            } else {
                words(opensMenu: false)
            }
            Button(action: onDone) {
                Text("Done")
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .padding(.horizontal, 10)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("profilePreviewDone")
        }
        .padding(.vertical, Spacing.s2)
        .padding(.leading, 14)
        .padding(.trailing, Spacing.s1)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.primary200, lineWidth: 1)
        )
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s1)
        .closesOnEscape("Done", perform: onDone)
        .accessibilityIdentifier("profilePreviewBanner")
    }

    private func words(opensMenu: Bool) -> some View {
        HStack(spacing: 10) {
            Icon(.eye, size: 20, color: Theme.Color.primaryInk)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: Spacing.s1) {
                    Text(audience.bannerTitle)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if opensMenu {
                        Icon(.chevronDown, size: 16, color: Theme.Color.primaryInk)
                    }
                }
                Text(audience.bannerDetail)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }
}

/// What signed-out visitors get in place of posts: they can't read them.
@MainActor
struct ProfileSignInRequiredCard: View {
    let firstName: String

    var body: some View {
        VStack(spacing: Spacing.s0) {
            Icon(.lock, size: 22, color: Theme.Color.appTextSecondary)
                .frame(width: 48, height: 48)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(Circle())
                .accessibilityHidden(true)
            Text("Posts are for people on Pantopus")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, Spacing.s3)
                .accessibilityAddTraits(.isHeader)
            Text("Sign in or join Pantopus to see \(firstName)'s posts and pinned posts.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 280)
                .padding(.top, 6)
            Text("Sign in")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .padding(.horizontal, Spacing.s5)
                .frame(minHeight: 44)
                .overlay(Capsule().strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1))
                .padding(.top, Spacing.s4)
                // A preview: the visitor's button, shown, not used.
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s6)
        .padding(.horizontal, Spacing.s5)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileSignInRequired")
    }
}
