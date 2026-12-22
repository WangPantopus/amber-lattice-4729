//
//  ReinventedPostLayers.swift
//  Pantopus
//
//  The Post composer's Stamp, Play and Illuminate ("Pulse, reinvented"; founder, 2026-11-29). A Post made in today's
//  composer carries up to 9 photos and videos; what its author places with the Studio's tools belongs to the FIRST
//  one, a photo. The tools are the Studio's own: this file holds one of the Studio's models (`MomentsComposerModel`)
//  with that photo as its picture, so the stamp layer and tray, the Play maker and Illuminate work on it unchanged
//  (`MomentsStudioTools.onPostPhoto` keeps them to what a Post's photo can carry: the photo goes out as it is).
//
//  What is placed goes out as the post's `studio` (`stamps`, `play`, `dots`, CONTRACT 6d, 7b, 7c), beside today's
//  body. Nothing is sent when nothing is placed. Another first photo, or the switch going off, drops it; the composer
//  keeps every photo and the words.
//

import CoreLocation
import Observation
import SwiftUI

/// Which of the bar's three buttons was pressed.
public enum PulseComposeLayerTool: String, Sendable, Identifiable {
    case stamp, play, dots

    public var id: String {
        rawValue
    }
}

/// What the composer's bar shows: how many of each are on the first photo, or why there is no bar.
public struct PulseComposeLayersBar: Sendable, Hashable {
    public var stamps = 0
    public var play = 0
    public var dots = 0
    /// The post has several attachments ("On the first photo"), or one ("On the photo").
    public var several = false
    /// The post starts with a video or a Live Photo: one quiet line instead of the buttons.
    public var note: String?

    public var any: Bool {
        stamps + play + dots > 0
    }
}

/// The `studio` field of a Post made in today's composer: what was placed on its first photo. Keys left nil are left out.
struct ReinventedPostLayersFields: Encodable {
    let stamps: [MomentStampPlacement]
    let play: [MomentPlayItem]?
    let dots: [MomentDotDTO]?
    /// A photo from the album says its own time (CONTRACT 6d), as a Studio post's does.
    let takenAt: String?

    private enum CodingKeys: String, CodingKey {
        case stamps, play, dots
        case takenAt = "taken_at"
    }
}

/// `POST /api/posts` from today's composer with `studio` added beside its keys (as `StudioPostBody`).
struct ReinventedPostLayersBody: Encodable {
    let base: PostCreateRequest
    let studio: ReinventedPostLayersFields

    private enum Key: String, CodingKey {
        case studio
    }

    func encode(to encoder: any Encoder) throws {
        try base.encode(to: encoder)
        var container = encoder.container(keyedBy: Key.self)
        try container.encode(studio, forKey: .studio)
    }

    /// Route `backend/routes/posts.js` (create), the same request today's composer sends.
    var endpoint: Endpoint {
        Endpoint(method: .post, path: "/api/posts", body: self)
    }
}

/// What the bar placed on the composer's first photo, kept for as long as that photo stays first.
@Observable
@MainActor
final class ReinventedPostLayers {
    /// The Studio's model holding the first photo: its tools keep what is placed (`studioStamps`, `marking.studio`).
    private(set) var model: MomentsComposerModel?
    private(set) var stamps = MomentsStudioStamps()
    private(set) var image: UIImage?
    /// The attachment the tools are on.
    private(set) var coverId: UUID?
    /// The tool the editor was opened for; nil while it is closed.
    var editing: PulseComposeLayerTool?
    @ObservationIgnored private var takenAt: Date?

    /// A photo the tools can go on: a still one, never a video, a PDF or a Live Photo (its window plays it, and
    /// draws nothing over it).
    static func carries(_ photo: PulseComposePhoto?) -> Bool {
        guard let photo, photo.liveVideo == nil else { return false }
        if let type = photo.mimeType { return type.hasPrefix("image/") }
        return UIImage(data: photo.data) != nil
    }

    /// One quiet line where it explains a missing bar: the post starts with a video or a Live Photo.
    static func note(for first: PulseComposePhoto) -> String? {
        if first.liveVideo != nil {
            return "A stamp, a poll or dots go on a post's first photo when it is a still photo. This post starts with a Live Photo."
        }
        if first.mimeType?.hasPrefix("video/") == true {
            return "A stamp, a poll or dots go on a post's first photo. This post starts with a video."
        }
        return nil
    }

    /// The person pressed × on the first photo while something is placed on it: the composer asks before both go.
    var asksCoverRemoval = false

    /// Opens the tools on the post's first photo, at the place the post will carry (the stamps read it).
    func open(_ tool: PulseComposeLayerTool, on cover: PulseComposePhoto, at place: CLLocationCoordinate2D?) {
        if coverId != cover.id || model == nil {
            drop()
            guard let picture = UIImage(data: cover.data) else { return }
            let studio = MomentsComposerModel()
            studio.use(photo: picture)
            var tools = MomentsStudioTools()
            tools.onPostPhoto = true
            studio.marking.studio = tools
            let reads = MomentsStudioStamps()
            reads.onPostPhoto = true
            (model, stamps, image, coverId, takenAt) = (studio, reads, picture, cover.id, cover.capturedAt)
        }
        at(place)
        editing = tool
    }

    /// The post's place (or none): the tray reads the stamps for it, as the Studio reads them for a Moment's pin.
    func at(_ place: CLLocationCoordinate2D?) {
        guard let model else { return }
        let was = model.basePin
        guard was?.latitude != place?.latitude || was?.longitude != place?.longitude else { return }
        model.capture = place.map { MediaCaptureLocation(latitude: $0.latitude, longitude: $0.longitude, capturedAt: takenAt) }
        Task { await stamps.read(model: model) }
    }

    /// The composer's first attachment now: when it is no longer the photo the tools were on, what was placed goes.
    func follow(cover: PulseComposePhoto?) {
        if coverId != nil, cover?.id != coverId { drop() }
    }

    /// Lets go of everything placed (and of the copy the Studio's model made of the photo).
    func drop() {
        editing = nil
        asksCoverRemoval = false
        model?.abandon()
        (model, image, coverId, takenAt) = (nil, nil, nil, nil)
        stamps = MomentsStudioStamps()
    }

    /// The stamps that go out: placed, and still offered for the post's place.
    private var placedStamps: [MomentStampPlacement] {
        guard let model else { return [] }
        guard stamps.reading == .read else { return model.studioStamps }
        let offered = stamps.offered(for: model)
        return model.studioStamps.filter { offered.contains($0.kind) }
    }

    func bar(several: Bool) -> PulseComposeLayersBar {
        PulseComposeLayersBar(
            stamps: placedStamps.count,
            play: model?.studioPlay?.count ?? 0,
            dots: model?.studioDots?.count ?? 0,
            several: several
        )
    }

    /// The post's `studio`, or nil when nothing finished is placed (then today's body goes out as it is).
    func fields() -> ReinventedPostLayersFields? {
        guard let model, coverId != nil else { return nil }
        let placed = placedStamps.map { stamp in
            MomentStampPlacement(
                kind: stamp.kind,
                x: min(max(stamp.x, 0), 1),
                y: min(max(stamp.y, 0), 1),
                scale: stamp.scale,
                rotation: stamp.rotation
            )
        }
        let play = model.studioPlay
        let dots = model.studioDots
        guard !placed.isEmpty || play != nil || dots != nil else { return nil }
        return ReinventedPostLayersFields(stamps: placed, play: play, dots: dots, takenAt: takenAt.map(MomentTime.string))
    }
}

// MARK: - The composer

extension PulseComposeViewModel {
    /// The bar is offered: a new post from the new Pulse's +, under the person's own name, while the switch is on.
    private var offersPostLayers: ReinventedPostLayers? {
        guard let postLayers, !isEditing, quote == nil, penNameChosen == nil, PulseReinventedFlags.shared.isOn else { return nil }
        return postLayers
    }

    /// What the bar holds for this post, while the first attachment is still the photo the tools were on.
    var postLayersNow: ReinventedPostLayers? {
        guard let layers = offersPostLayers, let first = photos.first, layers.coverId == first.id else { return nil }
        return layers
    }

    /// The bar's state for the form: nil hides it (see `postLayers`).
    var postLayersBar: PulseComposeLayersBar? {
        guard let layers = offersPostLayers, let first = photos.first else { return nil }
        if !ReinventedPostLayers.carries(first) {
            return ReinventedPostLayers.note(for: first).map { PulseComposeLayersBar(note: $0) }
        }
        return layers.coverId == first.id ? layers.bar(several: photos.count > 1) : PulseComposeLayersBar(several: photos.count > 1)
    }

    /// A button of the bar: the Studio's tools open on the first photo, at the point the post will carry.
    func openPostLayers(_ tool: PulseComposeLayerTool) {
        guard let layers = offersPostLayers, let first = photos.first, ReinventedPostLayers.carries(first) else { return }
        let request = buildRequest()
        var place: CLLocationCoordinate2D?
        if let latitude = request.latitude, let longitude = request.longitude {
            place = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        }
        layers.open(tool, on: first, at: place)
    }

    /// × on an attachment. The first photo with something placed on it asks first; anything else goes as today.
    func removeAskingForLayers(photo id: UUID) {
        if let layers = postLayersNow, layers.coverId == id, layers.bar(several: true).any {
            layers.asksCoverRemoval = true
        } else {
            remove(photo: id)
        }
    }
}

extension PulseComposeContentActions {
    /// The form's actions with the bar's added ("Pulse, reinvented"): a button opens the Studio's tools on the first
    /// photo, "Remove all" lets go of what was placed, and × on the first photo asks first while something is on it.
    /// On a composer without the bar (`postLayers` nil) each does what it did.
    @MainActor
    func withPostLayers(of viewModel: PulseComposeViewModel) -> PulseComposeContentActions {
        guard viewModel.postLayers != nil else { return self }
        var actions = self
        actions.onOpenLayers = { tool in
            Keyboard.close()
            viewModel.openPostLayers(tool)
        }
        actions.onRemoveLayers = { viewModel.postLayers?.drop() }
        actions.onRemovePhoto = { viewModel.removeAskingForLayers(photo: $0) }
        return actions
    }
}

/// On the composer: the editor's cover, the question before the first photo goes, and letting go of what was placed
/// when the first photo changes or the switch goes off (the composer stays open with every photo and the words).
struct ReinventedPostLayersSurfaces: ViewModifier {
    let viewModel: PulseComposeViewModel
    @State private var flags = PulseReinventedFlags.shared

    func body(content: Content) -> some View {
        if let layers = viewModel.postLayers {
            content
                .fullScreenCover(isPresented: Binding(
                    get: { layers.editing != nil && layers.model != nil },
                    set: { if !$0 { layers.editing = nil } }
                )) {
                    if let model = layers.model, let image = layers.image {
                        ReinventedPostLayersEditor(layers: layers, model: model, image: image) { layers.editing = nil }
                    }
                }
                .onChange(of: viewModel.photos.first?.id) { _, _ in layers.follow(cover: viewModel.photos.first) }
                .onChange(of: flags.isOn) { _, isOn in if !isOn { layers.drop() } }
                .alert(
                    "Remove the photo and what's on it?",
                    isPresented: Binding(get: { layers.asksCoverRemoval }, set: { layers.asksCoverRemoval = $0 })
                ) {
                    Button("Remove both", role: .destructive) {
                        guard let id = layers.coverId else { return }
                        layers.drop()
                        viewModel.remove(photo: id)
                    }
                    .accessibilityIdentifier("composePulseLayers.removeBoth")
                    Button("Keep the photo", role: .cancel) {}
                        .accessibilityIdentifier("composePulseLayers.keepPhoto")
                } message: {
                    Text("What you placed is on the first photo. Removing that photo removes it too.")
                }
        } else {
            content
        }
    }
}

// MARK: - The bar

/// The quiet row under the composer's attachments: Stamp, Play and Illuminate on the first photo.
struct ReinventedPostLayersBarView: View {
    let bar: PulseComposeLayersBar
    let onOpen: (PulseComposeLayerTool) -> Void
    let onRemoveAll: () -> Void

    var body: some View {
        if let note = bar.note {
            Text(note)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("composePulseLayers.note")
        } else {
            VStack(alignment: .leading, spacing: 0) {
                // Remove all sits beside the label, so the three buttons keep the whole row at phone width.
                HStack(spacing: Spacing.s2) {
                    Text(bar.several ? "On the first photo" : "On the photo")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: 0)
                    if bar.any {
                        Button(action: onRemoveAll) {
                            Text("Remove all")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlight(cornerRadius: Radii.md)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("composePulseLayers.removeAll")
                    }
                }
                HStack(spacing: Spacing.s2) {
                    button(.stamp, "Stamp", count: bar.stamps, hint: "Adds a stamp Pantopus checked to the photo.")
                    button(.play, "Play", count: bar.play, hint: "Adds a poll or something else people can touch to the photo.")
                    button(.dots, "Illuminate", count: bar.dots, hint: "Adds dots people tap on the photo.")
                    Spacer(minLength: 0)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("composePulseLayers")
        }
    }

    private func button(_ tool: PulseComposeLayerTool, _ title: String, count: Int, hint: String) -> some View {
        Button { onOpen(tool) } label: {
            Text(count > 0 ? "\(title) · \(count)" : "+ \(title)")
                .font(.system(size: 13, weight: count > 0 ? .semibold : .medium))
                .foregroundStyle(count > 0 ? Theme.Color.primaryTint : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .padding(.horizontal, Spacing.s3)
                .frame(height: 30)
                .background(Capsule().fill(count > 0 ? Theme.Color.primaryTint.opacity(0.12) : Theme.Color.appSurfaceRaised))
                .pointerHighlight(cornerRadius: Radii.pill)
                // Drawn 30 pt tall, 44 pt to the finger.
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(count > 0 ? "\(title), \(count) on the photo" : title)
        .accessibilityHint(hint)
        .accessibilityIdentifier("composePulseLayers.\(tool.rawValue)")
    }
}

// MARK: - The editor

/// The Studio's tools over the post's first photo, shown whole: a place on it is a place on the picture. Stamps and Play
/// open the Studio's tray, Illuminate its sheet; what is placed is dragged where it belongs. Done keeps everything.
struct ReinventedPostLayersEditor: View {
    let layers: ReinventedPostLayers
    let model: MomentsComposerModel
    let image: UIImage
    let onDone: () -> Void
    @State private var sheet: PulseComposeLayerTool?
    /// The tool last opened, shown while its sheet or panel goes away.
    @State private var shownTool: PulseComposeLayerTool = .stamp
    @State private var opened = false
    /// How the screen is held: on the open Duo sideways and a wide iPad window a tool opens as a panel beside the photo
    /// (`studioToolSheet`), as in the Studio, and the photo keeps the other half.
    @State private var duo = MomentsDuoScreen()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                picture
                    .padding(.horizontal, Spacing.s3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                tools
            }
            .padding(.trailing, besidePanel)
            .animation(.easeOut(duration: 0.22), value: besidePanel)
        }
        .environment(\.colorScheme, .dark)
        // A sheet from the bottom on phones, as before; a panel beside the photo on big screens.
        .studioToolSheet(isPresented: Binding(get: { sheet != nil }, set: { if !$0 { sheet = nil } })) {
            if (sheet ?? shownTool) == .dots {
                MomentsStudioIlluminate(model: model) { sheet = nil }
            } else {
                MomentsStudioTray(model: model, stamps: layers.stamps) { sheet = nil }
            }
        }
        .onChange(of: sheet) { _, tool in if let tool { shownTool = tool } }
        .environment(\.momentsDuoScreen, duo)
        .readsMomentsDuoScreen($duo)
        // The button pressed in the composer opens its own sheet, once.
        .task {
            guard !opened else { return }
            opened = true
            sheet = layers.editing
        }
        .closesOnEscape("Done", enabled: sheet == nil, perform: onDone)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composePulseLayers.editor")
    }

    /// While a tool's panel is open beside the photo: the room it takes on the right, up to the middle or the fold.
    private var besidePanel: CGFloat {
        guard sheet != nil, MomentsStudioToolPanelRect.of(duo) != nil, let divide = duo.divide else { return 0 }
        return max(duo.size.width - duo.insets.trailing - divide.minX, 0)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("On the first photo")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Color.white)
                    .accessibilityAddTraits(.isHeader)
                Text("People see these when they open the photo.")
                    .font(.system(size: 12))
                    .foregroundStyle(Color.white.opacity(0.75))
            }
            Spacer(minLength: 0)
            Button(action: onDone) {
                Text("Done")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Color.black)
                    .padding(.horizontal, Spacing.s4)
                    .frame(height: 34)
                    .background(Capsule().fill(Color.white))
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("composePulseLayers.editor.done")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
    }

    /// The photo fitted whole, the Studio's layers exactly over it (the overlay is the picture's own frame).
    private var picture: some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .accessibilityLabel("The post's first photo")
            .overlay {
                ZStack {
                    MomentsStudioStampLayer(model: model, stamps: layers.stamps, picture: nil)
                    MomentsStudioDotLayer(model: model, picture: nil) { sheet = .dots }
                    MomentsStudioPlayLayer(model: model, picture: nil)
                }
            }
    }

    private var tools: some View {
        HStack(spacing: Spacing.s2) {
            tool("Stamps and Play", .stamp)
            tool("Illuminate", .dots)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
        .padding(.bottom, Spacing.s3)
    }

    private func tool(_ title: String, _ opens: PulseComposeLayerTool) -> some View {
        Button { sheet = opens } label: {
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(Capsule().fill(Color.white.opacity(0.14)))
                .overlay(Capsule().stroke(Color.white.opacity(0.26), lineWidth: 1))
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("composePulseLayers.editor.\(opens.rawValue)")
    }
}
