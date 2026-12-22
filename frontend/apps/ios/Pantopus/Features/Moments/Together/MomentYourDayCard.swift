//
//  MomentYourDayCard.swift
//  Pantopus
//
//  "Your day"'s card at the top of Around me in the evening (`MomentYourDay.swift` holds its model): an invitation to
//  pick today's photos with Apple's own picker, then the picked photos along their path, each tapped to leave it out,
//  who sees them, and one button that says what it shares ("Share 3 photos with Friends"). A picked photo that can't go
//  on the path (another day's, or no location in its file) is shown apart in a notice with the reason, never as an
//  error, and a tap on it opens the Studio to post it as an ordinary Moment (founder, 2026-11-30).
//

import MapKit
import PhotosUI
import SwiftUI

// MARK: - The card

/// At the top of Around me in the evening: the photos the person picked from their day, along their path, private to
/// them until they share.
struct YourDayCard: View {
    private let model = YourDayModel.shared
    @State private var picking = false
    @State private var picked: [PhotosPickerItem] = []
    /// "Not now" on the 18+ sheet, until that sheet has gone.
    @State private var declinedAdult = false
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        // Read here, so the card is drawn again when the question is asked and when it is answered.
        let asksAdult = model.adult?.asksAdult == true
        content
            // The 18+ question, when "Your day" would be the account's first Moment (`YourDayModel.adult`): today's
            // sheet, as the composer shows it. On its own view: two sheets on one view let only one of them present.
            .background {
                Color.clear.sheet(
                    isPresented: AppScenes.shared.oneWindow(.constant(asksAdult), "moments.yourDay.adult", in: sceneID),
                    onDismiss: {
                        let answered = !declinedAdult
                        declinedAdult = false
                        Task { await model.adultSheetClosed(answered: answered) }
                    },
                    content: {
                        if let adult = model.adult {
                            MomentsAdultSheet(model: adult) {
                                declinedAdult = true
                                adult.asksAdult = false
                            }
                            .presentationDetentsFittingContentOnIPad([.height(300)])
                            .interactiveDismissDisabled()
                        }
                    }
                )
            }
            .photosPicker(
                isPresented: $picking,
                selection: $picked,
                maxSelectionCount: max(1, model.room),
                selectionBehavior: .ordered,
                matching: .images,
                preferredItemEncoding: .current
            )
            .onChange(of: picked) { _, items in
                guard !items.isEmpty else { return }
                picked = []
                Task { await model.pick(items) }
            }
            .acceptsDroppedPhotos(limit: max(1, model.room), enabled: takesDrops) { dropped in
                Task { await model.drop(dropped) }
            }
    }

    /// As the card's own picker: before anything is picked, and while there is room for more.
    private var takesDrops: Bool {
        model.phase == .invites || (model.phase == .ready && model.room > 0)
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .hidden:
            EmptyView()
        case .invites:
            card {
                header
                Text("Pick photos you took today, with their location saved, to lay them along your path. Pantopus sees "
                    + "only the ones you pick, and nothing is shared until you say so.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                noteLine
                YourDayAsideBlock()
                HStack(spacing: Spacing.s3) {
                    Button { picking = true } label: { pill("Pick today's photos", strong: true) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("yourDay.pick")
                    Button("Not today") { model.notToday() }
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("yourDay.notToday")
                }
            }
        case .reading where model.photos.isEmpty:
            card {
                header
                reading
            }
        case .ready, .reading, .posting:
            card {
                header
                Text(summary)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                YourDayPathMap(photos: model.photos)
                photosRow
                audiencePicker
                noteLine
                actions
                YourDayAsideBlock()
            }
        case let .posted(count, audience):
            card {
                header
                Text("Shared \(count == 1 ? "1 photo" : "\(count) photos") with \(audience == .connections ? "Friends" : "people nearby"). "
                    + "They stay in your Atlas.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("yourDay.posted")
                YourDayAsideBlock()
            }
        }
    }

    private var summary: String {
        let count = model.photos.count
        return "\(count == 1 ? "1 photo" : "\(count) photos") you picked, along your path. Tap one to leave it out. "
            + "Nothing is shared until you say so."
    }

    private var reading: some View {
        HStack(spacing: Spacing.s2) {
            ProgressView()
            Text("Opening the photos you picked…")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
        }
        .accessibilityIdentifier("yourDay.reading")
    }

    @ViewBuilder private var noteLine: some View {
        if let note = model.note {
            Text(note)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("yourDay.note")
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(model.title)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Text("Only you see this")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
        }
    }

    private var photosRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(Array(model.photos.enumerated()), id: \.element.id) { index, photo in
                    Button { model.toggle(photo) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            ZStack(alignment: .topTrailing) {
                                Group {
                                    if let image = photo.thumbnail {
                                        Image(uiImage: image).resizable().scaledToFill()
                                    } else {
                                        Theme.Color.appSurfaceRaised
                                    }
                                }
                                .frame(width: 104, height: 78)
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                                .opacity(photo.chosen ? 1 : 0.35)
                                Group {
                                    if photo.chosen {
                                        Icon(.check, size: 13, strokeWidth: 3, color: .white)
                                            .frame(width: 22, height: 22)
                                            .background(Circle().fill(Theme.Color.primarySolid))
                                    } else {
                                        Circle().stroke(Color.white, lineWidth: 2).frame(width: 20, height: 20)
                                    }
                                }
                                .padding(4)
                                .accessibilityHidden(true)
                            }
                            Text("\(index + 1) · \(photo.at.formatted(date: .omitted, time: .shortened))")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(photo.chosen ? Theme.Color.appText : Theme.Color.appTextSecondary)
                            if photo.atHome {
                                Text("At home: shown as your area")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .lineLimit(2)
                                    .frame(width: 104, alignment: .leading)
                                    .accessibilityIdentifier("yourDay.photo.atHome")
                            }
                        }
                        .pointerLift(cornerRadius: Radii.lg)
                    }
                    .buttonStyle(.plain)
                    .disabled(model.phase != .ready)
                    .accessibilityLabel(
                        "Photo \(index + 1), \(photo.at.formatted(date: .omitted, time: .shortened))"
                            + (photo.atHome ? ", at home: shown as your area" : "")
                    )
                    .accessibilityValue(photo.chosen ? "Chosen" : "Left out")
                    .accessibilityHint(photo.chosen ? "Leaves it out" : "Puts it back in")
                    .accessibilityIdentifier("yourDay.photo")
                }
            }
        }
    }

    private var audiencePicker: some View {
        Picker("Who sees them", selection: Binding(get: { model.audience }, set: { model.audience = $0 })) {
            Text("Friends").tag(MomentAudience.connections)
            Text("People nearby").tag(MomentAudience.nearby)
        }
        .pickerStyle(.segmented)
        .disabled(model.phase != .ready)
        .accessibilityIdentifier("yourDay.audience")
    }

    /// "Share 3 photos with Friends": the button says what one tap does.
    private var shareWords: String {
        let count = model.chosen.count
        guard count > 0 else { return "Pick a photo to share" }
        let photos = count == 1 ? "1 photo" : "\(count) photos"
        return "Share \(photos) with \(model.audience == .connections ? "Friends" : "people nearby")"
    }

    @ViewBuilder private var actions: some View {
        switch model.phase {
        case let .posting(done, total):
            HStack(spacing: Spacing.s2) {
                ProgressView()
                Text("Sharing \(min(done + 1, total)) of \(total)…")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
        case .reading:
            reading
        default:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                let count = model.chosen.count
                Button { Task { await model.share() } } label: { pill(shareWords, strong: true, wide: true) }
                    .buttonStyle(.plain)
                    .disabled(count == 0)
                    .opacity(count == 0 ? 0.5 : 1)
                    .accessibilityIdentifier("yourDay.share")
                HStack(spacing: Spacing.s3) {
                    if model.room > 0 {
                        Button { picking = true } label: { pill("Add photos", strong: false) }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("yourDay.add")
                    }
                    Spacer(minLength: 0)
                    Button("Not today") { model.notToday() }
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("yourDay.notToday")
                }
            }
        }
    }

    private func pill(_ words: String, strong: Bool, wide: Bool = false) -> some View {
        Text(words)
            .font(.system(size: 14.5, weight: .semibold))
            .foregroundStyle(strong ? Color.white : Theme.Color.appText)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, 16)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 42)
            .background(Capsule().fill(strong ? Theme.Color.primarySolid : Theme.Color.appSurface))
            .overlay(Capsule().stroke(strong ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: Radii.pill)
            .contentShape(Capsule())
    }

    private func card(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) { content() }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("yourDay")
    }
}

// MARK: - The photos that can't go on the path

/// "1 photo isn't on your path": a notice in the card's own colours, with why, the photos themselves and what a tap on
/// one does. Never the error's red: nothing went wrong.
struct YourDayAsideBlock: View {
    private let model = YourDayModel.shared

    var body: some View {
        let aside = model.aside
        if !aside.isEmpty || model.unopened > 0 {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if !aside.isEmpty {
                    HStack(alignment: .center, spacing: 6) {
                        Icon(.info, size: 15, color: Theme.Color.appTextSecondary)
                            .accessibilityHidden(true)
                        Text(aside.count == 1 ? "1 photo isn't on your path" : "\(aside.count) photos aren't on your path")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                    }
                    Text(Self.asideWhy(aside))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("yourDay.aside.why")
                    asideRow(aside)
                }
                if model.unopened > 0 {
                    Text(model.unopened == 1
                        ? "1 photo couldn't be opened. Try picking it again."
                        : "\(model.unopened) photos couldn't be opened. Try picking them again.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("yourDay.aside.unopened")
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.appSurfaceSunken))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("yourDay.aside")
        }
    }

    /// Why, in the reason's own words when they all share one, and the other way to post.
    private static func asideWhy(_ aside: [YourDayAside]) -> String {
        let one = aside.count == 1
        let why = if aside.allSatisfy({ $0.why == .otherDay }) {
            "\(one ? "It wasn't" : "They weren't") taken today, and your day lays out only today's photos."
        } else if aside.allSatisfy({ $0.why == .noPlace }) {
            "\(one ? "It has no location saved in it" : "They have no location saved in them"), "
                + "so there is nowhere on your path to put \(one ? "it" : "them")."
        } else {
            "Your day lays out only photos taken today that have their location saved."
        }
        return "\(why) You can still post \(one ? "it" : "each one") as a Moment: tap \(one ? "it" : "one")."
    }

    private func asideRow(_ aside: [YourDayAside]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                ForEach(aside) { photo in
                    let reason = photo.why == .noPlace ? "No location saved" : "Not from today"
                    Button { model.postAsMoment(photo) } label: {
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Group {
                                if let image = photo.thumbnail {
                                    Image(uiImage: image).resizable().scaledToFill()
                                } else {
                                    Theme.Color.appSurfaceRaised
                                }
                            }
                            .frame(width: 104, height: 78)
                            .clipped()
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                            Text(reason)
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(1)
                                .minimumScaleFactor(0.85)
                            Text("Post as a Moment")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Theme.Color.primaryTint)
                                .lineLimit(1)
                                .minimumScaleFactor(0.85)
                        }
                        .frame(width: 104, alignment: .leading)
                        .pointerLift(cornerRadius: Radii.lg)
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                    .accessibilityLabel("Photo, \(reason.lowercased())")
                    .accessibilityHint("Opens it to post as a Moment")
                    .accessibilityIdentifier("yourDay.aside.photo")
                }
            }
        }
    }

    /// The picked photos are being read or shared: nothing else starts meanwhile.
    private var busy: Bool {
        switch model.phase {
        case .reading, .posting: true
        default: false
        }
    }
}

/// The day's path for its owner alone: numbered photos in time order and a dotted line between them. Drawn on the
/// phone only; never sent.
struct YourDayPathMap: View {
    let photos: [YourDayPhoto]

    var body: some View {
        Map(initialPosition: .automatic, interactionModes: []) {
            if photos.count > 1 {
                MapPolyline(coordinates: photos.map(\.coordinate))
                    .stroke(Theme.Color.primarySolid, style: StrokeStyle(lineWidth: 3, lineCap: .round, dash: [2, 6]))
            }
            ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
                Annotation("", coordinate: photo.coordinate) {
                    Text("\(index + 1)")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 26, height: 26)
                        .background(Circle().fill(photo.chosen ? Theme.Color.primarySolid : Color.gray))
                        .overlay(Circle().stroke(.white, lineWidth: 2))
                }
            }
        }
        .frame(height: 150)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md))
        .id(photos.map(\.id).joined())
        .accessibilityLabel("Your path today, with \(photos.count) photos")
    }
}
