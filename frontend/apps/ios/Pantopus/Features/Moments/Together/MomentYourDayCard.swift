//
//  MomentYourDayCard.swift
//  Pantopus
//
//  "Your day"'s card at the top of Around me in the evening (`MomentYourDay.swift` holds its model): an invitation to
//  pick today's photos with Apple's own picker, then the picked photos along their path, each tapped to leave it out,
//  who sees them, and one button that says what it shares ("Share 3 photos with Friends").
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

    var body: some View {
        content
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
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .hidden:
            EmptyView()
        case .invites:
            card {
                header
                Text("Pick photos you took today to lay them along your path. Pantopus sees only the ones you pick, "
                    + "and nothing is shared until you say so.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                noteLine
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
            }
        case let .posted(count, audience):
            card {
                header
                Text("Shared \(count == 1 ? "1 photo" : "\(count) photos") with \(audience == .connections ? "Friends" : "people nearby"). "
                    + "They stay in your Atlas.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("yourDay.posted")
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
