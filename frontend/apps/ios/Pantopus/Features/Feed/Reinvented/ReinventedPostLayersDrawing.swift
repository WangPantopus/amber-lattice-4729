//
//  ReinventedPostLayersDrawing.swift
//  Pantopus
//
//  Where a post shows what its author placed with the Studio's tools ("Pulse, reinvented"; founder, 2026-11-29): a
//  stamp, playable items, dots. They belong to the post's FIRST picture, a photo, and are drawn where that photo shows
//  whole, by the Moment viewer's own layers (`MomentLayersOverlay`): the post is read as those layers read a Moment
//  (its id, its author, its items), from `GET /api/reinvented/play/:id`. No other picture of the post carries them.
//
//  - The grid of pictures (the new Pulse's list card, and today's post screen opened while the switch is on) keeps
//    today's tiles, cut to fit, and its first tile carries a small mark. A tap on that tile opens today's full-screen
//    viewer, as today, and there the first photo shows with what is on it.
//  - On a wide screen the new Pulse opens a post in its window: the first photo shows whole there, with them on it.
//
//  Only while `pulse_reinvented` is on for the person looking; off, nothing here is asked for or drawn, and the grid,
//  the viewer and the post screen are today's. The apps in the stores draw none of it, as before.
//

import Observation
import SwiftUI

/// The post a grid of pictures belongs to, set while the switch is on by the new Pulse's list and today's post screen:
/// the grid marks its first tile when something is placed on that photo, and its viewer draws it there.
struct PostMediaCover: Hashable {
    let postId: String
    let authorId: String
    /// The list already knows something is placed (its item says so); false: the grid asks.
    var placed = false
}

extension EnvironmentValues {
    /// Nil everywhere but under the new Pulse's list and today's post screen while the switch is on: today's grid.
    @Entry var postMediaCover: PostMediaCover?
}

/// Today's post screen hands its post to its grid while the switch is on; off, nothing is set and the screen is today's.
struct ReinventedPostScreenCover: ViewModifier {
    let post: PostDetailDTO
    @State private var flags = PulseReinventedFlags.shared

    func body(content: Content) -> some View {
        content.environment(\.postMediaCover, flags.isOn ? PostMediaCover(postId: post.id, authorId: post.userId) : nil)
    }
}

/// The small mark on a post's first tile: something is placed on that photo.
struct ReinventedPostCoverMark: View {
    var body: some View {
        Icon(.sparkles, size: 14, strokeWidth: 2.2, color: .white)
            .frame(width: 26, height: 26)
            .background(Circle().fill(Color.black.opacity(0.62)))
            .padding(Spacing.s2)
            .allowsHitTesting(false)
            .accessibilityElement()
            .accessibilityLabel("Something is placed on this photo. Open the post to see it.")
            .accessibilityIdentifier("reinventedPulse.coverMark")
    }
}

/// Whether a list post carries anything placed in the Studio (its `stamps`, `play` or `dots`, sent only while the
/// switch is on). Read from the list item's own `post`, beside today's `FeedPostDTO`.
struct ReinventedPostPlacedDTO: Decodable, Hashable {
    let any: Bool

    private enum Keys: String, CodingKey {
        case stamps, play, dots
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let count: (Keys) -> Int = { key in (try? c.decodeIfPresent([JSONValue].self, forKey: key))?.count ?? 0 }
        any = count(.stamps) + count(.play) + count(.dots) > 0
    }
}

/// What is placed on each post opened in a window, read once per post and kept for the run.
@Observable
@MainActor
final class ReinventedPostLayersStore {
    static let shared = ReinventedPostLayersStore()

    /// A post as the Moment viewer's layers read a Moment; nil while unread, and for a post with nothing placed.
    private(set) var shims: [String: MomentDTO] = [:]
    @ObservationIgnored private var asked: Set<String> = []

    func shim(for postId: String) -> MomentDTO? {
        shims[postId]
    }

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next. Each post is
    /// kept as that account read it, its own answers among them.
    func signedOut() {
        shims = [:]
        asked = []
    }

    /// Reads the post's layers: `again` reads them even when read already (a window or a viewer opening, so answers
    /// given elsewhere show); otherwise once per post for the run (a grid deciding its mark).
    func read(postId: String, authorId: String, again: Bool = true) async {
        guard PulseReinventedFlags.shared.isOn, again || !asked.contains(postId) else { return }
        asked.insert(postId)
        guard let data = try? await APIClient.shared.requestData(StudioPlayEndpoints.items(postId: postId)),
              var answer = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        else {
            // Not answered: asked again the next time. Kept as asked, one read that failed left the post's page
            // without its mark, and so without what is placed on its photo, until the app was started again.
            asked.remove(postId)
            return
        }
        let placed = ["stamps", "play", "dots"].contains { !((answer[$0] as? [Any]) ?? []).isEmpty }
        guard placed else {
            shims[postId] = nil
            return
        }
        answer["id"] = postId
        answer["author"] = ["id": authorId]
        answer["kind"] = "photo"
        guard let shaped = try? JSONSerialization.data(withJSONObject: answer),
              let moment = try? JSONDecoder().decode(MomentDTO.self, from: shaped)
        else { return }
        shims[postId] = moment
    }
}

/// Over the post's first photo where it shows whole (the overlay is the fitted photo's own frame): what was placed on it.
struct ReinventedPostLayersOverlay: View {
    let postId: String
    let authorId: String
    @State private var flags = PulseReinventedFlags.shared
    private let store = ReinventedPostLayersStore.shared

    var body: some View {
        Group {
            if flags.isOn, let moment = store.shim(for: postId) {
                MomentLayersOverlay(moment: moment, picture: nil, onPost: true)
            } else {
                Color.clear.allowsHitTesting(false)
            }
        }
        .task(id: postId) { await store.read(postId: postId, authorId: authorId) }
        // A dot's card left open goes with the picture: the next time it shows, it opens closed.
        .onDisappear {
            if MomentDotPrompt.shared.open?.momentId == postId { MomentDotPrompt.shared.open = nil }
        }
    }
}
