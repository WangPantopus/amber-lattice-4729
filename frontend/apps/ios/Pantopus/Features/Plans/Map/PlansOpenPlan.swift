//
//  PlansOpenPlan.swift
//  Pantopus
//
//  The plan open in the column, for the map beside it (`PlansMapBeside`):
//  where its own header shows it (`PlanHeaderMap`), never closer than that.
//  A plan's link can open it before the map has anywhere to look (location
//  not allowed), and a plan outside the map's area or days has no pin of its
//  own there; the map then stands on it, or draws its pin, from this.
//

import CoreLocation
import SwiftUI

struct PlansOpenPlan {
    let id: String
    let kind: PlanKind
    let latitude: Double
    let longitude: Double
    /// The area around the point in meters, while the exact place isn't shown to this person.
    let areaRadius: CLLocationDistance?
    let look: PlanPinLook
    let title: String

    var point: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    /// Nil for an online plan, and for one with no point at all.
    init?(_ plan: PlanDetailDTO) {
        let card = plan.card
        let isHost = card.viewer?.isHost == true
        let isOver = card.state == .cancelled || card.state == .ended
        // As in the plan's header: once cancelled or over, a plan shows its area again to everyone but its host.
        let exact = isHost || !isOver ? plan.place?.coordinate : nil
        guard !card.isOnline, let point = exact ?? card.area.coordinate else { return nil }
        id = card.id
        kind = card.kind
        title = card.title
        latitude = point.latitude
        longitude = point.longitude
        let isWide = card.area.precision == "neighborhood" || card.kind == .playdate
        areaRadius = exact == nil && !card.isBusiness ? (isWide ? 500 : 250) : nil
        look = Self.look(of: card, isHost: isHost, isOver: isOver)
    }

    /// The pin the map draws for a selected plan (`PlansMapCanvas`).
    private static func look(of card: PlanCardDTO, isHost: Bool, isOver: Bool) -> PlanPinLook {
        let isIn = card.viewer?.isIn == true
        let status = card.viewer?.requestStatus
        let badge: PlanPinLook.Badge? = if isHost {
            .hosting
        } else if isIn {
            .going
        } else if status == .pending || status == .waitlisted {
            .waiting
        } else {
            nil
        }
        let isFull = card.isFull && !isIn && !isHost
        let tag = PlanFormat.pinTag(
            state: card.state,
            isFull: isFull,
            startsAt: card.startsAtDate,
            dayPart: card.dayPart,
            calendar: PlanFormat.calendar(for: card.timezone)
        )
        return PlanPinLook(
            kind: card.kind,
            tag: isOver ? nil : isHost ? "Your plan · \(tag)" : tag,
            isSelected: true,
            isFull: isFull,
            isLive: card.state == .live,
            badge: badge,
            isBusiness: card.isBusiness,
            isPrivate: card.isPrivate
        )
    }

    /// Near enough to you that one look can take in both: about 25 miles.
    static func isNear(_ point: CLLocationCoordinate2D, _ center: UserCoordinate) -> Bool {
        CLLocation(latitude: point.latitude, longitude: point.longitude)
            .distance(from: CLLocation(latitude: center.latitude, longitude: center.longitude)) < 40000
    }
}

/// In the map's place while there is nowhere to look: no location, no home, and no plan open that has a place. The map
/// itself would show the whole country.
struct PlansMapWaiting: View {
    /// The list beside it asks where to look.
    let isAsking: Bool

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.map, size: 30, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
                .accessibilityHidden(true)
            Text("Choose where to look, and the map opens here.")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, Spacing.s6)
        .opacity(isAsking ? 1 : 0)
        .accessibilityHidden(!isAsking)
        .centeredClearOfFold()
        .background(Theme.Color.appSurfaceSunken.ignoresSafeArea())
    }
}
