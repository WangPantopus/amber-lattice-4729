//
//  ReinventedKeptItem.swift
//  Pantopus
//
//  "Pulse, reinvented": a kept Moment that has ended for everyone, opened from its row in the list or its pin on the map
//  (LEAD-9, 11-28 13:3x: a kept Moment's tap never lands on an ended-Moment screen). The viewer plays only what is live and
//  the single-Moment read answers 410 once a Moment ends, kept or not; a kept one is a post that stays, so it opens as its
//  row shows it, bigger: its picture or card, who and where, when it was posted, its words, "Kept · stays".
//

import SwiftUI

struct ReinventedKeptItem: View {
    let moment: MomentDTO
    let onClose: () -> Void
    /// Who posted it opens their profile on the host's stack; without one (the iPad's floating post window) the profile
    /// opens in a sheet over this, as from a Moment's viewer.
    var onAuthor: (() -> Void)?
    @State private var profile: MomentsViewerProfile?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(moment.together.retake?.tag ?? moment.together.convergence?.tag ?? moment.together.pinboard?.tag ?? "Kept · stays")
                    .pulseFont(12.5, weight: .bold)
                    .foregroundStyle(Theme.Color.primaryTint)
                ReinventedAtlasPicture(moment: moment, large: true)
                    .frame(maxWidth: .infinity)
                    .frame(height: 420)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .accessibilityHidden(true)
                ReinventedMomentAuthor(moment: moment, onAuthor: authorTap) {
                    HStack(spacing: Spacing.s2) {
                        MomentAvatar(author: moment.author, size: 28)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(moment.author.name)
                                .pulseFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(1)
                            Text(when)
                                .pulseFont(12)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                }
                if let caption = moment.caption, !caption.isEmpty {
                    Text(caption)
                        .pulseFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button("Close", action: onClose)
                    .buttonStyle(.bordered)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("reinventedPulse.keptItem.close")
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .momentsProfileSheet($profile, systemScheme: colorScheme)
        .accessibilityIdentifier("reinventedPulse.keptItem")
    }

    /// The host's way to the profile, else this sheet's own; none for the Pantopus account or a made-up name.
    private var authorTap: (() -> Void)? {
        onAuthor ?? MomentsViewerProfile(moment.author).map { open in { profile = open } }
    }

    /// "Thursday · 3:10 PM · Camas": the day and time it was posted, and where.
    private var when: String {
        [
            ReinventedAtlasModel.dayWords(moment.createdAtDate),
            ReinventedAtlasModel.timeWords(moment.createdAtDate),
            moment.placeLabel
        ]
        .filter { !$0.isEmpty }
        .joined(separator: " · ")
    }
}
