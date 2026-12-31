//
//  ReinventedAliveStrip.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1, Alive right now (PHASE-1 §2 piece 6; CONTRACT 6c): over the list, a strip of live
//  previews — Moments live from here with their weather, plans starting soon, and compact rings for people you know.
//  When only person rings are present the strip collapses to a sleek compact avatar row instead of hollow tall cards;
//  when mixed with tall live/plan cards, a person ring with a preview draws its preview thumbnail behind the avatar.
//  A Moment of your own that shares later waits here too, with its time and Delete. Nothing is drawn when the strip
//  is empty.
//

import CoreLocation
import Observation
import SwiftUI

@Observable
@MainActor
final class ReinventedStripModel {
    private(set) var strip: ReinventedStripResponse?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func read() async {
        let here = DeviceLocationProvider.shared.lastKnown()
        let endpoint = ReinventedEndpoints.strip(at: here.map { ($0.latitude, $0.longitude) })
        guard let response = try? await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true),
              !Task.isCancelled,
              (200..<300).contains(response.response.statusCode) else { return }
        // An answer that can't be read leaves the last strip where it is.
        let data = response.data
        let read = await Task.detached(priority: .userInitiated) {
            try? JSONDecoder().decode(ReinventedStripResponse.self, from: data)
        }.value
        guard !Task.isCancelled, let read else { return }
        strip = read
        if let scheduled = read.scheduled { MomentsScheduled.shared.moments = scheduled }
    }
}

struct ReinventedAliveStrip: View {
    let strip: ReinventedStripResponse
    let onOpenMoment: (MomentDTO) -> Void
    let onOpenRing: (MomentRingDTO) -> Void

    private var hasTallCards: Bool {
        !strip.liveHere.isEmpty || !strip.plansSoon.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Alive right now")
                .pulseFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s4)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: hasTallCards ? Spacing.s2 : Spacing.s3) {
                    // Your own that share later: they say when, and can be deleted before.
                    if MomentsScheduled.shared.waiting { MomentsScheduledCells() }
                    ForEach(strip.liveHere) { live in liveTile(live.moment) }
                    ForEach(strip.plansSoon) { plan in planTile(plan) }
                    ForEach(strip.people) { ring in
                        if hasTallCards {
                            personCard(ring)
                        } else {
                            personRing(ring)
                        }
                    }
                }
                .padding(.horizontal, Spacing.s4)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.alive")
    }

    private func tile(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .frame(width: 98, height: 136)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .pointerLift(cornerRadius: 16)
    }

    private func liveTile(_ moment: MomentDTO) -> some View {
        Button { onOpenMoment(moment) } label: {
            tile {
                ZStack(alignment: .bottomLeading) {
                    ReinventedTileImage(url: moment.kind == .video ? moment.poster ?? moment.media : moment.media)
                        .frame(width: 98, height: 136)
                    LinearGradient(
                        colors: [.clear, Color.black.opacity(0.72)],
                        startPoint: .center,
                        endPoint: .bottom
                    )
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            MomentsLiveSign(size: 10, color: MomentsPalette.live)
                            Text("Live")
                                .pulseFont(11, weight: .bold)
                        }
                        if let weather = moment.live.weather {
                            Text(weather.text)
                                .pulseFont(11, weight: .semibold)
                                .lineLimit(1)
                        } else {
                            Text(moment.author.shortName)
                                .pulseFont(11.5, weight: .semibold)
                                .lineLimit(1)
                        }
                    }
                    .foregroundStyle(.white)
                    .padding(Spacing.s2)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(moment.author.shortName)'s Moment, live from here")
        .accessibilityIdentifier("reinventedPulse.alive.moment.\(moment.id)")
    }

    private func planTile(_ plan: PlanPinDTO) -> some View {
        Button { DeepLinkRouter.shared.handle(path: "/plans/\(plan.id)") } label: {
            tile {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Icon(.calendarCheck, size: 18, strokeWidth: 2.2, color: .white)
                    Text(plan.state == .live ? "Happening now" : "Starting soon")
                        .pulseFont(11, weight: .bold)
                        .foregroundStyle(.white.opacity(0.85))
                    Text(plan.title)
                        .pulseFont(13, weight: .bold)
                        .foregroundStyle(.white)
                        .lineLimit(4)
                    Spacer(minLength: 0)
                }
                .padding(Spacing.s2)
                .frame(width: 98, height: 136, alignment: .topLeading)
                .background(Theme.Color.primarySolid)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(plan.state == .live ? "Plan happening now" : "Plan starting soon"): \(plan.title)")
        .accessibilityIdentifier("reinventedPulse.alive.plan.\(plan.id)")
    }

    /// Compact circular Story ring: used when the strip only holds people, eliminating dead vertical space.
    private func personRing(_ ring: MomentRingDTO) -> some View {
        Button { onOpenRing(ring) } label: {
            VStack(spacing: 6) {
                MomentRingFace(ring: ring)
                Text(ring.mine ? "You" : ring.author.shortName)
                    .pulseFont(12, weight: .semibold)
                    .foregroundStyle(ring.isNew || ring.mine ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .lineLimit(1)
                    .frame(maxWidth: 66)
            }
            .frame(width: 68)
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(ring.author.shortName)'s Moments")
        .accessibilityIdentifier("reinventedPulse.alive.person.\(ring.id)")
    }

    /// Mixed strip with tall live/plan cards: fills the card with the person's preview thumbnail when available.
    private func personCard(_ ring: MomentRingDTO) -> some View {
        Button { onOpenRing(ring) } label: {
            if let preview = ring.preview, preview.canShow {
                tile {
                    ZStack(alignment: .bottomLeading) {
                        if preview.kind == .text {
                            let colors = MomentsPalette.card(preview.background)
                            LinearGradient(colors: [colors.top, colors.bottom], startPoint: .top, endPoint: .bottom)
                        } else {
                            ReinventedTileImage(url: preview.thumbURL)
                                .frame(width: 98, height: 136)
                        }
                        LinearGradient(
                            colors: [.clear, Color.black.opacity(0.7)],
                            startPoint: .center,
                            endPoint: .bottom
                        )
                        HStack(spacing: 5) {
                            MomentAvatar(author: ring.author, size: 22)
                                .padding(1.5)
                                .overlay { MomentRingStroke(seen: ring.ringSeen, lineWidth: 1.5) }
                            Text(ring.mine ? "You" : ring.author.shortName)
                                .pulseFont(11.5, weight: .bold)
                                .foregroundStyle(.white)
                                .lineLimit(1)
                        }
                        .padding(Spacing.s2)
                    }
                }
            } else {
                personRing(ring)
                    .frame(height: 136)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(ring.author.shortName)'s Moments")
        .accessibilityIdentifier("reinventedPulse.alive.person.\(ring.id)")
    }
}
