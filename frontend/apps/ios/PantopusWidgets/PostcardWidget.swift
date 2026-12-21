//
//  PostcardWidget.swift
//  PantopusWidgets
//
//  "Pulse, reinvented" phase 3 (PHASE-3 piece 9; board B11; CONTRACT 8j): the newest postcard in the Mail tab on the
//  home screen: a morning postcard from someone close, or a Moment mailed to the person ("A postcard from Dana"), with
//  its picture. It draws what the app last read from the Mail tab (`MomentPostcardWidget.swift` writes it into the app
//  group); it fetches nothing itself. **It is in the widget gallery only while the app last saw `pulse_reinvented` on
//  for the signed-in person** (the app clears the flag and the snapshot when the switch goes off), the way "Tasks near
//  me" hides with no families when its switch is off. A tap opens the letter.
//

import SwiftUI
import UIKit
import WidgetKit

/// What the app wrote (`PostcardWidgetSnapshot` in the app; the same keys, read here).
struct PostcardWidgetEntryData: Decodable {
    let mailId: String
    let from: String
    let deliveredAt: Date
    let hasPicture: Bool
    /// The app's own lock is on: only "A postcard is waiting".
    let locked: Bool?
}

enum PostcardWidgetStorage {
    static let kind = "PantopusPostcard"
    static let appGroupId = "group.app.pantopus.ios"
    static let snapshotKey = "pantopus.widget.postcard.v1"
    static let onKey = "pantopus.widget.postcard.on"
    static let pictureName = "postcard-widget.jpg"

    static var defaults: UserDefaults? {
        UserDefaults(suiteName: appGroupId)
    }

    /// The app last saw the switch on for the signed-in person.
    static var isOn: Bool {
        defaults?.bool(forKey: onKey) ?? false
    }

    static func load() -> PostcardWidgetEntryData? {
        guard isOn, let data = defaults?.data(forKey: snapshotKey) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(PostcardWidgetEntryData.self, from: data)
    }

    static func picture() -> UIImage? {
        guard let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) else { return nil }
        return UIImage(contentsOfFile: folder.appendingPathComponent(pictureName).path)
    }
}

struct PostcardWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: PostcardWidgetStorage.kind, provider: PostcardProvider()) { entry in
            PostcardWidgetView(entry: entry)
        }
        .configurationDisplayName("Postcards")
        .description("The newest postcard from the people closest to you, from your Mail.")
        .supportedFamilies(PostcardWidgetStorage.isOn ? [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge] : [])
        .contentMarginsDisabled()
    }
}

struct PostcardEntry: TimelineEntry {
    let date: Date
    let postcard: PostcardWidgetEntryData?
    let picture: UIImage?
    /// False once the app saw the switch off: a widget placed before shows only "Open Pantopus".
    let isOn: Bool
}

struct PostcardProvider: TimelineProvider {
    func placeholder(in _: Context) -> PostcardEntry {
        PostcardEntry(date: Date(), postcard: nil, picture: nil, isOn: true)
    }

    func getSnapshot(in _: Context, completion: @escaping (PostcardEntry) -> Void) {
        completion(Self.entry())
    }

    /// The app reloads this widget whenever it reads a newer postcard (or the switch goes off). Until then the same
    /// postcard is drawn again at the next two midnights: its day ("Today, 7:00 AM", then "Yesterday", then the date)
    /// is worked out when an entry is drawn, and one entry said "Today" for as long as no newer postcard came.
    func getTimeline(in _: Context, completion: @escaping (Timeline<PostcardEntry>) -> Void) {
        let first = Self.entry()
        let calendar = Calendar.autoupdatingCurrent
        let midnights = (1...2).compactMap { calendar.date(byAdding: .day, value: $0, to: calendar.startOfDay(for: first.date)) }
        let later = midnights.map { PostcardEntry(date: $0, postcard: first.postcard, picture: first.picture, isOn: first.isOn) }
        completion(Timeline(entries: [first] + later, policy: .never))
    }

    private static func entry() -> PostcardEntry {
        let postcard = PostcardWidgetStorage.load()
        let picture = postcard?.hasPicture == true && postcard?.locked != true ? PostcardWidgetStorage.picture() : nil
        return PostcardEntry(date: Date(), postcard: postcard, picture: picture, isOn: PostcardWidgetStorage.isOn)
    }
}

struct PostcardWidgetView: View {
    let entry: PostcardEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        content
            .widgetURL(URL(string: entry.isOn ? entry.postcard
                    .map { "pantopus://mailbox/\($0.mailId)" } ?? "pantopus://mailbox" : "pantopus://"))
            .containerBackground(for: .widget) { background }
    }

    @ViewBuilder private var background: some View {
        if let picture = entry.picture {
            Image(uiImage: picture).resizable().scaledToFill().privacySensitive()
        } else {
            LinearGradient(
                colors: [Color(red: 0.93, green: 0.89, blue: 0.82), Color(red: 0.86, green: 0.80, blue: 0.70)],
                startPoint: .top,
                endPoint: .bottom
            )
        }
    }

    /// The large and extra-large sizes (iPad, the open iPhone Duo): the same postcard, its picture filling the room,
    /// the words in a larger hand.
    private var big: Bool {
        family == .systemLarge || family == .systemExtraLarge
    }

    @ViewBuilder private var content: some View {
        if !entry.isOn {
            Text("Open Pantopus")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Color(red: 0.25, green: 0.2, blue: 0.15))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let postcard = entry.postcard, postcard.locked == true {
            Text("A postcard is waiting")
                .font(.system(size: big ? 20 : 14, weight: .bold))
                .foregroundStyle(Color(red: 0.25, green: 0.2, blue: 0.15))
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                .padding(12)
        } else if let postcard = entry.postcard {
            VStack(alignment: .leading, spacing: big ? 4 : 2) {
                Spacer(minLength: 0)
                if big {
                    Text("From your Mail")
                        .font(.system(size: 12, weight: .semibold))
                        .textCase(.uppercase)
                        .opacity(0.85)
                }
                Text("A postcard from \(postcard.from)")
                    .font(.system(size: big ? 22 : family == .systemSmall ? 13 : 15, weight: .bold))
                    .lineLimit(2)
                    .privacySensitive()
                Text(Self.when(postcard.deliveredAt, on: entry.date))
                    .font(.system(size: big ? 14 : 11.5, weight: .semibold))
                    .opacity(0.9)
            }
            .foregroundStyle(entry.picture == nil ? Color(red: 0.25, green: 0.2, blue: 0.15) : .white)
            .shadow(color: entry.picture == nil ? .clear : .black.opacity(0.6), radius: 3, y: 1)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            .padding(big ? 20 : 12)
            .background(alignment: .bottom) {
                if entry.picture != nil {
                    LinearGradient(colors: [.clear, .black.opacity(0.55)], startPoint: .top, endPoint: .bottom)
                        .frame(height: big ? 150 : 70)
                }
            }
        } else if big {
            // No postcard yet, in the big sizes: the same words centered in a larger hand, so the card doesn't read as
            // a scrap of text in one corner of a half-screen tile.
            VStack(spacing: 8) {
                Image(systemName: "envelope.open")
                    .font(.system(size: 34, weight: .regular))
                    .opacity(0.7)
                    .padding(.bottom, 4)
                Text("Postcards")
                    .font(.system(size: 22, weight: .bold))
                Text("Postcards from the people closest to you show here.")
                    .font(.system(size: 15))
                    .multilineTextAlignment(.center)
                    .opacity(0.85)
                    .frame(maxWidth: 320)
            }
            .foregroundStyle(Color(red: 0.25, green: 0.2, blue: 0.15))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(24)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text("Postcards")
                    .font(.system(size: 15, weight: .bold))
                Text("Postcards from the people closest to you show here.")
                    .font(.system(size: 12))
                    .opacity(0.85)
            }
            .foregroundStyle(Color(red: 0.25, green: 0.2, blue: 0.15))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(12)
        }
    }

    /// "Today, 7:00 AM", "Yesterday", or "Nov 26", as of the day the entry is for (`day`): the system may draw an
    /// entry before its time comes.
    private static func when(_ date: Date, on day: Date) -> String {
        let calendar = Calendar.autoupdatingCurrent
        if calendar.isDate(date, inSameDayAs: day) { return "Today, \(date.formatted(date: .omitted, time: .shortened))" }
        if let before = calendar.date(byAdding: .day, value: -1, to: day), calendar.isDate(date, inSameDayAs: before) {
            return "Yesterday"
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}
