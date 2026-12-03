//
//  TodayLocalBriefRows.swift
//  Pantopus
//
//  "Top local briefs around you" in the Morning and Evening Briefing (Around
//  you Magazine, 2026-12-02): up to two of the place's Pantopus Briefs, the
//  person's muted topics left out by the server. A row opens the story in
//  Today's Around you reader (`/app/today/around/<id>`).
//

import Observation
import SwiftUI

struct TodayLocalBriefRows: View {
    let briefs: [AroundYouLocalBriefDTO]
    /// "Leaves out your muted topics" under the rows (the briefing's card has no subtitle of its own).
    var showsNote = true

    var body: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(briefs) { brief in
                Button {
                    DeepLinkRouter.shared.handle(path: Self.path(brief))
                } label: {
                    HStack(spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(Self.meta(brief))
                                .scaledFont(11, weight: .bold, relativeTo: .caption2)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .lineLimit(1)
                            Text(brief.headline)
                                .scaledFont(15, weight: .semibold, design: .serif, relativeTo: .subheadline)
                                .foregroundStyle(Theme.Color.appText)
                                .multilineTextAlignment(.leading)
                                .lineLimit(2)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text("Open ›")
                            .scaledFont(12, weight: .bold, relativeTo: .caption)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens the brief in Around you.")
                .accessibilityIdentifier("todayLocalBrief_\(brief.storyId)")
            }
            if showsNote {
                Text("Leaves out your muted topics")
                    .scaledFont(11, relativeTo: .caption2)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s3)
    }

    /// "Politics & gov · 3 sources".
    static func meta(_ brief: AroundYouLocalBriefDTO) -> String {
        let sources = brief.sourceCount == 1 ? "1 source" : "\(brief.sourceCount) sources"
        guard let topic = brief.topicLabel, !topic.isEmpty else { return sources }
        return brief.sourceCount > 0 ? "\(topic) · \(sources)" : topic
    }

    /// The row's link: the server's, else the story's own reader path.
    static func path(_ brief: AroundYouLocalBriefDTO) -> String {
        if let link = brief.link, link.hasPrefix("/") { return link }
        return "/app/today/around/\(brief.storyId)"
    }
}

/// Today's "Top local briefs around you" for the At home half (`GET /api/hub/today`, `local_briefs`), as the web shows
/// them under the weather. Empty from a server before them, for a place with no briefs, or when the read fails.
@Observable
@MainActor
final class TodayLocalBriefsModel {
    private(set) var briefs: [AroundYouLocalBriefDTO] = []
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func load() async {
        guard let today = try? await api.request(HubEndpoints.today(), as: HubTodayPayload.self) else { return }
        briefs = Array((today.localBriefs?.items ?? []).prefix(2))
    }

    /// Another account, or no place: nothing shows until the next read.
    func clear() {
        briefs = []
    }
}

/// The At home card: "Top local briefs around you" over the rows.
struct TodayLocalBriefsCard: View {
    let model: TodayLocalBriefsModel

    var body: some View {
        if !model.briefs.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Top local briefs around you", style: .overline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityAddTraits(.isHeader)
                    Text("Leaves out your muted topics")
                        .scaledFont(12, relativeTo: .caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.top, Spacing.s3)
                TodayLocalBriefRows(briefs: model.briefs, showsNote: false)
            }
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .padding(.top, Spacing.s6)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("todayLocalBriefs")
        }
    }
}
