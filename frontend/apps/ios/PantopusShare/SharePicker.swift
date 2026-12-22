//
//  SharePicker.swift
//  PantopusShare
//
//  The extension's one screen: "Sharing as <name>", then a card for each
//  place in Pantopus the shared thing can go, each a small picture of how it
//  will look there with its button underneath. A phone shows them in one row;
//  the larger sheet on an iPad and the open iPhone Duo fills with them, in one
//  row or two, none of them on the fold while the Duo is half folded. Nobody
//  signed in: a line saying so and "Open Pantopus".
//

import SwiftUI

/// The extension is its own bundle, without the app's design tokens: these are the same colours.
private enum ShareColor {
    /// `Theme.Color.primaryFill`: white words on it in light and dark.
    static let fill = Color(red: 3 / 255, green: 105 / 255, blue: 161 / 255)
    static let line = Color(uiColor: .separator)
    static let ghost = Color(uiColor: .systemGray5)
    static let paper = Color(uiColor: .secondarySystemGroupedBackground)
    static let page = Color(uiColor: .systemGroupedBackground)
}

struct SharePicker: View {
    let model: ShareModel
    let onPick: (ShareInDestination) -> Void
    let onOpenApp: () -> Void
    let onDone: () -> Void
    let onCancel: () -> Void

    /// The half-folded iPhone Duo's fold where it crosses the cards' part of the sheet, else nil.
    @State private var fold: CGRect?

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            Group {
                if model.account == nil {
                    message(
                        "Sign in to Pantopus first",
                        "Open Pantopus and sign in, then share again.",
                        button: "Open Pantopus",
                        action: onOpenApp
                    )
                } else if model.waitsForApp {
                    message("Open Pantopus to finish", "What you shared is waiting there.", button: "Done", action: onDone)
                } else if let failure = model.failure {
                    message(failure, nil, button: "Close", action: onCancel)
                } else if let chat = model.suggestedChat {
                    VStack(spacing: 12) {
                        ProgressView()
                        Text("Opening your chat with \(chat.name)")
                            .font(.system(size: 15))
                            .foregroundStyle(.secondary)
                    }
                    .centeredClearOfFold()
                } else {
                    cards
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(ShareColor.page.ignoresSafeArea())
    }

    private var header: some View {
        ZStack {
            if let account = model.account {
                (Text("Sharing as ") + Text(account.name).fontWeight(.semibold))
                    .font(.system(size: 16))
                    .lineLimit(1)
                    .padding(.horizontal, 72)
                    .accessibilityIdentifier("shareIn.sharingAs")
            } else {
                Text("Pantopus").font(.system(size: 16, weight: .semibold))
            }
            HStack {
                Button("Cancel", action: onCancel)
                    // Not once a card is tapped: Cancel drops what was shared, and Esc there means Done.
                    .keyboardShortcut(model.sending == nil ? KeyboardShortcut.cancelAction : nil)
                    .font(.system(size: 16))
                    .foregroundStyle(ShareColor.fill)
                    .accessibilityIdentifier("shareIn.cancel")
                Spacer()
            }
            .padding(.horizontal, 16)
        }
        .frame(height: 56)
    }

    private var cards: some View {
        GeometryReader { box in
            if let grid = ShareCardGrid(count: model.destinations.count, box: box.size, fold: fold) {
                gridCards(grid)
            } else {
                rowOfCards(box)
            }
        }
        .readsActiveFold($fold)
    }

    /// The large sheet's cards: as large as fit, in one row or two, the last row centered.
    private func gridCards(_ grid: ShareCardGrid) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(grid.areas.indices, id: \.self) { index in
                let area = grid.areas[index]
                VStack(spacing: ShareCardGrid.rowGap) {
                    ForEach(grid.rows(of: model.destinations, in: index), id: \.self) { row in
                        HStack(alignment: .top, spacing: ShareCardGrid.gap) {
                            ForEach(row, id: \.self) { destination in
                                card(destination, width: grid.width, buttonHeight: ShareCardGrid.button)
                            }
                        }
                    }
                }
                .frame(width: area.width, height: area.height)
                .offset(x: area.minX, y: area.minY)
            }
        }
    }

    /// A phone's cards.
    private func rowOfCards(_ box: GeometryProxy) -> some View {
        Group {
            let destinations = model.destinations
            let row = ShareCardGrid.phoneRow(count: destinations.count, box: box.size)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: row.gap) {
                    ForEach(destinations, id: \.self) { destination in
                        card(destination, width: row.width)
                    }
                }
                .padding(.horizontal, 16)
                .frame(minWidth: box.size.width)
            }
            .frame(maxHeight: .infinity)
        }
    }

    private func card(_ destination: ShareInDestination, width: CGFloat, buttonHeight: CGFloat = 34) -> some View {
        Button {
            onPick(destination)
        } label: {
            VStack(spacing: ShareCardGrid.aboveButton) {
                mock(destination, width: width)
                    .frame(width: width, height: width * ShareCardGrid.shape)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(ShareColor.line, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.12), radius: 8, y: 4)
                ZStack {
                    if model.sending == destination {
                        ProgressView().tint(.white)
                    } else {
                        Text(destination.title)
                            .font(.system(size: width < 76 ? 13 : 15, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                }
                .frame(width: width, height: buttonHeight)
                .background(ShareColor.fill, in: Capsule())
            }
        }
        .buttonStyle(.plain)
        .hoverEffect(.lift)
        .disabled(model.sending != nil)
        .accessibilityLabel(destination.spoken)
        .accessibilityIdentifier("shareIn.\(destination.rawValue)")
    }

    /// The small picture; on a card larger than a phone's it is enlarged whole, so its bars and corners grow with it.
    @ViewBuilder
    private func mock(_ destination: ShareInDestination, width: CGFloat) -> some View {
        let drawn = ShareCardGrid.phoneWidth
        let mock = ShareMock(destination: destination, thumbnail: model.thumbnail)
        if width > drawn {
            mock.frame(width: drawn, height: drawn * ShareCardGrid.shape)
                .scaleEffect(width / drawn)
        } else {
            mock
        }
    }

    private func message(_ title: String, _ detail: String?, button: String, action: @escaping () -> Void) -> some View {
        VStack(spacing: 10) {
            Text(title)
                .font(.system(size: 18, weight: .semibold))
                .multilineTextAlignment(.center)
            if let detail {
                Text(detail)
                    .font(.system(size: 15))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            Button(action: action) {
                Text(button)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 24)
                    .frame(minHeight: 44)
                    .background(ShareColor.fill, in: Capsule())
            }
            .buttonStyle(.plain)
            .keyboardShortcut(model.waitsForApp ? KeyboardShortcut.cancelAction : nil)
            .padding(.top, 8)
            .accessibilityIdentifier("shareIn.messageButton")
        }
        .padding(.horizontal, 32)
        .centeredClearOfFold()
    }
}

/// How the cards fill the large sheet an iPad and the open iPhone Duo give the extension: in one row, or in two when that
/// makes them about as large or larger. Nil where it would gain nothing, and on every sheet of a phone and the closed Duo:
/// none is both 500 pt wide and 440 pt tall under the header, whichever way up, so those keep their one row.
struct ShareCardGrid: Equatable {
    /// A phone card's width, the most it gets there.
    static let phoneWidth: CGFloat = 96
    /// A card's height for its width: a phone's screen.
    static let shape: CGFloat = 1.75
    static let aboveButton: CGFloat = 14
    static let button: CGFloat = 38
    static let gap: CGFloat = 20
    static let rowGap: CGFloat = 20
    private static let margin: CGFloat = 20
    private static let widest: CGFloat = 200

    let across: Int
    let width: CGFloat
    /// Where the rows are centered: in the whole sheet together, or one each side of the fold.
    let areas: [CGRect]

    /// `fold`: the iPhone Duo's while it is half folded across `box`; no card lies on it. Held like a laptop, the cards are a
    /// row above it and a row below when that makes them no smaller (five do, four are larger in one row). Fewer, or with the
    /// fold down the sheet, take the larger side together.
    init?(count: Int, box: CGSize, fold: CGRect? = nil) {
        guard count > 0 else { return nil }
        if let fold, let sides = Self.sides(of: fold, in: box) {
            let larger = sides[0].width * sides[0].height >= sides[1].width * sides[1].height ? sides[0] : sides[1]
            let together = Self.largest(count: count, box: larger.size)
            let half = (count + 1) / 2
            let apart = sides.map { Self.width(across: half, rows: 1, box: $0.size) }.min() ?? 0
            let splits = count > 3 && fold.width > fold.height && apart >= together.width
            across = splits ? half : together.across
            width = splits ? apart : together.width
            areas = splits ? sides : [larger]
            guard width > 0 else { return nil }
            return
        }
        guard box.width >= 500, box.height >= 440 else { return nil }
        (across, width) = Self.largest(count: count, box: box)
        areas = [CGRect(origin: .zero, size: box)]
        guard width > Self.phoneRow(count: count, box: box).width else { return nil }
    }

    /// The rows centered in one of `areas`.
    func rows<Item>(of items: [Item], in area: Int) -> [[Item]] {
        let rows = stride(from: 0, to: items.count, by: across).map { Array(items[$0..<min($0 + across, items.count)]) }
        return areas.count == 1 ? rows : Array(rows.dropFirst(area).prefix(1))
    }

    /// A phone's row. All of them show at once: four across at the size of the phone's own share cards, five a little
    /// smaller and closer. Sized for four when there are fewer, so two or three aren't oversized.
    static func phoneRow(count: Int, box: CGSize) -> (width: CGFloat, gap: CGFloat) {
        let across = CGFloat(min(max(count, 4), 5))
        let gap: CGFloat = across > 4 ? 8 : 12
        return (min(phoneWidth, (box.width - 32 - gap * (across - 1)) / across), gap)
    }

    /// One row, or two where that makes the cards about as large or larger.
    private static func largest(count: Int, box: CGSize) -> (across: Int, width: CGFloat) {
        let one = width(across: count, rows: 1, box: box)
        let half = (count + 1) / 2
        let two = width(across: half, rows: 2, box: box)
        // Two rows fill the sheet: worth cards a little smaller.
        return count > 3 && two >= one * 0.9 ? (half, two) : (count, one)
    }

    /// The sheet above and below a fold across it, or left and right of one down it; nil where it isn't inside the sheet.
    private static func sides(of fold: CGRect, in box: CGSize) -> [CGRect]? {
        if fold.height > fold.width {
            guard fold.minX > 0, fold.maxX < box.width else { return nil }
            return [
                CGRect(x: 0, y: 0, width: fold.minX, height: box.height),
                CGRect(x: fold.maxX, y: 0, width: box.width - fold.maxX, height: box.height)
            ]
        }
        guard fold.minY > 0, fold.maxY < box.height else { return nil }
        return [
            CGRect(x: 0, y: 0, width: box.width, height: fold.minY),
            CGRect(x: 0, y: fold.maxY, width: box.width, height: box.height - fold.maxY)
        ]
    }

    private static func width(across: Int, rows: Int, box: CGSize) -> CGFloat {
        let cards = CGFloat(across), lines = CGFloat(rows)
        let byWidth = (box.width - 2 * margin - gap * (cards - 1)) / cards
        let byHeight = ((box.height - 2 * margin - rowGap * (lines - 1)) / lines - aboveButton - button) / shape
        return min(byWidth, byHeight, widest).rounded(.down)
    }
}

extension ShareInDestination {
    /// The button under the card.
    var title: String {
        switch self {
        case .moments: "Moment"
        case .pulse: "Pulse"
        case .messages: "Message"
        case .mail: "Mail"
        case .plans: "Plan"
        }
    }

    var spoken: String {
        switch self {
        case .moments: "Post as a Moment"
        case .pulse: "Post to Pulse"
        case .messages: "Send in a message"
        case .mail: "Send as a card in Mail"
        case .plans: "Share with a plan"
        }
    }
}

/// How the shared thing will look in one place, drawn small: the picture where it goes, grey bars for the rest.
private struct ShareMock: View {
    let destination: ShareInDestination
    let thumbnail: UIImage?

    var body: some View {
        GeometryReader { box in
            let size = box.size
            switch destination {
            case .moments:
                // Full screen, a time bar and the author across the top.
                ZStack(alignment: .top) {
                    picture(size.width, size.height)
                    VStack(alignment: .leading, spacing: 5) {
                        Capsule().fill(.white.opacity(0.85)).frame(height: 2)
                        HStack(spacing: 4) {
                            Circle().fill(.white.opacity(0.85)).frame(width: 9, height: 9)
                            Capsule().fill(.white.opacity(0.85)).frame(width: size.width * 0.3, height: 3)
                        }
                    }
                    .padding(6)
                }
            case .pulse:
                // A post: who, the picture, a line of words.
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 4) {
                        Circle().fill(ShareColor.ghost).frame(width: 10, height: 10)
                        bar(size.width * 0.35)
                    }
                    .padding(6)
                    picture(size.width, size.height * 0.56)
                    VStack(alignment: .leading, spacing: 4) {
                        bar(size.width * 0.7)
                        bar(size.width * 0.45)
                    }
                    .padding(6)
                    Spacer(minLength: 0)
                }
                .background(ShareColor.paper)
            case .messages:
                // A chat: bubbles on both sides, the picture as the last one sent.
                VStack(spacing: 5) {
                    Rectangle().fill(ShareColor.ghost.opacity(0.6)).frame(height: size.height * 0.12)
                    bubble(size.width * 0.4, leading: true)
                    bubble(size.width * 0.5, leading: false)
                    bubble(size.width * 0.55, leading: true)
                    HStack {
                        Spacer(minLength: 0)
                        picture(size.width * 0.55, size.width * 0.42)
                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                    }
                    .padding(.horizontal, 6)
                    Spacer(minLength: 0)
                }
                .background(ShareColor.paper)
            case .mail:
                // A card: the picture on it, a stamp in the corner, the note's lines below.
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Spacer(minLength: 0)
                        RoundedRectangle(cornerRadius: 2).stroke(ShareColor.fill, lineWidth: 1).frame(width: 11, height: 13)
                    }
                    picture(size.width - 14, size.height * 0.45)
                        .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                    bar(size.width * 0.6)
                    bar(size.width * 0.5)
                    bar(size.width * 0.3)
                    Spacer(minLength: 0)
                }
                .padding(7)
                .background(ShareColor.paper)
            case .plans:
                // A plan: its day and name on top, the picture in the plan's chat.
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 5) {
                        RoundedRectangle(cornerRadius: 3).fill(ShareColor.fill.opacity(0.85)).frame(width: 14, height: 15)
                        VStack(alignment: .leading, spacing: 3) {
                            bar(size.width * 0.45)
                            bar(size.width * 0.3)
                        }
                    }
                    Rectangle().fill(ShareColor.line).frame(height: 0.5)
                    bubble(size.width * 0.45, leading: true, inset: 0)
                    HStack {
                        Spacer(minLength: 0)
                        picture(size.width * 0.6, size.width * 0.46)
                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                    }
                    Spacer(minLength: 0)
                }
                .padding(7)
                .background(ShareColor.paper)
            }
        }
    }

    /// The shared picture filling `width` by `height` and cut to it, or a grey block for a link or words.
    private func picture(_ width: CGFloat, _ height: CGFloat) -> some View {
        ShareColor.ghost
            .frame(width: width, height: height)
            .overlay {
                if let thumbnail { Image(uiImage: thumbnail).resizable().scaledToFill() }
            }
            .clipped()
    }

    private func bar(_ width: CGFloat) -> some View {
        Capsule().fill(ShareColor.ghost).frame(width: width, height: 4)
    }

    private func bubble(_ width: CGFloat, leading: Bool, inset: CGFloat = 6) -> some View {
        HStack {
            if !leading { Spacer(minLength: 0) }
            Capsule().fill(ShareColor.ghost).frame(width: width, height: 9)
            if leading { Spacer(minLength: 0) }
        }
        .padding(.horizontal, inset)
    }
}
