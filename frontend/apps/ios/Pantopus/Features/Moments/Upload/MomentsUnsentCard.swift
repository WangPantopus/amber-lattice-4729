//
//  MomentsUnsentCard.swift
//  Pantopus
//
//  "One Moment wasn't posted." over Pulse's list, after the app was closed before the server had it (`MomentsUnsent`):
//  its picture and words, "Continue sharing" and "Discard". With more than one waiting they are offered one by one.
//

import SwiftUI

struct MomentsUnsentCard: View {
    @State private var unsent = MomentsUnsent.shared
    @State private var asksDiscard = false
    @State private var picture: UIImage?

    var body: some View {
        if let first = unsent.waiting.first {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    if let picture {
                        Image(uiImage: picture)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 48, height: 60)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Text(detail(of: first))
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(3)
                        if let problem = unsent.problem {
                            Text(problem)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(Theme.Color.error)
                                .accessibilityIdentifier("momentsUnsent.problem")
                        }
                    }
                    Spacer(minLength: Spacing.s0)
                }
                .accessibilityElement(children: .combine)
                HStack(spacing: Spacing.s2) {
                    CompactButton(title: unsent.sending == nil ? "Continue sharing" : "Sharing…") {
                        Task { await unsent.send(first) }
                    }
                    .accessibilityIdentifier("momentsUnsent.continue")
                    CompactButton(title: "Discard", variant: .ghost) { asksDiscard = true }
                        .accessibilityIdentifier("momentsUnsent.discard")
                }
                .disabled(unsent.sending != nil)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityIdentifier("momentsUnsent")
            .task(id: first.id) { picture = await Self.picture(of: first) }
            .alert("Discard this Moment?", isPresented: $asksDiscard) {
                Button("Discard", role: .destructive) { unsent.discard(first) }
                Button("Keep", role: .cancel) {}
            } message: {
                Text("Its picture and words are only on this phone. They will be gone.")
            }
        }
    }

    /// The photo, or the video's poster, small; none for a text card.
    private static func picture(of moment: MomentUnsent) async -> UIImage? {
        guard let part = moment.parts.first, let folder = part.folderId, let media = part.media,
              let url = MomentsUploader.picture(folder, media: media) else { return nil }
        return await UIImage(contentsOfFile: url.path)?.byPreparingThumbnail(ofSize: CGSize(width: 144, height: 192))
    }

    private var title: String {
        let count = unsent.waiting.count
        return count == 1 ? "One Moment wasn't posted." : "\(count) Moments weren't posted. This is the first."
    }

    /// Its words, or when it was made; and what of it isn't kept.
    private func detail(of moment: MomentUnsent) -> String {
        let made = "Made \(moment.created.formatted(date: .omitted, time: .shortened)), and only on this phone."
        let words = moment.words.map { "“\($0)”" } ?? made
        return moment.losesSound ? "\(words) Its recorded sound wasn't kept." : words
    }
}
