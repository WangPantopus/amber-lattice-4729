//
//  PulseComposeViewModel+Preview.swift
//  Pantopus
//
//  What the preview beside the composer shows that isn't in the form: what other people read under the name, who gets to
//  see the post, and, for a post already saved, whose name it carries, its pictures, the post it quotes and what people
//  did with it. An edit sends none of that and the server keeps it all.
//

import Foundation

/// The parts of the post on the preview's card that don't come from the fields.
struct PulseComposePostFacts: Hashable {
    /// The saved post's author, as other people see them; nil for the person writing (`publicProfile`).
    var authorName: String?
    var authorPhoto: URL?
    /// When it was posted (ISO 8601); nil for a post that goes out now.
    var postedAt: String?
    /// "Photo taken here" or "Visitor", as the feed marks a post for other people.
    var note: String?
    /// The place other people read on it.
    var place: String?
    /// The pictures, videos and files the saved post already has. New ones go after them.
    var media: [PostMediaItem] = []
    var quoted: PulseQuotedPost?
    /// Who gets to see it; nil when the app has no words for that.
    var reach: PulseComposeReach?
    /// What the saved post is: the form has no name of its own for some kinds, such as `general`.
    var postKind: ReinventedPostKind?
    /// What people did with the saved post so far; nil and none on a new one.
    var reaction: PulseReaction?
    var commentCount = 0
    var isSolved = false

    /// A house number and then a word ("4014 Tacoma Court"), as the server reads a street line: nobody else gets to see
    /// one (`placeLabelForOthers`, `backend/services/feedService.js`).
    static func isStreetLine(_ label: String) -> Bool {
        label.range(of: #"^\s*\d+[A-Za-z]?(-\d+)?\s+\S"#, options: .regularExpression) != nil
    }
}

/// Who gets to see the post, for the line over the card: the last thing to check before it goes out. The server decides
/// it (`canReadPost` and `isPubliclyShareable`, `backend/services/pulse/readAccess.js`).
struct PulseComposeReach: Hashable {
    let icon: PantopusIcon
    /// "People near Camas, WA", "Your connections".
    let who: String
    /// What the map gives away of the place, where else the post stands and who can open it.
    let detail: String

    static let connections = PulseComposeReach(icon: .link, who: "Your connections", detail: "Only they can open it.")
    static let household = PulseComposeReach(icon: .home, who: "Your household", detail: "Only they can open it.")
    static let onlyYou = PulseComposeReach(icon: .lock, who: "Only you", detail: "Nobody else can open it.")

    /// The people around the post's place, as Pulse lists it to them. A place without a name (the phone's coordinates) is
    /// "nearby". `isOnProfile`: it stands on its author's profile too, for anyone signed in (`GET /api/posts/user/:userId`).
    static func nearby(_ place: String?, map: String? = nil, isOnProfile: Bool, opensByLink: Bool) -> Self {
        let named = place.flatMap { $0.contains(where: \.isLetter) ? $0 : nil }
        let opens = switch (isOnProfile, opensByLink) {
        case (true, true): "It's on your profile too, and anyone with the link can open it."
        case (true, false): "It's on your profile too, and people on Pantopus can open it."
        case (false, true): "Anyone with the link can open it."
        case (false, false): "People on Pantopus can open it."
        }
        return PulseComposeReach(
            icon: .users,
            who: named.map { "People near \($0)" } ?? "People nearby",
            detail: [map, opens].compactMap(\.self).joined(separator: " ")
        )
    }
}

extension PulseComposeReach {
    /// The audiences the server lists to the people around a post's place (`distribution_targets`, `POST /api/posts`).
    private static let aroundPlace: Set<String> = ["nearby", "neighborhood", "saved_place", "target_area"]

    /// A saved post's own, fixed when it went out. Nil where its stored fields don't agree on one answer ("Followers" from
    /// before, which opens for anyone signed in), or name people this line has no words for: a Beacon's members, verified
    /// homes, the whole country.
    init?(saved post: PostDetailDTO, place: String?) {
        switch (post.audience, post.visibility) {
        case ("household", _): self = .household
        case _ where post.readScope != nil && post.readScope != "public": return nil
        case (_, "private") where post.readScope == nil: self = .onlyYou
        case ("connections", _), ("network", _), (nil, "connections"):
            guard post.allowExternalShare != true else { return nil }
            self = .connections
        case let (audience, visibility):
            guard audience.map(Self.aroundPlace.contains) ?? true,
                  PostShareAudience.isOpen(readScope: post.readScope, visibility: visibility, audience: audience)
            else { return nil }
            self = .nearby(
                place,
                // A post written for a business is on the business's page, never on its writer's.
                isOnProfile: !post.madeUpName && post.creator?.identityType != "business" && post.showOnProfile != false,
                opensByLink: !post.madeUpName && post.allowExternalShare != false
            )
        }
    }
}

extension PulseComposePostFacts {
    /// A post opened for editing. Its author's own copy names the place in full; the others read a Home post's city and
    /// never a street address.
    @MainActor
    init(saved post: PostDetailDTO) {
        authorName = post.creator?.displayName
        authorPhoto = post.creator?.profilePictureURL.flatMap(URL.init(string:))
        postedAt = post.createdAt
        var postKind = ReinventedPostKind(post)
        postKind.isSolved = post.state == "solved" || post.resolution == "answered"
        self.postKind = postKind
        // A post under a made-up name says neither.
        if !post.madeUpName {
            note = PostPhotoMark.label(basis: post.locationBasis, takenAt: post.photoTakenAt) ?? (post.isVisitorPost ? "Visitor" : nil)
        }
        let label = [post.home?.city, post.locationName].compactMap(\.self).first { !$0.isEmpty }
        place = label.flatMap { Self.isStreetLine($0) ? nil : $0 }
        reach = PulseComposeReach(saved: post, place: place)
        media = PostMediaItem.items(
            urls: post.mediaURLs,
            types: post.mediaTypes,
            thumbnails: post.mediaThumbnails,
            liveURLs: post.mediaLiveURLs
        )
        quoted = PulseQuotedPost(post.quotedPost)
        let kind = PostReactionKind(postType: post.postType)
        var reaction = kind == .going ? PulseReaction(kind: kind, likeCount: post.likeCount) : PulseReaction(emoji: post.emojiReactions)
        if kind == .emoji { reaction.signals = PulseReinventedFlags.postSignals(post) }
        self.reaction = reaction
        commentCount = post.commentCount
        isSolved = post.state == "solved"
    }
}

extension PulseComposeViewModel {
    /// What the card shows beside the form's words: the saved post's own, or what `request` would put on a new one.
    func previewFacts(for request: PostCreateRequest) -> PulseComposePostFacts {
        if let savedPost { return savedPost }
        let place = placeForOthers(on: request)
        let photo = photoTakenAtPlace(for: request)
        return PulseComposePostFacts(
            note: noteForOthers(on: request, photo: photo),
            place: place,
            quoted: contentState.quoted,
            reach: reachForOthers(on: request, place: place, map: mapWords(for: request, photo: photo))
        )
    }

    /// Who the post goes to.
    private func reachForOthers(on request: PostCreateRequest, place: String?, map: String?) -> PulseComposeReach? {
        guard request.audience == "nearby" else { return .connections }
        // "Followers", on the older one-screen composer: the server has no such people any more.
        guard request.visibility != "followers" else { return nil }
        return .nearby(
            place,
            map: map,
            isOnProfile: request.postAs != "pen_name" && !isForBusiness(request) && request.showOnProfile != false,
            opensByLink: request.postAs != "pen_name"
                && PostShareAudience.isOpen(readScope: nil, visibility: request.visibility, audience: request.audience)
        )
    }

    /// Written for a business, whose page it is on: its writer's profile never lists it (`GET /api/posts/user/:userId`).
    private func isForBusiness(_ request: PostCreateRequest) -> Bool {
        businessAuthorId != nil || request.postAs == "business"
    }

    /// What the map gives away of the place, said only where the server is sure to keep to it. It shows the exact place
    /// only when a photo or video was taken there; everyone else's copy of any other post has the area
    /// (`postPrecisionForOthers`, `backend/services/feedService.js`). With the Sky off for the person, a photo taken there
    /// can still become what lets the post in when it goes out (begun on the spot, sent from the road): then the map shows
    /// exactly where it was taken, so nothing is said.
    private func mapWords(for request: PostCreateRequest, photo: PulseComposePhoto?) -> String? {
        let area = "The map shows the area, not the exact spot."
        // A Heads up is about an area: its photo is marked, and its place stays approximate.
        guard request.postAs == "personal", request.postType != "alert" else { return area }
        if photo != nil { return "The map shows the exact place." }
        let mayStillPin = skyArea == nil && (eligibilityBasis == nil || eligibilityBasis == "gps")
        if mayStillPin, nearestPhotoTakenThere(for: request) != nil { return nil }
        return area
    }

    /// The place other people read on the post, by the server's rule (`placeLabelForOthers`): the one the person picked,
    /// else the one it is posted to. A Home post says its home's city, a post under a made-up name its area's town, and
    /// a street address gives way to its area.
    private func placeForOthers(on request: PostCreateRequest) -> String? {
        let label = switch request.postAs {
        case "pen_name": skyArea ?? postingTarget?.displayLabel
        case "home": postingTarget?.displayLabel
        default: request.locationName
        }
        guard let label, !label.isEmpty else { return nil }
        if PulseComposePostFacts.isStreetLine(label) { return skyArea }
        // A home's label is "Camas, WA".
        return request.postAs == "home" ? String(label.prefix { $0 != "," }) : label
    }

    /// "Photo taken here" for the photo that places the post, or "Visitor", as the feed marks a post for other people. A
    /// post under a made-up name says neither.
    private func noteForOthers(on request: PostCreateRequest, photo: PulseComposePhoto?) -> String? {
        guard request.postAs != "pen_name" else { return nil }
        if let photo { return PostPhotoMark.label(takenAt: photo.capturedAt) }
        return isVisitorPost ? "Visitor" : nil
    }

    /// The attachment that marks the post "Photo taken here", by the server's rule (`backend/routes/posts.js`, "A photo
    /// or video taken at the place"): on a person's own post, the nearest one taken there, when the place is tagged or
    /// the photo is what lets the post in. A post that floats over its area (the Sky) says nothing about its photos.
    private func photoTakenAtPlace(for request: PostCreateRequest) -> PulseComposePhoto? {
        guard request.postAs == "personal" else { return nil }
        if skyArea != nil {
            guard skyPinnedAt != nil, request.postType != "alert" else { return nil }
        } else {
            guard selectedPlaceTag?.placeId != nil || eligibilityBasis == "photo" else { return nil }
        }
        return nearestPhotoTakenThere(for: request)
    }

    /// The nearest of the draft's photos and videos taken at the post's place, by the server's rule (`mediaCaptureNear`).
    private func nearestPhotoTakenThere(for request: PostCreateRequest) -> PulseComposePhoto? {
        guard let place = eligibilityPoint() else { return nil }
        // A Heads up and a Lost & Found post count only what was taken in the last two days.
        let isRecentOnly = request.postType == "alert" || request.postType == "lost_found"
        let there = photos.compactMap { photo -> (photo: PulseComposePhoto, meters: Double)? in
            guard let latitude = photo.capturedLatitude, let longitude = photo.capturedLongitude else { return nil }
            if isRecentOnly {
                guard let taken = photo.capturedAt, Date().timeIntervalSince(taken) <= 48 * 3600 else { return nil }
            }
            let meters = SkyPlaceKind.meters(latitude, longitude, place.latitude, place.longitude)
            return meters <= SkyPlaceKind.takenThereMeters ? (photo, meters) : nil
        }
        return there.min { $0.meters < $1.meters }?.photo
    }
}
