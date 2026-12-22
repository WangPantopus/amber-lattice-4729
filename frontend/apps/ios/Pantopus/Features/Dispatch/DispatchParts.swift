//
//  DispatchParts.swift
//  Pantopus
//
//  Pieces every "What do you need?" screen shares (Track A, Real-World Dispatch Stage 2): the panel the Wave C quote
//  sheets draw, the status pill, fact rows, location-free photos and a business's line. Every word that names a state
//  or an amount is the server's when it sends one; the app's own words are only a fallback for an older server.
//

import SwiftUI

/// The words and colour for a dispatch's state, when the server sent no words of its own.
enum DispatchStatusLook {
    private static let words: [String: String] = [
        "drafting": "Draft",
        "routing": "Asking for quotes",
        "offers_ready": "Quotes ready",
        "scheduled": "Scheduled",
        "changed": "Changed",
        "in_motion": "On the way",
        "reported_done": "Done? Confirm it",
        "confirmed": "Complete",
        "recorded": "Complete",
        "needs_attention": "Pantopus is looking into it",
        "unfilled": "No quotes this time",
        "cancelled": "Cancelled",
        "refunded": "Refunded"
    ]

    /// The business doing it reads a few of them its own way.
    private static let doerWords: [String: String] = [
        "offers_ready": "Booked, waiting for the deposit",
        "reported_done": "Waiting for the customer"
    ]

    /// People asked privately (a favor or paid help) are never "quotes".
    private static let peopleWords: [String: String] = [
        "routing": "Asking",
        "unfilled": "Nobody free this time"
    ]

    /// Something to sell, rent, lend or give (2C): up for offers, never "quotes".
    private static let itemWords: [String: String] = [
        "routing": "Up",
        "offers_ready": "Offers in",
        "unfilled": "Ended"
    ]

    static func words(_ status: String, role: String?, routeMode: String? = nil) -> String {
        if routeMode?.hasPrefix("item_") == true {
            if status == "reported_done" { return routeMode == "item_sale" || routeMode == "item_free" ? "Handed off" : "Returned" }
            if let own = itemWords[status] { return own }
        }
        if role == "fulfiller", let own = doerWords[status] { return own }
        if routeMode == "favor" || routeMode == "individual_paid", let own = peopleWords[status] { return own }
        return words[status] ?? "Request"
    }

    static func variant(_ status: String) -> StatusChipVariant {
        switch status {
        case "offers_ready", "reported_done", "changed": .warning
        case "scheduled", "in_motion": .info
        case "confirmed", "recorded": .success
        case "needs_attention": .error
        case "routing", "drafting": .business
        default: .neutral
        }
    }

    static func icon(_ status: String) -> PantopusIcon {
        switch status {
        case "offers_ready": .fileText
        case "scheduled", "changed": .calendarCheck
        case "in_motion": .truck
        case "reported_done": .checkCircle
        case "confirmed", "recorded": .check
        case "needs_attention": .lifeBuoy
        default: .wrench
        }
    }

    /// Closed for good: nothing more happens to it.
    static func isClosed(_ status: String) -> Bool {
        ["confirmed", "recorded", "unfilled", "cancelled", "refunded"].contains(status)
    }
}

/// A white panel with the Wave C sheets' border.
struct DispatchPanel<Content: View>: View {
    var identifier: String?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3, content: content)
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier(identifier ?? "")
    }
}

/// A small heading over a panel's part.
struct DispatchHeading: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Words the app says in passing: a calm line, never a board.
struct DispatchNote: View {
    let text: String
    var icon: PantopusIcon = .info
    var tint: Color = Theme.Color.appTextSecondary

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 15, strokeWidth: 2.2, color: tint)
                .padding(.top, 1)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

extension DispatchScopeDTO {
    /// `DispatchScopeRows` has something to say.
    var hasFacts: Bool {
        urgencyText != nil || preferredWindow?.shown != nil || homeFacts?.rows.isEmpty == false
    }
}

/// The job's allowed facts: the home's (never an address), its urgency and when it's wanted.
struct DispatchScopeRows: View {
    let scope: DispatchScopeDTO

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let urgency = scope.urgencyText { QuoteAmountRow(label: "How soon", text: urgency) }
            if let when = scope.preferredWindow?.shown { QuoteAmountRow(label: "When", text: when) }
            ForEach(scope.homeFacts?.rows ?? [], id: \.0) { row in
                QuoteAmountRow(label: row.0, text: row.1)
            }
        }
    }
}

/// Photos the server already stripped of their location, in a row to scroll; on a big screen in rows, so all are seen, and
/// each opens large.
struct DispatchPhotoStrip: View {
    let photos: [DispatchPhotoDTO]
    var size: CGFloat = 76
    /// On a big screen a tile is at least this wide.
    var wideSize: CGFloat = 92
    /// One row on a big screen too, where what is under it matters more.
    var isRow = false
    @State private var opened: DispatchOpenedPhoto?

    var body: some View {
        // A stack, which stays when the Duo is closed or opened under a photo that is open.
        VStack(spacing: Spacing.s0) {
            if WideLayout.isBigScreen, !isRow {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: wideSize), spacing: Spacing.s2)],
                    alignment: .leading,
                    spacing: Spacing.s2
                ) {
                    ForEach(photos) { photo in
                        DispatchPhotoButton(photo: photo, photos: photos, opened: $opened)
                            .aspectRatio(1, contentMode: .fit)
                    }
                }
                .accessibilityElement(children: .contain)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) {
                        ForEach(photos) { photo in
                            DispatchPhotoButton(photo: photo, photos: photos, opened: $opened)
                                .frame(width: size, height: size)
                        }
                    }
                }
            }
        }
        .accessibilityIdentifier("dispatch.photos")
        .opensDispatchPhotos(photos, opened: $opened)
    }
}

/// An item's photos on a big screen: the first one large, the others in a row under it.
struct DispatchLeadPhotos: View {
    let photos: [DispatchPhotoDTO]
    @State private var opened: DispatchOpenedPhoto?

    var body: some View {
        if let first = photos.first {
            VStack(spacing: Spacing.s2) {
                DispatchPhotoButton(photo: first, photos: photos, opened: $opened)
                    .aspectRatio(4 / 3, contentMode: .fit)
                if photos.count > 1 {
                    HStack(spacing: Spacing.s2) {
                        ForEach(photos.dropFirst()) { photo in
                            DispatchPhotoButton(photo: photo, photos: photos, opened: $opened)
                                .aspectRatio(1, contentMode: .fit)
                        }
                        // One alone takes half the row.
                        if photos.count == 2 { Color.clear.aspectRatio(1, contentMode: .fit) }
                    }
                }
            }
            .frame(maxWidth: 480)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("dispatch.photos")
            .opensDispatchPhotos(photos, opened: $opened)
        }
    }
}

/// The photo that was tapped.
private struct DispatchOpenedPhoto: Identifiable {
    let id: String
}

/// One of the photos: on a big screen a tap opens it large. A phone shows it as it is.
private struct DispatchPhotoButton: View {
    let photo: DispatchPhotoDTO
    let photos: [DispatchPhotoDTO]
    @Binding var opened: DispatchOpenedPhoto?

    var body: some View {
        if WideLayout.isBigScreen {
            Button { opened = DispatchOpenedPhoto(id: photo.id) } label: {
                DispatchPhotoTile(photo: photo)
                    .pointerLift(cornerRadius: Radii.md)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Photo \((photos.firstIndex(of: photo) ?? 0) + 1) of \(photos.count)")
            .accessibilityHint("Opens it large")
        } else {
            DispatchPhotoTile(photo: photo)
        }
    }
}

private extension View {
    /// The tapped photo over the whole window, with the others to page to. The viewer keeps none of them on the disk either.
    func opensDispatchPhotos(_ photos: [DispatchPhotoDTO], opened: Binding<DispatchOpenedPhoto?>) -> some View {
        fullScreenCover(item: opened) { tapped in
            let items = photos.compactMap { photo in
                URL(string: photo.url).map { PostMediaItem(id: photo.id, kind: .image, url: $0) }
            }
            MediaViewerView(items: items, startIndex: items.firstIndex { $0.id == tapped.id } ?? 0)
        }
    }
}

/// One photo, filling the frame it is given. Not kept on the phone's disk.
private struct DispatchPhotoTile: View {
    let photo: DispatchPhotoDTO

    var body: some View {
        Color.clear
            .overlay {
                CachedAsyncImage(url: URL(string: photo.url), keepsOnDisk: false) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Theme.Color.appSurfaceSunken
                }
                // What fills past the tile isn't there to tap: it would cover a button next to it.
                .allowsHitTesting(false)
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityLabel("Photo")
    }
}

/// A business's name with its licence mark, rating and distance, and what the person paid it before.
struct DispatchBusinessLine: View {
    let business: DispatchBusinessDTO
    var rating: Double?
    var reviewCount: Int?
    var licensed = false
    var distanceText: String?
    var paidBefore: String?

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.businessBg)
                .frame(width: 40, height: 40)
                .overlay {
                    if let logo = business.avatarUrl.flatMap(URL.init(string:)) {
                        CachedAsyncImage(url: logo) { image in
                            image.resizable().scaledToFill()
                        } placeholder: {
                            Icon(.building2, size: 18, color: Theme.Color.business)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    } else {
                        Icon(.building2, size: 18, color: Theme.Color.business)
                    }
                }
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(business.shownName)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if !facts.isEmpty {
                    Text(facts)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if licensed {
                    HStack(spacing: 4) {
                        Icon(.badgeCheck, size: 12, strokeWidth: 2.4, color: Theme.Color.success)
                        Text("Licensed")
                            .scaledFont(12, weight: .medium)
                            .foregroundStyle(Theme.Color.success)
                    }
                    .accessibilityElement(children: .combine)
                }
                if let paidBefore, !paidBefore.isEmpty {
                    Text(paidBefore)
                        .scaledFont(12.5, weight: .medium)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    /// "4.8★ (32) · about 2.5 mi"
    private var facts: String {
        var parts: [String] = []
        if let rating, rating > 0 {
            let count = reviewCount.map { " (\($0))" } ?? ""
            parts.append(String(format: "%.1f\u{2605}", rating) + count)
        }
        if let distanceText, !distanceText.isEmpty { parts.append(distanceText) }
        return parts.joined(separator: " \u{00B7} ")
    }
}

extension DispatchBusinessLine {
    init(candidate: DispatchCandidateDTO.Business, showsPaidBefore: Bool = true) {
        self.init(
            business: candidate.business,
            rating: candidate.rating,
            reviewCount: candidate.reviewCount,
            licensed: candidate.licenseVerified,
            distanceText: candidate.distanceText,
            paidBefore: showsPaidBefore ? candidate.paidBefore?.sentence : nil
        )
    }
}

/// A sheet's toast, at the bottom.
extension View {
    func dispatchToast(_ toast: Binding<ToastMessage?>) -> some View {
        overlay(alignment: .bottom) {
            if let message = toast.wrappedValue {
                ToastView(message: message)
                    .padding(.bottom, Spacing.s16)
                    .transition(.opacity)
                    .dismissToast(after: message, minimum: 3) { toast.wrappedValue = nil }
            }
        }
    }
}

extension AIAskTopic {
    /// A "What do you need?" request, for the person who asked: the model reads the job, the area, the status line and
    /// the arrived quotes, never the address, the access note or any invite's status (addendum `ta-ai` B).
    static func dispatch(id: String, title: String) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "dispatch", id: id),
            about: title,
            starters: ["Which quote fits best?", "What should I ask them before I pick?"]
        )
    }
}

extension Notification.Name {
    /// A business answered or passed on a quote request: its Quotes tab reads its invites again.
    static let dispatchInvitesChanged = Notification.Name("pantopus.dispatch.invitesChanged")
}
