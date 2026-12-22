//
//  ReinventedCreateSwitch.swift
//  Pantopus
//
//  Moment | Post, inside the new Pulse's + (the original Pulse beside Moments). A Moment fades in 24 hours and is made
//  in the Studio; a Post stays and is made in today's Pulse composer (`PulseComposeFlowView`: up to 9 photos and videos,
//  Live Photos, a title, 5,000 characters, every kind of post). A tap on + asks which (`ReinventedCreateChooser`); a
//  long press opens the composer at once; each shows one switch to the other, and what was being made goes with the
//  person: the pictures, the words, a picked place and who it is for.
//
//  Only the new Pulse's + offers it (`MomentsComposerModel.offersPost`): the Moments tab's Studio, today's composer and
//  the composer opened from anywhere else are as they were. Nothing here is read while `pulse_reinvented` is off.
//

import Observation
import Photos
import SwiftUI
import UIKit

/// What goes between the Studio and the Pulse composer when the person switches.
struct ReinventedPostDraft {
    var body = ""
    var photos: [PulseComposePhoto] = []
    /// A public place the person picked for it.
    var place: PostPlaceTag?
    var toConnections = false
    var underMadeUpName = false
    /// The Studio's video could not be read for a Post (too large, or its export failed): said, not left out silently.
    var videoLeftOut = false
    /// The Studio's model it was read from; nil for a composer opened without one (a long press on +).
    var studio: ObjectIdentifier?
}

@MainActor
@Observable
final class ReinventedCreateSwitch {
    /// "Moment or Post?", asked in the app window `id`: asked in another one, it moves there.
    struct Asking: Identifiable {
        let id: String
    }

    static let shared = ReinventedCreateSwitch()

    /// Counts the times Post was chosen: the new Pulse opens the composer on its own stack each time.
    private(set) var postOpenings = 0
    /// What the composer about to open starts with; taken by its session as the Pulse tab makes it.
    @ObservationIgnored private var pending: ReinventedPostDraft?
    /// The Studio's model that + opened: only it shows the switch (`MomentsComposerModel.offersPost`).
    @ObservationIgnored fileprivate weak var offered: MomentsComposerModel?
    /// The Studio that was handed who the Moment is for along with the draft (`openMoment(_:)`).
    @ObservationIgnored fileprivate weak var givenAudience: MomentsComposerModel?
    /// + was tapped: the new Pulse asks "Moment or Post?" (`ReinventedCreateChooser`), in the window it was tapped in.
    var choosing: Asking?
    /// What was picked there; it opens once the sheet has gone (`openChosen`).
    @ObservationIgnored private var chosen: ReinventedCreateKind?

    /// + was tapped: the new Pulse asks whether this is a Moment that disappears or a Post that stays.
    func ask() {
        chosen = nil
        choosing = Asking(id: AppScenes.current?.session.persistentIdentifier ?? "")
    }

    /// A choice in the sheet: it closes, and what was picked opens once it has gone (`openChosen`).
    func choose(_ kind: ReinventedCreateKind) {
        chosen = kind
        choosing = nil
    }

    /// The sheet has gone: the Studio (a Moment) or the composer (a Post) opens, or nothing when it was swiped away.
    func openChosen() {
        let kind = chosen
        chosen = nil
        switch kind {
        case .moment: openMoment()
        case .post: openPost()
        case nil: break
        }
    }

    /// Post was chosen (in the Studio, or by a long press on +): the Studio closes and the composer opens.
    func openPost(_ draft: ReinventedPostDraft = ReinventedPostDraft()) {
        let studio = ReinventedStudioPresenter.shared
        // Read from a Studio that is no longer the one open (a video takes seconds to read: it was closed meanwhile,
        // or a second tap's draft comes after the first opened the composer): nothing opens a second time.
        if let from = draft.studio, studio.composing.map({ ObjectIdentifier($0.model) }) != from { return }
        pending = draft
        // One open in another window stays as it is there: this Post didn't come from it.
        if let composing = studio.composing, draft.studio != nil || !studio.isInAnotherWindow {
            // The pictures were read into the draft already: what the Studio made ready for a Moment goes.
            composing.model.abandon()
            studio.close()
        }
        postOpenings += 1
    }

    /// "1 Post (stays)" in the Studio's library: the picked ones, read as the composer reads them, open the composer as
    /// one post's photos and videos. None readable: the library shows why and stays.
    func openPost(picked assets: [PHAsset], from model: MomentsComposerModel) async {
        var draft = ReinventedPostDraft()
        draft.studio = ObjectIdentifier(model)
        draft.photos = await ReinventedPostDraft.photos(of: assets)
        guard !draft.photos.isEmpty else {
            model.error = "Couldn't open those. Try again."
            return
        }
        openPost(draft)
    }

    /// The draft for the composer opening now, once.
    func take() -> ReinventedPostDraft? {
        defer { pending = nil }
        return pending
    }

    /// Moment was chosen in the composer: the Studio opens with the first picture and the words, or the words as a
    /// card when there is no picture.
    func openMoment(_ draft: ReinventedPostDraft? = nil) {
        guard !ReinventedStudioPresenter.shared.isInAnotherWindow else {
            ReinventedStudioPresenter.shared.saysWhere = true
            return
        }
        let model = MomentsComposerModel()
        offered = model
        givenAudience = draft == nil ? nil : model
        var request = MomentsComposeRequest(model: model, studio: true)
        if let draft {
            let words = draft.body.trimmingCharacters(in: .whitespacesAndNewlines)
            model.audience = draft.toConnections ? .connections : .nearby
            if let first = draft.forStudio, let file = Self.file(of: first) {
                request.shared = MomentsSharedMedia(file: file, isVideo: first.mimeType?.hasPrefix("video") == true)
                model.caption = words
            } else if !words.isEmpty {
                model.text = words
                model.mode = .text
            }
        }
        ReinventedStudioPresenter.shared.open(request)
    }

    /// A composer picture as a file, for the Studio to take as it takes one shared from another app.
    private static func file(of photo: PulseComposePhoto) -> URL? {
        let video = photo.mimeType?.hasPrefix("video") == true
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("pulse-switch-\(UUID().uuidString).\(video ? "mp4" : "jpg")")
        return (try? photo.data.write(to: url)) == nil ? nil : url
    }
}

extension MomentsComposerModel {
    /// Opened by the new Pulse's +: the Studio shows "Moment · 24h | Post · stays", and the library asks whether several
    /// picked together are one Post or that many Moments. False everywhere else (the Moments tab, a Retake, today's
    /// composer).
    var offersPost: Bool {
        ReinventedCreateSwitch.shared.offered === self
    }

    /// Who it is for came with what the person was making (Moment | Post): the last "Who sees it" kept on the phone
    /// doesn't replace it when the Studio opens (`restoreChoices`). Replaced, a post being written for people nearby
    /// came back from the Studio as a Connections draft, its "Current Location" lost.
    var keepsAudience: Bool {
        ReinventedCreateSwitch.shared.givenAudience === self
    }
}

/// The new Pulse's +. A tap asks first: a Moment (it disappears in 24 hours, made in the Studio) or a Post (it stays,
/// today's Pulse composer); `ReinventedCreateChooser`. A long press still opens the composer at once. Not a `Button`:
/// its tap would also fire as a long press lets go. One gesture decides: the long press first, and the tap only when
/// the finger left before it.
struct ReinventedAddButton: View {
    /// In the sheet's header at full (PHASE-6 A4), still 44 pt to the finger.
    var small = false

    var body: some View {
        Icon(.plus, size: small ? 18 : 26, strokeWidth: 2.6, color: .white)
            .frame(width: small ? 32 : 58, height: small ? 32 : 58)
            .background(Circle().fill(Theme.Color.primarySolid))
            .shadow(color: .black.opacity(small ? 0 : 0.25), radius: 6, y: 3)
            .frame(width: small ? 44 : 58, height: small ? 44 : 58)
            .contentShape(Circle())
            .gesture(
                LongPressGesture(minimumDuration: 0.4)
                    .onEnded { _ in
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        ReinventedCreateSwitch.shared.openPost()
                    }
                    .exclusively(before: TapGesture().onEnded { ReinventedCreateSwitch.shared.ask() })
            )
            .accessibilityElement()
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel("Create")
            .accessibilityHint("Choose a Moment, which disappears in 24 hours, or a Post, which stays.")
            .accessibilityAction { ReinventedCreateSwitch.shared.ask() }
            .accessibilityAction(named: "Moment") { ReinventedCreateSwitch.shared.openMoment() }
            .accessibilityAction(named: "Post") { ReinventedCreateSwitch.shared.openPost() }
            .accessibilityIdentifier("reinventedPulse.add")
    }
}

extension ReinventedPostDraft {
    /// The attachment the Studio takes for a Moment: the first photo or video. A PDF is passed over: handed on as a
    /// picture, the Studio could only say it couldn't open it.
    var forStudio: PulseComposePhoto? {
        photos.first { photo in photo.mimeType.map { $0.hasPrefix("image") || $0.hasPrefix("video") } ?? true }
    }

    /// What the Studio holds, as a Post's start: the picture as taken or picked (the Studio's marks and stamps stay
    /// behind), the caption or the card's words, a picked public place, and who it was for.
    @MainActor
    static func from(studio model: MomentsComposerModel) async -> ReinventedPostDraft {
        var draft = ReinventedPostDraft()
        draft.studio = ObjectIdentifier(model)
        draft.toConnections = model.audience == .connections
        draft.underMadeUpName = model.postsUnderMadeUpName
        if let venue = model.pickedVenue {
            draft.place = PostPlaceTag(name: venue.name, latitude: venue.latitude, longitude: venue.longitude, placeId: venue.placeId)
        } else if let name = model.skyPlaceName, let pin = model.pin {
            // "Pin it at a place" with the place that names the spot (no venue picked): the same public place.
            let key = model.sky?.place?.key
            draft.place = PostPlaceTag(
                name: name,
                latitude: pin.latitude,
                longitude: pin.longitude,
                placeId: key?.hasPrefix("osm:") == true ? key : nil
            )
        }
        switch model.draft {
        case let .photo(image):
            draft.body = model.caption
            if let data = image.jpegData(compressionQuality: 0.9) {
                // A Live Photo with "Motion on" stays one in the Post: its clip goes as the composer's own pick sends it.
                var motion: Data?
                if model.studioKeepsMotion, let clip = model.studioMotionClip { motion = await MomentsStudioLiveClip.mp4(clip.file) }
                let photo = PulseComposePhoto(
                    data: data,
                    mimeType: "image/jpeg",
                    filename: motion == nil ? "photo.jpg" : "live-photo.jpg",
                    liveVideo: motion
                )
                draft.photos = [photo]
            }
        case let .video(url):
            draft.body = model.caption
            if let video = try? await PulseComposePhoto.shared(file: url, isVideo: true) {
                draft.photos = [video]
            } else {
                draft.videoLeftOut = true
            }
        case .text, nil:
            draft.body = model.text
        }
        // The rest of what was picked together comes too, up to a post's nine.
        let rest = await photos(of: Array(model.waiting.prefix(max(0, 9 - draft.photos.count))))
        draft.photos += rest
        return draft
    }

    /// Photos and videos picked in the library, read as the composer reads a picked one (HEIC as JPEG, a video exported
    /// for upload). One that can't be read is left out.
    @MainActor
    static func photos(of assets: [PHAsset]) async -> [PulseComposePhoto] {
        var photos: [PulseComposePhoto] = []
        for asset in assets.prefix(9) {
            if asset.mediaType == .video {
                guard let file = await MomentsLibraryLoader.videoFile(for: asset) else { continue }
                defer { try? FileManager.default.removeItem(at: file) }
                if let video = try? await PulseComposePhoto.shared(file: file, isVideo: true) { photos.append(video) }
            } else {
                guard let image = await MomentsLibraryLoader.image(for: asset), let data = image.jpegData(compressionQuality: 0.9)
                else { continue }
                // A Live Photo keeps its motion, as the composer's own picker keeps it (the clip without its metadata).
                let motion = await liveClip(of: asset)
                photos.append(PulseComposePhoto(
                    data: data,
                    capturedLatitude: asset.location?.coordinate.latitude,
                    capturedLongitude: asset.location?.coordinate.longitude,
                    capturedAt: asset.creationDate,
                    mimeType: "image/jpeg",
                    filename: motion == nil ? "photo.jpg" : "live-photo.jpg",
                    liveVideo: motion
                ))
            }
        }
        return photos
    }

    /// A Live Photo's clip as MP4 for the post; nil for any other photo or a clip the server wouldn't take.
    @MainActor
    private static func liveClip(of asset: PHAsset) async -> Data? {
        guard asset.mediaSubtypes.contains(.photoLive), let clip = await MomentsStudioMotionClip.copy(of: asset) else { return nil }
        defer { try? FileManager.default.removeItem(at: clip.file) }
        return await MomentsStudioLiveClip.mp4(clip.file)
    }
}

/// The capsule under the Studio's Library · Camera · Text: "Moment · 24h" (here) and "Post · stays".
struct ReinventedMomentPostCapsule: View {
    let onPost: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            side("Moment", "24h", lit: true)
                .accessibilityAddTraits(.isSelected)
            Button(action: onPost) { side("Post", "stays", lit: false).pointerHighlight(cornerRadius: Radii.pill) }
                .buttonStyle(.plain)
                .accessibilityLabel("Post, it stays")
                .accessibilityHint("Opens the post composer: up to 9 photos and videos, a title and room to write.")
                .accessibilityIdentifier("reinventedCreate.post")
        }
        .padding(.horizontal, 4)
        // The capsule is drawn 42 pt tall; each side is 44 pt to the finger.
        .background(Capsule().fill(Color.black.opacity(0.6)).frame(height: 42))
        .overlay(Capsule().stroke(Color.white.opacity(0.2), lineWidth: 1).frame(height: 42))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedCreate.switch")
    }

    private func side(_ title: String, _ second: String, lit: Bool) -> some View {
        HStack(spacing: 4) {
            Text(title)
                .font(.system(size: 13, weight: lit ? .bold : .semibold))
                .foregroundStyle(lit ? Color.black : Color.white.opacity(0.85))
            Text("· \(second)")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(lit ? Color.black.opacity(0.55) : Color.white.opacity(0.55))
        }
        .padding(.horizontal, Spacing.s4)
        .frame(height: 34)
        .background(Capsule().fill(lit ? Color.white : Color.clear))
        .frame(height: 44)
        .contentShape(Rectangle())
    }
}

/// The same switch over the Pulse composer opened from the new Pulse's +: "Moment" goes to the Studio.
struct ReinventedPostMomentBar: View {
    let onMoment: () -> Void

    var body: some View {
        HStack(spacing: 2) {
            Button(action: onMoment) { side("Moment", "24h", lit: false).pointerHighlight(cornerRadius: Radii.pill) }
                .buttonStyle(.plain)
                .accessibilityLabel("Moment, it fades in 24 hours")
                .accessibilityHint("Opens the Studio with your first picture and your words.")
                .accessibilityIdentifier("reinventedCreate.moment")
            side("Post", "stays", lit: true)
                .accessibilityAddTraits(.isSelected)
        }
        .padding(.horizontal, 2)
        // The bar is drawn 34 pt tall; each side is 44 pt to the finger.
        .background(Capsule().fill(Theme.Color.appSurfaceRaised).frame(height: 34))
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedCreate.switch")
    }

    private func side(_ title: String, _ second: String, lit: Bool) -> some View {
        HStack(spacing: 4) {
            Text(title)
                .font(.system(size: 13, weight: lit ? .bold : .semibold))
                .foregroundStyle(lit ? Color.white : Theme.Color.appTextSecondary)
            Text("· \(second)")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(lit ? Color.white.opacity(0.8) : Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 30)
        // The side that is on is filled, so it shows in dark mode too.
        .background(Capsule().fill(lit ? Theme.Color.primarySolid : Color.clear))
        .frame(height: 44)
        .contentShape(Rectangle())
    }
}

/// Two to nine picked together in the Studio's library: one Post that stays, or that many Moments.
struct ReinventedPickedChoice: View {
    let count: Int
    /// Reading the pictures for the Post.
    let busy: Bool
    let onPost: () -> Void
    let onMoments: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s2) {
            Text("\(count) selected. How would you like to share them?")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.65))
            HStack(spacing: Spacing.s2) {
                choice(
                    "1 Post (stays)",
                    "All \(count) in one post, with a title and room to write",
                    primary: true,
                    id: "reinventedCreate.picked.post",
                    action: onPost
                )
                .overlay { if busy { ProgressView().tint(.white) } }
                choice(
                    "\(count) Moments (24h)",
                    "Quick ones that fade, or steps",
                    primary: false,
                    id: "reinventedCreate.picked.moments",
                    action: onMoments
                )
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .disabled(busy)
    }

    private func choice(_ title: String, _ line: String, primary: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(.white)
                Text(line)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Color.white.opacity(primary ? 0.9 : 0.65))
                    .fixedSize(horizontal: false, vertical: true)
                    .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
            .padding(Spacing.s3)
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(primary ? Theme.Color.primarySolid : Color.white.opacity(0.1))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(Color.white.opacity(primary ? 0 : 0.15), lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .pointerCardHover(cornerRadius: 16)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

extension ReinventedPulseModel {
    /// A post was just made: the list it is in opens with it at its top. One sent to connections only is in Close
    /// circle, one sent to people nearby in Around me; on the other list it was missing, as if it hadn't posted. Moved,
    /// the answer is the line that says where it went; on its own list already, the list reads again so the post shows,
    /// and there is no line. `moves` is false in an app window it wasn't posted from: that one keeps its list.
    func showPosted(_ created: PulsePostCreated, moves: Bool) async -> String? {
        let home = created.toConnections ? "close" : "around"
        guard reach != home else {
            await refresh()
            return nil
        }
        guard moves else { return nil }
        Task { await pick(reach: home, miles: miles) }
        return created.toConnections
            ? "Posted to your connections. It's here in Close circle."
            : "Posted for people near you. It's here in Around me."
    }
}

/// A post made in the composer (`PulsePostsRefresh.notifyPostCreated`): the new Pulse opens the list it is in (Close
/// circle or Around me, `ReinventedPulseModel.showPosted`) and, when that moved the list, says where it went until the
/// line fades.
struct ReinventedPostedNote: ViewModifier {
    let pulse: ReinventedPulseModel
    let map: ReinventedMapModel
    @State private var note: String?
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { change in
                guard let created = change.userInfo?[PulsePostsRefresh.createdKey] as? PulsePostCreated else {
                    // A post deleted on its own page (in its window, the list stays beside it), or one edited, closed
                    // or its author blocked: the list reads again, as today's feed does. One changed where it is (a
                    // reaction, a save, a reply) leaves the list and the reader's place in it alone.
                    let changed = change.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange
                    // The loaded list hears this itself (`ReinventedPulseList`): read here only when it is not drawn
                    // (its skeleton or failure, or My Atlas in its place). Both reading, one cancelled the other.
                    let listHears = pulse.load == .loaded && !map.atlas
                    if !listHears, changed == nil || changed?.removed == true {
                        Task { await pulse.refresh(forgettingKept: true) }
                    }
                    return
                }
                let moves = AppScenes.shared.takesLinks(in: sceneID)
                Task { note = await pulse.showPosted(created, moves: moves) }
            }
            .overlay(alignment: .bottom) {
                if let note {
                    ToastView(message: ToastMessage(text: note, kind: .success))
                        .padding(.bottom, Spacing.s10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .dismissToast(after: note, minimum: 4) { self.note = nil }
                        .accessibilityIdentifier("reinventedPulse.postedNote")
                }
            }
    }
}
