//
//  PulseComposeViewModel+Preview.swift
//  Pantopus
//
//  What the preview beside the composer shows that isn't in the form: what other people read under the name, and, for a
//  post already saved, whose name it carries, its pictures, the post it quotes and what people did with it. An edit
//  sends none of that and the server keeps it all.
//

import Foundation

/// The parts of the post on the preview's card that don't come from the fields.
struct PulseComposePostFacts: Hashable {
    /// The saved post's author, as other people see them; nil for the person writing (`publicProfile`).
    var authorName: String?
    var authorPhoto: URL?
    /// When it was posted (ISO 8601); nil for a post that goes out now.
    var postedAt: String?
    /// "Photo taken here" or "Visitor". A saved post's own page doesn't say which, so an edit's card has neither.
    var note: String?
    /// The place other people read on it.
    var place: String?
    /// The pictures, videos and files the saved post already has. New ones go after them.
    var media: [PostMediaItem] = []
    var quoted: PulseQuotedPost?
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

extension PulseComposePostFacts {
    /// A post opened for editing. Its author's own copy names the place in full; the others read a Home post's city and
    /// never a street address.
    @MainActor
    init(saved post: PostDetailDTO) {
        authorName = post.creator?.displayName
        authorPhoto = post.creator?.profilePictureURL.flatMap(URL.init(string:))
        postedAt = post.createdAt
        let label = [post.home?.city, post.locationName].compactMap(\.self).first { !$0.isEmpty }
        place = label.flatMap { Self.isStreetLine($0) ? nil : $0 }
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
        savedPost ?? PulseComposePostFacts(
            note: noteForOthers(on: request),
            place: placeForOthers(on: request),
            quoted: contentState.quoted
        )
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

    /// "Photo taken here", with the day once that is more than a week ago (`FeedPostDTO.photoProvenanceLabel`), or
    /// "Visitor", as the feed marks a post for other people. A post under a made-up name says neither.
    private func noteForOthers(on request: PostCreateRequest) -> String? {
        guard request.postAs != "pen_name" else { return nil }
        guard let photo = photoTakenAtPlace(for: request) else { return isVisitorPost ? "Visitor" : nil }
        guard let taken = photo.capturedAt, Date().timeIntervalSince(taken) > 7 * 86400 else { return "Photo taken here" }
        let month = Date.FormatStyle.dateTime.month(.abbreviated)
        let isThisYear = Calendar.current.isDate(taken, equalTo: Date(), toGranularity: .year)
        return "Photo taken here " + (isThisYear ? "on \(taken.formatted(month.day()))" : "in \(taken.formatted(month.year()))")
    }

    /// The attachment that marks the post "Photo taken here", by the server's rule (`backend/routes/posts.js`, "A photo
    /// or video taken at the place"): on a person's own post, the nearest one taken there, when the place is tagged or
    /// the photo is what lets the post in. A post that floats over its area (the Sky) says nothing about its photos.
    private func photoTakenAtPlace(for request: PostCreateRequest) -> PulseComposePhoto? {
        guard request.postAs == "personal", let place = eligibilityPoint() else { return nil }
        if skyArea != nil {
            guard skyPinnedAt != nil, request.postType != "alert" else { return nil }
        } else {
            guard selectedPlaceTag?.placeId != nil || eligibilityBasis == "photo" else { return nil }
        }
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
