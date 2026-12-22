//
//  MomentsPostFullMap.swift
//  Pantopus
//
//  The Post sheet's small map, full screen (founder, 2026-11-24): a tap on
//  the map opens it over the Post screen, with the pin (or the area's circle)
//  where the Moment will show, on a map that pans, zooms and turns, so the
//  spot can be checked before posting. The place as others will read it sits
//  at the bottom, a button there brings the pin back to the middle, and the
//  back button at the top left returns to the Post screen just as it was.
//  On the Duo half folded, like a book or on a table, the pin stands in the
//  middle of one half, never on the fold.
//

import MapKit
import SwiftUI

struct MomentsPostFullMap: View {
    /// The place row's words: the name others will read, and "Exact" or "Area".
    struct Place: Equatable {
        let line: String
        let kind: String
        let atHome: Bool

        @MainActor
        init(model: MomentsComposerModel) {
            line = model.placeLine
            kind = MomentsPostSheet.placeKind(model)
            atHome = model.showsHomeNotice || model.skyAtHome
        }
    }

    let pin: CLLocationCoordinate2D
    let showArea: Bool
    var disc: (center: CLLocationCoordinate2D, radiusM: Double)?
    let me: MomentAuthorDTO?
    let place: Place
    @State private var position: MapCameraPosition
    /// How the Duo is held: as the Post screen read it, until this one reads its own.
    @State private var ownScreen: MomentsDuoScreen?
    @Environment(\.momentsDuoScreen) private var openerScreen
    @Environment(\.dismiss) private var dismiss

    private var duo: MomentsDuoScreen {
        ownScreen ?? openerScreen
    }

    init(
        pin: CLLocationCoordinate2D,
        showArea: Bool,
        disc: (center: CLLocationCoordinate2D, radiusM: Double)?,
        me: MomentAuthorDTO?,
        place: Place
    ) {
        self.pin = pin
        self.showArea = showArea
        self.disc = disc
        self.me = me
        self.place = place
        _position = State(initialValue: .region(
            MomentsPostMap.region(around: pin, showArea: showArea, disc: disc, height: Self.wholeHeight, wide: true)
        ))
    }

    var body: some View {
        // The map runs under the clock and the home indicator; the buttons and the place stay inside the safe area.
        ZStack {
            Map(position: $position) {
                MomentsPostMap.marks(pin: pin, showArea: showArea, disc: disc, me: me)
            }
            .mapStyle(.standard(pointsOfInterest: .all))
            .mapControls {
                MapCompass()
                MapScaleView()
            }
            // Half folded, the map runs on under the fold; what it frames stays in one half.
            .safeAreaPadding(duo.foldedMapMargins)
            .ignoresSafeArea()
            VStack(alignment: .leading, spacing: 0) {
                backButton
                    .padding(.leading, Spacing.s4)
                    .padding(.top, Spacing.s2)
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: Spacing.s3) {
                    recenterButton
                    placeCard
                }
                // A phone's width at the bottom of a big window, and beside the half-folded Duo's crease, not across it.
                .besideFold()
                .padBottomActionWidth()
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s3)
            }
        }
        .readsMomentsDuoScreen(Binding(get: { duo }, set: { ownScreen = $0 }))
        // In the middle of its half from the start; folded or opened out while the map is up, the pin goes to the middle
        // again, unless the person moved the map.
        .onChange(of: duo.foldedMapMargins, initial: true) { _, _ in
            if !position.positionedByUser { position = .region(home) }
        }
        .closesOnEscape("Back") { dismiss() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.post.fullMap")
    }

    /// Where the map opens, and where the recenter button brings it back to.
    private var home: MKCoordinateRegion {
        let margins = duo.foldedMapMargins
        let height = margins == EdgeInsets() ? Self.wholeHeight : duo.size.height - margins.bottom
        var region = MomentsPostMap.region(around: pin, showArea: showArea, disc: disc, height: height, wide: true)
        // An area is framed the same at any height, and a position equal to the one before moves no map: a difference
        // nobody can see, one for each place of the fold, makes it one to go to. None with no margins.
        let hair = 1 + (margins.leading + 2 * margins.trailing + 3 * margins.bottom) / 10_000_000
        region.span.latitudeDelta *= hair
        region.span.longitudeDelta *= hair
        return region
    }

    /// A whole screen's height, as the pin's place on the map counts it.
    private static let wholeHeight: CGFloat = 800

    private var backButton: some View {
        Button { dismiss() } label: {
            Icon(.chevronLeft, size: 22, strokeWidth: 2.4, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Circle().fill(Theme.Color.appSurface))
                .overlay(Circle().stroke(Theme.Color.appBorder, lineWidth: 1))
                .shadow(color: .black.opacity(0.16), radius: 6, x: 0, y: 3)
                .pointerLift(cornerRadius: Radii.pill)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .accessibilityHint("Returns to your post")
        .accessibilityIdentifier("moments.post.fullMap.back")
    }

    private var recenterButton: some View {
        Button {
            withAnimation(.smooth(duration: 0.4)) {
                position = .region(home)
            }
        } label: {
            Icon(.locateFixed, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Circle().fill(Theme.Color.appSurface))
                .overlay(Circle().stroke(Theme.Color.appBorder, lineWidth: 1))
                .shadow(color: .black.opacity(0.16), radius: 6, x: 0, y: 3)
                .pointerLift(cornerRadius: Radii.pill)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(showArea ? "Show the area" : "Show the pin")
        .accessibilityIdentifier("moments.post.fullMap.recenter")
    }

    /// The place row's words: where others will read this Moment is.
    private var placeCard: some View {
        HStack(spacing: Spacing.s2) {
            Icon(place.atHome ? .home : .mapPin, size: 18, strokeWidth: 2.2, color: Theme.Color.primaryTint)
            Text(place.line)
                .font(.system(size: 15.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(place.kind)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .shadow(color: .black.opacity(0.14), radius: 10, x: 0, y: 4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("moments.post.fullMap.place")
    }
}

private extension MomentsDuoScreen {
    /// Half folded, how far from the screen's edges a map that fills it keeps what it frames: in the larger half like a
    /// book, where `besideFold()` puts the controls too, and in the half that stands on a table. Nothing in any other pose.
    var foldedMapMargins: EdgeInsets {
        guard let fold else { return EdgeInsets() }
        switch pose {
        case .wide(book: true):
            let before = fold.minX - insets.leading
            let after = size.width - insets.trailing - fold.maxX
            return after > before
                ? EdgeInsets(top: 0, leading: fold.maxX, bottom: 0, trailing: 0)
                : EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: size.width - fold.minX)
        case .table:
            return EdgeInsets(top: 0, leading: 0, bottom: size.height - fold.minY, trailing: 0)
        case .phone, .closed, .wide, .upright:
            return EdgeInsets()
        }
    }
}
