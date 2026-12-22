//
//  MomentCrowd.swift
//  Pantopus
//
//  The crowd freeze ("Pulse, reinvented" phase 3, PHASE-3 piece 3; CONTRACT 8i): one scene taken from many phones at
//  one time. The server finds the other Live photos and videos taken within a minute and 150 m (shared with people
//  nearby, that this reader may see; three at least), ordered around the scene, and the reader walks around it with one
//  slider. In the viewer a chip "Seen from 4 phones" opens it; a sky piece's photos open it too. Nothing is stored.
//  Only while the switch is on. Words as the web's `crowd/Crowd.tsx`.
//

import Observation
import SwiftUI

private struct CrowdEnvelope: Decodable {
    struct Crowd: Decodable {
        let center: String
        let moments: [MomentDTO]

        private enum CodingKeys: String, CodingKey {
            case center, moments
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            center = try c.decode(String.self, forKey: .center)
            moments = ((try? c.decodeIfPresent([LenientMoment].self, forKey: .moments)) ?? []).compactMap(\.value)
        }
    }

    let crowd: Crowd?
}

/// Reads one Moment without failing its array.
private struct LenientMoment: Decodable {
    let value: MomentDTO?

    init(from decoder: any Decoder) throws {
        value = try? MomentDTO(from: decoder)
    }
}

enum CrowdEndpoints {
    /// `GET /api/reinvented/crowd/:id` (a photo or video Moment). Route `backend/routes/reinvented.js`.
    static func crowd(_ id: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/reinvented/crowd/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }
}

/// The scenes read so far, by Moment: read once per Moment while the app runs, when the viewer first shows it.
@Observable
@MainActor
final class MomentCrowdStore {
    static let shared = MomentCrowdStore()

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    func signedOut() {
        scenes = [:]
        asked = []
    }

    struct Scene: Equatable {
        let center: String
        let moments: [MomentDTO]
    }

    private(set) var scenes: [String: Scene] = [:]
    @ObservationIgnored private var asked = Set<String>()

    /// The scene around this photo or video, once read (three phones at least), else nil. Reads nothing: a view's
    /// body asks this, and a body must not start work or change what it reads (`ask` does, from a `.task`).
    func scene(for moment: MomentDTO) -> Scene? {
        guard PulseReinventedFlags.shared.isOn, moment.kind != .text else { return nil }
        return scenes[moment.id]
    }

    /// Reads the scene around this Moment, once per Moment.
    func ask(_ moment: MomentDTO) async {
        guard PulseReinventedFlags.shared.isOn, moment.kind != .text, !asked.contains(moment.id) else { return }
        asked.insert(moment.id)
        await read(moment.id)
    }

    func read(_ id: String) async {
        guard let answer: CrowdEnvelope = try? await MomentsAPI.send(CrowdEndpoints.crowd(id)),
              let crowd = answer.crowd, crowd.moments.count >= 3 else { return }
        scenes[id] = Scene(center: crowd.center, moments: crowd.moments)
    }
}

/// In the viewer's chip row: "Seen from 4 phones" when others caught the same scene.
struct MomentCrowdChip: View {
    let model: MomentsViewerModel
    @State private var open: String?

    var body: some View {
        Group { chip }
            // Read when a Moment shows (not from `body`), and the viewer let go when this row leaves the screen with the
            // scene still open: left set, every Moment after it stayed paused.
            .task(id: model.moment?.id) {
                if let moment = model.moment { await MomentCrowdStore.shared.ask(moment) }
            }
            .onDisappear { MomentCrowdPrompt.shared.closed(over: model) }
    }

    @ViewBuilder private var chip: some View {
        if let moment = model.moment, let scene = MomentCrowdStore.shared.scene(for: moment) {
            Button { open = moment.id } label: {
                HStack(spacing: 6) {
                    Icon(.users, size: 15, strokeWidth: 2.2, color: .white)
                    Text("Seen from \(scene.moments.count) phones")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(.white)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Capsule().fill(Color.black.opacity(0.45)))
                .overlay(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1))
                .contentShape(Capsule())
                .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the scene from every phone")
            .accessibilityIdentifier("moments.viewer.crowd")
            .sheet(item: Binding(get: { open.map(CrowdOpen.init) }, set: { open = $0?.id })) { opened in
                MomentCrowdView(id: opened.id)
                    .presentationSizingPageOnIPad()
                    .presentationDragIndicator(.visible)
            }
            .onChange(of: open) { _, now in
                if now == nil {
                    MomentCrowdPrompt.shared.closed(over: model)
                } else {
                    MomentCrowdPrompt.shared.viewers.insert(ObjectIdentifier(model))
                }
            }
        }
    }
}

struct CrowdOpen: Identifiable, Equatable {
    let id: String
}

/// The viewers the scene is open over (each holds still meanwhile): more than one only with several windows.
@Observable
@MainActor
final class MomentCrowdPrompt {
    static let shared = MomentCrowdPrompt()
    var viewers: Set<ObjectIdentifier> = []

    func closed(over model: MomentsViewerModel) {
        viewers.remove(ObjectIdentifier(model))
    }
}

/// The scene from every phone: one picture at a time, one slider around it.
struct MomentCrowdView: View {
    /// The picture's box: room for the heading, the picture and the slider on the smallest iPhone.
    static let pictureHeight: CGFloat = 400
    /// The heading, the slider and the margins around the picture, when the picture takes the rest of the sheet.
    private static let besidePicture: CGFloat = 180

    /// The picture's box in a sheet `length` tall whose content is `width` wide. On a big screen (an iPad's page
    /// sheet, the open Duo): the sheet's height less the heading and the slider, no taller than a tall Moment at that
    /// width (9:16) and never under the phone's box. On phones the phone's box.
    static func sceneBox(in length: CGFloat, width: CGFloat, bigScreen: Bool) -> CGFloat {
        guard bigScreen else { return pictureHeight }
        return max(pictureHeight, min(length - besidePicture, width * 16 / 9).rounded(.down))
    }

    let id: String
    @State private var scene: MomentCrowdStore.Scene?
    @State private var loaded = false
    @State private var at: Double?
    /// The name tapped: that person's profile, shown in the scene's place; its back returns to the scene. (A sheet over
    /// this one closed the scene on the simulator.)
    @State private var profile: MomentsViewerProfile?
    /// The scene's width, for its picture's box on a big screen.
    @State private var width: CGFloat = 0

    var body: some View {
        if let profile {
            MomentsProfilePage(profile: profile) { self.profile = nil }
        } else {
            scenePage
        }
    }

    private var scenePage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("The scene from \(scene.map { "\($0.moments.count)" } ?? "…") phones")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text("Taken within a minute of each other, around one place.")
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let scene {
                    frame(scene)
                } else {
                    Text(loaded ? "Not enough phones caught this scene." : "Loading…")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .task(id: id) {
            if MomentCrowdStore.shared.scenes[id] == nil { await MomentCrowdStore.shared.read(id) }
            scene = MomentCrowdStore.shared.scenes[id]
            loaded = true
        }
        .accessibilityIdentifier("together.crowd")
    }

    @ViewBuilder
    private func frame(_ scene: MomentCrowdStore.Scene) -> some View {
        let last = scene.moments.count - 1
        let start = scene.moments.firstIndex { $0.id == scene.center } ?? 0
        let index = min(last, max(0, Int((at ?? Double(start)).rounded())))
        let moment = scene.moments[index]
        let bigScreen = WideLayout.isBigScreen
        let boxWidth = width
        // One box for every phone's picture, so a tall one never pushes "Walk around it" off the screen while scrubbing.
        // On a big screen the box takes the sheet's height, so the scene is large with the slider under it.
        AsyncImage(url: moment.kind == .video ? moment.poster : moment.media) { image in
            image.resizable().scaledToFit()
        } placeholder: {
            Theme.Color.appSurfaceSunken
        }
        .frame(maxWidth: .infinity)
        .containerRelativeFrame(.vertical) { length, _ in Self.sceneBox(in: length, width: boxWidth, bigScreen: bigScreen) }
        .background(Color.black)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
        .accessibilityLabel(moment.caption ?? "\(moment.author.name)’s view")
        .overlay(alignment: .topLeading) { tag(moment) }
        if last > 0 {
            VStack(alignment: .leading, spacing: 4) {
                Text("Walk around it")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Slider(
                    value: Binding(get: { Double(index) }, set: { at = $0.rounded() }),
                    in: 0...Double(last),
                    step: 1
                )
                .tint(Theme.Color.primarySolid)
                .accessibilityValue("\(moment.author.name)’s view")
                .accessibilityIdentifier("together.crowd.scrub")
            }
        }
    }
}

extension MomentCrowdView {
    /// Whose view and when; the tag opens their profile, unless it is the Pantopus account's or a made-up name's.
    @ViewBuilder
    func tag(_ moment: MomentDTO) -> some View {
        let words = Text([moment.author.name, moment.createdAtDate?.formatted(date: .omitted, time: .standard)].compactMap { $0 }
            .joined(separator: " · "))
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Capsule().fill(Color.black.opacity(0.5)))
        if let open = MomentsViewerProfile(moment.author) {
            Button { profile = open } label: { words.pointerLift(cornerRadius: Radii.pill) }
                .buttonStyle(.plain)
                .padding(Spacing.s2)
                .accessibilityLabel("\(moment.author.name)'s profile")
                .accessibilityHint("Opens their profile")
                .accessibilityIdentifier("together.crowd.author")
        } else {
            words.padding(Spacing.s2).accessibilityHidden(true)
        }
    }
}

extension MomentsViewerModel {
    /// The viewer holds still while the scene is open over it.
    var crowdOpen: Bool {
        MomentCrowdPrompt.shared.viewers.contains(ObjectIdentifier(self))
    }
}
