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
    /// Who posted it opens their profile; nil leaves it plain.
    var onAuthor: (() -> Void)?

    var body: some View {
        ScrollView {
            // Where the sheet holds two phone-wide columns (a page sheet on an iPad), the picture on the left and who,
            // when and the words on the right; elsewhere one column, as before.
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text(moment.together.retake?.tag ?? moment.together.convergence?.tag ?? moment.together.pinboard?.tag ?? "Kept · stays")
                        .pulseFont(12.5, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryTint)
                    ReinventedAtlasPicture(moment: moment, large: true)
                        .frame(maxWidth: .infinity)
                        .frame(height: 420)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .accessibilityHidden(true)
                }
                .placeColumn(.leading, order: 0)
                details
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("reinventedPulse.keptItem")
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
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
