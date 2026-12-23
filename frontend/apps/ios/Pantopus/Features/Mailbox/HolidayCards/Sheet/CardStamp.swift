//
//  CardStamp.swift
//  Pantopus
//
//  A stamp of the sheet: one drawing for each occasion, leaning a little,
//  its shadow in the picture. The server names its file and the website
//  keeps it (`/holiday-cards/table/`), so a new occasion's stamp needs no
//  new build; the phone keeps each one it has loaded.
//

import SwiftUI
import UIKit

/// As wide as whoever draws it makes it. `words`: a few for the pencil's foot, over the ones printed there: what someone
/// typed, or whose words go on it.
struct CardStamp: View {
    let file: String
    var words: String?
    @State private var loaded: Loaded?

    /// With the file it is of: a search's answer changes under the same view.
    private struct Loaded {
        let file: String
        let image: UIImage
    }

    /// The drawings' own shape.
    private static let shape = CGSize(width: 242, height: 300)

    static func url(_ file: String) -> URL? {
        guard file.range(of: #"^[a-z0-9][a-z0-9-]{0,63}\.(webp|png|jpg)$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: InviteLinks.publicPageURLString(path: "/holiday-cards/table/\(file)"))
    }

    var body: some View {
        let url = Self.url(file)
        let image = loaded?.file == file ? loaded?.image : url.flatMap { PantopusImagePipeline.shared.cachedImage(for: $0) }
        ZStack {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fit)
            } else {
                // Plain paper until it's here, and where it can't come.
                RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                    .fill(MailPaper.cardPressed)
                    .padding(Spacing.s2)
                    .rotationEffect(.degrees(-2))
            }
        }
        .aspectRatio(Self.shape.width / Self.shape.height, contentMode: .fit)
        .overlay { foot }
        .task(id: image == nil ? "\(file) \(NetworkMonitor.shared.isOnline)" : file) {
            guard image == nil, let url, let picture = await PantopusImagePipeline.shared.image(for: url), !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.2)) { loaded = Loaded(file: file, image: picture) }
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder private var foot: some View {
        if let words, !words.isEmpty {
            GeometryReader { geo in
                Text(words.uppercased())
                    .font(.system(size: geo.size.width * 0.88 / CGFloat(min(24, max(9, words.count))), weight: .bold, design: .serif))
                    .tracking(0.4)
                    .foregroundStyle(MailPaper.tableToName)
                    .lineLimit(1)
                    .fixedSize()
                    .frame(width: geo.size.width * 0.782, height: geo.size.height * 0.131)
                    .background(MailPaper.stampFoot)
                    .clipped()
                    .rotationEffect(.degrees(-2))
                    .offset(x: geo.size.width * 0.126, y: geo.size.height * 0.783)
            }
        }
    }
}

extension MailPaper {
    /// The pencil stamp's foot, where the words go.
    static let stampFoot = rgb(0x2B, 0x3F, 0x63)
}

/// Loads the stamps before they show, so the sheet has them at once.
@MainActor
func loadStampsAhead(_ kinds: [CardSheetList.Kind], network: NetworkMonitor = .shared) {
    guard network.isOnline, !network.isLowData else { return }
    for url in kinds.compactMap({ CardStamp.url($0.stamp) }) where PantopusImagePipeline.shared.cachedImage(for: url) == nil {
        Task(priority: .utility) { _ = await PantopusImagePipeline.shared.image(for: url) }
    }
}
