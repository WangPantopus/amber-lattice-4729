//
//  ReinventedMagazine.swift
//  Pantopus
//
//  A circle's weekly magazine (CONTRACT 8d): its week, laid out by the server on read from what its people posted
//  that this reader may see (nothing stored). Opening it marks it read for this reader. A tap opens the Moment or the
//  post as the reader may open it; up to eight weeks back. Words as the web's magazine.
//

import Observation
import SwiftUI

struct ReinventedMagazineItemDTO: Decodable, Hashable, Identifiable {
    let type: String
    let itemId: String
    let author: MomentAuthorDTO?
    let at: String
    let caption: String?
    let thumbURL: URL?
    let ended: Bool

    var id: String {
        "\(type):\(itemId)"
    }

    private enum CodingKeys: String, CodingKey {
        case type, author, at, caption, ended
        case itemId = "id"
        case thumbURL = "thumb_url"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = try c.decodeIfPresent(String.self, forKey: .type) ?? "post"
        itemId = try c.decode(String.self, forKey: .itemId)
        author = try? c.decodeIfPresent(MomentAuthorDTO.self, forKey: .author)
        at = (try? c.decodeIfPresent(String.self, forKey: .at)) ?? ""
        caption = try? c.decodeIfPresent(String.self, forKey: .caption)
        thumbURL = (try? c.decodeIfPresent(String.self, forKey: .thumbURL)).flatMap(URL.init(string:))
        ended = (try? c.decodeIfPresent(Bool.self, forKey: .ended)) ?? false
    }
}

struct ReinventedMagazineDTO: Decodable {
    struct Week: Decodable {
        let from: String
        let to: String
    }

    struct Page: Decodable {
        let layout: String
        let items: [ReinventedMagazineItemDTO]
    }

    struct Person: Decodable {
        let person: MomentAuthorDTO?
        let count: Int
    }

    struct CircleName: Decodable {
        let id: String
        let name: String
    }

    let circle: CircleName
    let week: Week
    let pages: [Page]
    let people: [Person]
    let empty: Bool
}

@Observable
@MainActor
final class ReinventedMagazineModel {
    enum Load: Equatable {
        case loading, loaded, failed
    }

    let circleId: String
    private(set) var load = Load.loading
    private(set) var magazine: ReinventedMagazineDTO?
    /// The older weeks asked for, newest last; empty is the newest finished week.
    private(set) var weeks: [String] = []

    init(circleId: String) {
        self.circleId = circleId
    }

    func read() async {
        await read(orKeep: nil)
    }

    /// `kept`: the weeks as they were before a step to another week. That week couldn't be read: they are put back at
    /// once, so the buttons go on counting from the week still held (left stepped, the next tap asked for the same
    /// week a second time, and the way back then read it again).
    private func read(orKeep kept: [String]?) async {
        load = .loading
        do {
            magazine = try await MomentsAPI.send(ReinventedCirclesEndpoints.magazine(circleId, week: weeks.last))
            load = .loaded
        } catch {
            if let kept { weeks = kept }
            load = .failed
            await PulseReinventedFlags.shared.recheck()
        }
        // Opening it marks it read: the circle's "new" goes.
        await ReinventedCirclesModel.shared.read()
    }

    func earlier() async {
        // One week at a time (I-M6): a second tap while a week was being read went back from the same week again, and
        // the two reads could arrive in either order.
        guard load != .loading else { return }
        guard let from = magazine?.week.from, weeks.count < 8, let before = Self.dayBefore(from) else { return }
        let shown = weeks
        weeks.append(before)
        await read(orKeep: shown)
    }

    func later() async {
        guard load != .loading, !weeks.isEmpty else { return }
        let shown = weeks
        weeks.removeLast()
        await read(orKeep: shown)
    }

    private static let dayFormat: DateFormatter = {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = .current
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()

    static func dayBefore(_ day: String) -> String? {
        guard let date = dayFormat.date(from: day),
              let before = Calendar(identifier: .gregorian).date(byAdding: .day, value: -1, to: date) else { return nil }
        return dayFormat.string(from: before)
    }

    /// "November 22".
    static func words(_ day: String) -> String {
        guard let date = dayFormat.date(from: day) else { return day }
        return date.formatted(.dateTime.month(.wide).day())
    }
}

struct ReinventedMagazineView: View {
    @State private var model: ReinventedMagazineModel
    let onOpen: (String) -> Void
    /// The pages' own width, read only where a big screen is possible.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(circleId: String, onOpen: @escaping (String) -> Void) {
        _model = State(initialValue: ReinventedMagazineModel(circleId: circleId))
        self.onOpen = onOpen
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                switch model.load {
                case .loading: ReinventedCircleNote("Laying out the week…")
                case .failed:
                    ReinventedCircleNote("This magazine couldn't load.")
                    Button("Try again") { Task { await model.read() } }
                        .pulseFont(15, weight: .semibold)
                case .loaded: if let magazine = model.magazine { pages(magazine) }
                }
            }
            .frame(minWidth: 0, maxWidth: WideLayout.isBigScreen ? .infinity : nil, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if WideLayout.mayBeBigScreen { width = $0 } }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .navigationTitle(model.magazine?.circle.name ?? "Magazine")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { weekButtons }
        .task { await model.read() }
        .accessibilityIdentifier("reinventedMagazine")
    }

    @ToolbarContentBuilder
    private var weekButtons: some ToolbarContent {
        ToolbarItemGroup(placement: .bottomBar) {
            if model.magazine != nil, model.weeks.count < 8 {
                Button("An earlier week") { Task { await model.earlier() } }
                    .accessibilityIdentifier("reinventedMagazine.earlier")
            }
            Spacer()
            if !model.weeks.isEmpty {
                Button("A later week") { Task { await model.later() } }
                    .accessibilityIdentifier("reinventedMagazine.later")
            }
        }
    }

    @ViewBuilder
    private func pages(_ magazine: ReinventedMagazineDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(magazine.circle.name)
                .pulseFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.primaryTint)
                .textCase(.uppercase)
            Text("\(ReinventedMagazineModel.words(magazine.week.from)) to \(ReinventedMagazineModel.words(magazine.week.to))")
                .pulseFont(26, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if !magazine.people.isEmpty { people(magazine.people) }
        }
        if magazine.empty || magazine.pages.isEmpty {
            ReinventedCircleNote("Nothing from this circle that week.")
        } else {
            ForEach(Array(magazine.pages.enumerated()), id: \.offset) { _, page in
                self.page(page)
            }
        }
    }

    private func people(_ people: [ReinventedMagazineDTO.Person]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s3) {
                ForEach(Array(people.enumerated()), id: \.offset) { _, entry in
                    if let person = entry.person {
                        HStack(spacing: 6) {
                            MomentAvatar(author: person, size: 22)
                            Text("\(person.name) · \(entry.count)")
                                .pulseFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                }
            }
        }
        .padding(.top, Spacing.s1)
    }

    /// The pages are as wide as two phone-wide columns (a page sheet on an iPad): a spread, with taller pictures.
    private var isSpread: Bool {
        WideLayout.splits(width: width + 2 * Spacing.s4, dynamicTypeSize: dynamicTypeSize)
    }

    /// cover: one big item; one: full width; two: side by side; grid: two by two, or all in a row across a spread.
    @ViewBuilder
    private func page(_ page: ReinventedMagazineDTO.Page) -> some View {
        switch page.layout {
        case "two", "grid":
            let across = isSpread ? min(max(page.items.count, 2), 4) : 2
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Spacing.s3), count: across), spacing: Spacing.s3) {
                ForEach(page.items) { item in tile(item, height: across == 2 && isSpread ? 260 : 170) }
            }
        default:
            ForEach(page.items) { item in tile(item, height: height(page.layout == "cover")) }
        }
    }

    private func height(_ cover: Bool) -> CGFloat {
        if isSpread { return cover ? 420 : 300 }
        return cover ? 320 : 220
    }

    private func tile(_ item: ReinventedMagazineItemDTO, height: CGFloat) -> some View {
        Button { onOpen(item.type == "moment" ? "/moments/\(item.itemId)" : "/posts/\(item.itemId)") } label: {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                picture(item)
                    // On a big screen a landscape photo is cut to its place too, instead of widening it. Phones as before.
                    .frame(minWidth: WideLayout.isBigScreen ? 0 : nil, maxWidth: .infinity)
                    .frame(height: height)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
                HStack(alignment: .top, spacing: Spacing.s2) {
                    if let author = item.author { MomentAvatar(author: author, size: 24) }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.author?.name ?? "")
                            .pulseFont(13.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        if let caption = item.caption, item.thumbURL != nil {
                            Text(caption)
                                .pulseFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(2)
                        }
                        if item.ended {
                            Text("Kept after it faded")
                                .pulseFont(12.5)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("reinventedMagazine.item")
    }

    @ViewBuilder
    private func picture(_ item: ReinventedMagazineItemDTO) -> some View {
        if let url = item.thumbURL {
            CachedAsyncImage(url: url, keepsOnDisk: false, maxPixelSize: 720) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Theme.Color.appSurfaceSunken
            }
        } else {
            Text(item.caption ?? "…")
                .pulseFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(Theme.Color.appSurfaceRaised)
        }
    }
}
