//
//  ProfileWhoSeesWhat.swift
//  Pantopus
//
//  "Who sees what" (board 15, CONTRACT P5.1), opened from Share your profile: how far each part of the page
//  travels, closest on the left. A part goes to connections, to signed-in people at a distance from your home and
//  closer (nearby, town, city, region, country, world), or to anyone with the link. The server works out every
//  distance from verified homes and never sends one; this screen only picks settings, each from the part's own
//  `choices` (the city's stop at World). Then "See your profile as" opens Preview as at a distance.
//

import SwiftUI

/// The stops of a track, their words, and what each reaches.
enum ProfileReach {
    /// Closest first, as the server's `choices` come.
    static let order = ["connections", "nearby", "town", "city", "region", "country", "world", "anyone"]

    /// A part's stored setting as a stop on the track: `members` is the older word for `world`.
    static func stop(_ setting: String?) -> String {
        guard let setting, !setting.isEmpty else { return "world" }
        return setting == "members" ? "world" : setting
    }

    /// The stops a part may take: the server's `choices`, in the track's order.
    static func choices(_ part: ProfileShareDTO.Part?) -> [String] {
        let list = part?.choices ?? order
        return order.filter { list.contains($0) }
    }

    static func word(_ stop: String) -> String {
        switch stop {
        case "connections": "Connections"
        case "nearby": "Nearby"
        case "town": "Town"
        case "city": "City"
        case "region": "Region"
        case "country": "Country"
        case "world", "members": "World"
        case "anyone": "Anyone with the link"
        default: stop.capitalized
        }
    }

    /// The legend's short word (the link's stop has no room for more).
    static func legendWord(_ stop: String) -> String {
        stop == "anyone" ? "Link" : word(stop)
    }

    /// What a stop reaches, in the web's words, for VoiceOver.
    static func detail(_ stop: String) -> String {
        switch stop {
        case "connections": "Your connections and the people you live with"
        case "nearby": "People signed in within a mile of your home, and closer"
        case "town": "People signed in within 5 miles, and closer"
        case "city": "People signed in within 25 miles, and closer"
        case "region": "People signed in within 150 miles, and closer"
        case "country": "People signed in in your country, and closer"
        case "anyone": "Anyone with your link, signed in or not"
        default: "Everyone signed in to Pantopus"
        }
    }

    /// The share sheet's line under a part kept closer than the link: "People signed in, town and closer".
    static func keptDetail(_ stop: String) -> String {
        stop == "connections" ? "Connections only" : "People signed in, \(word(stop).lowercased()) and closer"
    }

    /// A row's name with its stop beside it; at the accessibility text sizes the stop goes under the name, so a word
    /// like "Connections" never breaks in two.
    static func header(_ typeSize: DynamicTypeSize) -> AnyLayout {
        typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s3))
    }

    /// A note, then the web's "Change it" link (the view's OpenURLAction opens Edit profile: "Who sees your city").
    static func withChangeLink(_ note: String) -> AttributedString {
        var link = AttributedString("Change it")
        link.link = URL(string: "pantopus-who-sees-what:change-city")
        link.inlinePresentationIntent = .stronglyEmphasized
        return AttributedString(note + " ") + link
    }
}

/// Who sees what (board 15), pushed inside Share your profile. A pick shows at once and saves a moment later.
struct ProfileWhoSeesWhat: View {
    let model: ProfileShareModel
    /// "See your profile as": the share sheet closes and Preview as opens at that distance (or as a connection).
    let onPreviewAs: ((ProfileAudience) -> Void)?
    /// The city note's "Change it": where this app keeps "Who sees your city" (Edit profile).
    var onChangeCity: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var typeSize
    private var header: AnyLayout {
        ProfileReach.header(typeSize)
    }

    /// The parts in the share sheet's order and words.
    private static let rows: [(key: String, title: String)] = [
        ("says", "Says"), ("prompts", "Get to know"), ("shelf", "Shelf"), ("city", "City"), ("work", "Work"),
        ("known_for", "Known for"), ("reviews", "Reviews"), ("record_work", "Record: work and learning"),
        ("record_home", "Record: home"), ("record_others", "Record: with others"), ("met", "Met in person"),
        ("doors", "Doors")
    ]

    /// Parts that always have a track, empty or not: the ones a person fills in themself.
    private static let alwaysShown: Set = ["says", "prompts", "shelf", "city", "doors"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("Choose how far each part travels")
                        .scaledFont(22, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text("Each part of your profile shows out to the distance you pick, and to everyone closer than that.")
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let share = model.share {
                    legend
                    // A save the server refused, in its own words (the web's line above the tracks).
                    if let error = model.reachError {
                        Text(error)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    tracks(share)
                    if let onPreviewAs { seeAs(onPreviewAs) }
                }
                Text(Self.addressNote)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(Spacing.s3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .padding(Spacing.s4)
            .readableWidth()
            .frame(maxWidth: .infinity)
        }
        .background(Theme.Color.appBg)
        .navigationTitle("Who sees what")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("profileWhoSeesWhat")
    }

    private static let addressNote =
        "Your address is never part of your profile, at any distance. Your city shows only to people who are signed in."

    // MARK: - Legend

    /// Every stop's word over a row of dots, alternately above and below so they never run together. Like the web's,
    /// it is hidden from VoiceOver (each stop says its own words), and its words keep the web's one small size at every
    /// text size so eight still fit across a phone.
    private var legend: some View {
        // The tracks' own padding, so the legend's dots sit over theirs.
        ProfileBlockCard(padded: false) {
            VStack(spacing: Spacing.s2) {
                legendGraphic
                    .dynamicTypeSize(...DynamicTypeSize.large)
                    .accessibilityHidden(true)
                Text("Closest on the left, farthest on the right")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s4)
        }
    }

    private var legendGraphic: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(Array(ProfileReach.order.enumerated()), id: \.element) { index, stop in
                let last = index == ProfileReach.order.count - 1
                let alignment: Alignment = index == 0 ? .leading : last ? .trailing : .center
                VStack(spacing: Spacing.s1) {
                    label(stop, shown: index.isMultiple(of: 2), alignment: alignment)
                    Circle()
                        .strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1.5)
                        .background(Circle().fill(Theme.Color.appSurface))
                        .frame(width: 12, height: 12)
                    label(stop, shown: !index.isMultiple(of: 2), alignment: alignment)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    /// One legend word; the row it isn't on keeps its height so the dots stay in a line.
    private func label(_ stop: String, shown: Bool, alignment: Alignment) -> some View {
        Text(ProfileReach.legendWord(stop))
            .scaledFont(11, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .lineLimit(1)
            .fixedSize()
            .frame(width: 1, alignment: alignment == .leading ? .leading : alignment == .trailing ? .trailing : .center)
            .frame(maxWidth: .infinity, alignment: alignment)
            .opacity(shown ? 1 : 0)
    }

    // MARK: - Tracks

    private func tracks(_ share: ProfileShareDTO) -> some View {
        let parts = Dictionary(share.parts.map { ($0.key, $0) }) { first, _ in first }
        let rows = Self.rows.filter { row in
            guard let part = parts[row.key] else { return false }
            return part.hasContent || Self.alwaysShown.contains(row.key)
        }
        return ProfileBlockCard(padded: false) {
            ForEach(Array(rows.enumerated()), id: \.element.key) { index, row in
                if index > 0 { ProfileRowDivider(inset: 0) }
                ProfileReachTrack(
                    title: row.title,
                    stop: ProfileReach.stop(model.setting(row.key)),
                    choices: ProfileReach.choices(parts[row.key]),
                    note: row.key == "city" ? cityNote(share) : nil,
                    onChangeNote: onChangeCity
                ) { stop in
                    model.setReach(row.key, to: stop)
                }
                .accessibilityIdentifier("profileWhoSeesWhat_\(row.key)")
            }
            ProfileRowDivider(inset: 0)
            header {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Phone and email")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Never on a link. Connections only.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text("Connections")
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 14)
            .accessibilityElement(children: .combine)
        }
    }

    /// "Who sees your city" wins over the City track (the web's words; "Change it" follows them).
    private func cityNote(_ share: ProfileShareDTO) -> String? {
        switch share.cityLimit {
        case "connections": "Your privacy settings keep your city to connections, whatever you pick here."
        case "none": "Your privacy settings keep your city to you, whatever you pick here."
        default: nil
        }
    }

    // MARK: - See your profile as

    /// Board 15's three: someone far away, someone nearby, a connection.
    private static let seeAsAudiences: [ProfileAudience] = [.world, .nearby, .connections]

    private func seeAs(_ open: @escaping (ProfileAudience) -> Void) -> some View {
        ProfileBlockCard(padded: false) {
            ProfileBlockTitle(title: "See your profile as")
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 14)
                .padding(.bottom, 2)
            ForEach(Array(Self.seeAsAudiences.enumerated()), id: \.element) { index, audience in
                if index > 0 { ProfileRowDivider(inset: 0) }
                ProfileTileRow(
                    title: audience == .connections ? "A connection" : audience.title,
                    detail: audience == .connections ? "Connections" : ProfileReach.word(audience.rawValue)
                ) { open(audience) }
                    .accessibilityIdentifier("profileWhoSeesWhatSeeAs_\(audience.rawValue)")
            }
        }
    }
}

/// One part's track (board 15): the stops it may take, closest on the left; the stops at or inside its setting are
/// filled. A tap picks a stop. Like the web's radio group, VoiceOver reads each stop as a button ("Town: People signed
/// in within 5 miles, and closer"), the picked one selected.
struct ProfileReachTrack: View {
    let title: String
    let stop: String
    let choices: [String]
    let note: String?
    var onChangeNote: (() -> Void)?
    let onPick: (String) -> Void

    @ScaledMetric(relativeTo: .body) private var dot: CGFloat = 14
    @Environment(\.dynamicTypeSize) private var typeSize
    private var header: AnyLayout {
        ProfileReach.header(typeSize)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(ProfileReach.word(stop))
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                    .fixedSize(horizontal: false, vertical: true)
            }
            track
                .accessibilityElement(children: .contain)
                .accessibilityLabel(title)
            if let note {
                noteText(note)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .tint(Theme.Color.primaryInk)
                    .fixedSize(horizontal: false, vertical: true)
                    .environment(\.openURL, OpenURLAction { _ in
                        onChangeNote?()
                        return .handled
                    })
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
    }

    /// The note, then the web's "Change it" as a link in the same sentence when there is somewhere to change it.
    private func noteText(_ note: String) -> Text {
        onChangeNote == nil ? Text(note) : Text(ProfileReach.withChangeLink(note))
    }

    private var filledTo: Int {
        ProfileReach.order.firstIndex(of: stop) ?? ProfileReach.order.count - 2
    }

    private var track: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(Array(ProfileReach.order.enumerated()), id: \.element) { index, each in
                Group {
                    if choices.contains(each) {
                        Button { if each != stop { onPick(each) } } label: { mark(index: index, picked: each == stop) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("\(ProfileReach.word(each)): \(ProfileReach.detail(each))")
                            .accessibilityAddTraits(each == stop ? .isSelected : [])
                    } else {
                        Color.clear
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        // The line through the filled stops, from the first dot's centre to the picked one's.
        .background {
            GeometryReader { geo in
                let cell = geo.size.width / CGFloat(ProfileReach.order.count)
                Rectangle()
                    .fill(Theme.Color.appText)
                    .frame(width: cell * CGFloat(filledTo), height: 2)
                    .offset(x: cell / 2, y: geo.size.height / 2 - 1)
            }
        }
    }

    private func mark(index: Int, picked: Bool) -> some View {
        let filled = index <= filledTo
        // Grows a little with the text, never so far that eight stops run together on a phone.
        let size = min(dot, 20)
        return ZStack {
            Circle()
                .fill(filled ? Theme.Color.appText : Theme.Color.appSurface)
                .overlay {
                    if !filled { Circle().strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1.5) }
                }
                .frame(width: size, height: size)
            if picked {
                Circle()
                    .strokeBorder(Theme.Color.primarySolid, lineWidth: 2)
                    .frame(width: size + 8, height: size + 8)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// One part's row in Share your profile (board 21). On is anyone with the link; off goes back to where the part was.
/// With distances (P5.1) a part kept closer says how far it goes ("People signed in, town and closer"), and one that
/// can't reach the link (the city) shows its stop instead of a switch, which opens Who sees what.
struct ProfileSharePartRow: View {
    let model: ProfileShareModel
    let share: ProfileShareDTO
    let key: String
    let title: String
    let detail: String?
    /// The held city's "Change it" (the web's link to "Who sees your city").
    var onChangeCity: (() -> Void)?
    let onChooseReach: () -> Void

    var body: some View {
        let part = share.parts.first { $0.key == key }
        // The city never goes wider than "Who sees your city" in Settings.
        let lockedCity = key == "city" && share.cityLimit != "anyone"
        let stop = ProfileReach.stop(model.setting(key))
        let linkable = part?.choices == nil || ProfileReach.choices(part).contains("anyone")
        let shownDetail = model.isOn(key) || lockedCity || part?.choices == nil || stop == "world"
            ? detail
            : ProfileReach.keptDetail(stop)
        if lockedCity {
            HStack(spacing: Spacing.s3) { // As on the web: the sentence and "Change it", the switch off.
                words(shownDetail, changeLink: onChangeCity != nil)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Toggle(title, isOn: .constant(false))
                    .labelsHidden()
                    .disabled(true)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier("profileSharePart_\(key)")
        } else if linkable {
            Toggle(isOn: Binding(
                get: { model.isOn(key) },
                set: { on in Task { await model.set(key, on: on) } }
            )) {
                words(shownDetail)
            }
            .tint(Theme.Color.primarySolid)
            .disabled(model.saving.contains(key) || model.saving.contains("reach"))
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier("profileSharePart_\(key)")
        } else {
            Button(action: onChooseReach) {
                HStack(spacing: Spacing.s3) {
                    words(shownDetail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(ProfileReach.word(stop))
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .multilineTextAlignment(.trailing)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(title): \(ProfileReach.word(stop)). Choose how far it travels")
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("profileSharePart_\(key)")
        }
    }

    private func words(_ detail: String?, changeLink: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let detail {
                Text(changeLink ? ProfileReach.withChangeLink(detail) : AttributedString(detail))
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .tint(Theme.Color.primaryInk)
                    .fixedSize(horizontal: false, vertical: true)
                    .environment(\.openURL, OpenURLAction { _ in
                        onChangeCity?()
                        return .handled
                    })
            }
        }
    }
}

/// "Who sees what" in Share your profile (board 15): while the server sends each part's `choices` (this app names
/// `distances`).
struct ProfileShareWhoSeesWhatRow: View {
    let onOpen: () -> Void

    var body: some View {
        ProfileBlockCard(padded: false) {
            ProfileTileRow(
                title: "Who sees what",
                detail: "Choose how far each part travels, from your connections to anyone with the link.",
                action: onOpen
            )
        }
        .accessibilityIdentifier("profileShareWhoSeesWhat")
    }
}
