//
//  PlaceSectionView.swift
//  Pantopus
//
//  Renders one PlaceIntelligence section envelope as the right card —
//  the port of `presentation.tsx` `renderSection`. block_density gets
//  the DensityCard; locked sections get a LockedCard routed by band;
//  everything else is a SectionCard driven by PlacePresentation.
//  Reused by the dashboard and the detail pages.
//

import SwiftUI

struct PlaceSectionView: View {
    let env: PlaceSectionEnvelope
    /// Tap-through to the section's group-detail page (omitted ⇒ no chevron).
    var onOpen: (() -> Void)?
    /// Band D → verify (T3 → T4).
    var onVerify: (() -> Void)?
    /// Band B/C → claim (T1 → T3).
    var onClaim: (() -> Void)?
    /// "Try again" on a section that failed to load: re-read the place.
    var onRetry: (() -> Void)?
    /// A re-read is in flight; a failed section shows loading until it lands.
    var retrying = false
    /// The viewer set this Home up and hasn't verified it: every lock is the verify step.
    var verifiesFirst = false
    /// The place's time zone: its clocks (sun times, the weather's time) read on it.
    var timeZone: TimeZone?
    /// Its own card surface; off for a row inside a glance group's surface.
    var chrome = true

    private var cardState: PlaceSectionCardState {
        let state = PlacePresentation.cardState(env)
        return retrying && state == .error ? .loading : state
    }

    private var lockHandler: (() -> Void)? {
        verifiesFirst || env.band == .d ? onVerify : onClaim
    }

    var body: some View {
        if env.id == .blockDensity {
            blockDensityCard
        } else if env.access == .locked {
            PlaceLockedCard(
                icon: PlacePresentation.config(for: env.id).icon,
                title: PlacePresentation.config(for: env.id).title,
                reason: PlacePresentation.lockReason(env),
                cta: PlacePresentation.lockCta(env.band, verifiesFirst: verifiesFirst),
                chrome: chrome,
                onTap: lockHandler
            )
        } else {
            sectionCard
        }
    }

    @ViewBuilder
    private var blockDensityCard: some View {
        if env.access == .locked {
            PlaceLockedCard(
                icon: .users,
                title: "Verified homes nearby",
                reason: PlacePresentation.lockReason(env),
                cta: PlacePresentation.lockCta(env.band, verifiesFirst: verifiesFirst),
                chrome: chrome,
                onTap: lockHandler
            )
        } else if let density = env.blockDensity,
                  env.status == .ready || env.status == .partial || env.status == .stale {
            PlaceDensityCard(bucket: density.bucket, label: density.label, ctaTitle: nil, chrome: chrome, onTap: onOpen)
        } else {
            PlaceSectionCard(
                icon: .users,
                title: "Verified homes nearby",
                state: cardState,
                caption: env.unavailableReason,
                onTap: onOpen,
                onRetry: onRetry,
                chrome: chrome
            )
        }
    }

    private var sectionCard: some View {
        let cfg = PlacePresentation.config(for: env.id)
        let state = cardState
        let isLive = state == .loaded || state == .stale
        let reading = isLive ? PlacePresentation.reading(for: env, timeZone: timeZone) : PlaceSectionReading()
        let wording = PlacePresentation.errorWording(for: env.id)
        return PlaceSectionCard(
            icon: cfg.icon,
            title: cfg.title,
            asOf: isLive ? PlacePresentation.asOf(for: env, timeZone: timeZone) : nil,
            state: state,
            value: reading.value,
            caption: state == .unavailable ? env.unavailableReason : reading.caption,
            chip: reading.chip,
            statusDot: reading.statusDot,
            actionLabel: nil,
            inline: cfg.inline,
            onTap: onOpen,
            onRetry: onRetry,
            errorTitle: wording.title,
            retryTitle: wording.retry,
            chrome: chrome
        )
    }
}
