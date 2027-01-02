//
//  PlaceVerifyResultViews.swift
//  Pantopus
//
//  B3 and B4 with FASTVERIFY's words (drawings V4 and F1): "You're verified"
//  after a fast check, with what opens now and what still needs the mailed
//  code, and "We couldn't match that number" with the other ways. Shown by
//  the fast-check screens in place of their form.
//

import SwiftUI

/// The fast check that passed, as B3 says it.
enum FastCheckKind: String {
    case phone, location, bill
    /// VERIFY2: Stripe's ID check.
    case id

    @MainActor var matchSentence: (lead: String, tail: String) {
        switch self {
        case .phone: ("Your phone number matches ", ".")
        case .location: ("Your \(DeviceWords.plainName) was at ", ".")
        case .bill: ("Your bill matches ", ".")
        case .id: ("Your ID shows ", ".")
        }
    }
}

// MARK: - B3, verified by a fast check

struct FastCheckVerifiedView: View {
    let kind: FastCheckKind
    let address: String
    /// "What others near you pay in rent" is for renters only.
    let isRenter: Bool
    /// VERIFY2: a location mark is checked once more, at night.
    var waitsForNight = false
    let onMailCode: (() -> Void)?
    let onGoToPlace: () -> Void

    @Environment(\.verifiedLeadsBack) private var verifiedLeadsBack

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                // What happened on the left, what opens now and what still needs mail on the right where two columns fit
                // (each on its own side of the Duo's fold); one column in this order everywhere else.
                WideColumns {
                    VStack(spacing: Spacing.s5) {
                        seal
                        VStack(spacing: Spacing.s2) {
                            Text("You're verified")
                                .scaledFont(28, weight: .bold)
                                .foregroundStyle(Theme.Color.appText)
                                .multilineTextAlignment(.center)
                                .accessibilityAddTraits(.isHeader)
                            let sentence = kind.matchSentence
                            (Text(sentence.lead) + Text(address).bold() + Text(sentence.tail))
                                .scaledFont(16)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .multilineTextAlignment(.center)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .placeColumn(.leading, order: 0)
                    if waitsForNight {
                        FastCheckNote(
                            icon: .moon,
                            text: HomeVerifyWords.nightReading + " " + HomeVerifyWords.nightReadingLapse,
                            ink: Theme.Color.primaryInkStrong
                        )
                        .accessibilityIdentifier("fastCheck.nightNote")
                        .placeSection(.leading, order: 1, gapAbove: Spacing.s5)
                    }
                    openNow.placeSection(.trailing, order: 2, gapAbove: Spacing.s5)
                    needsMail.placeSection(.trailing, order: 3, gapAbove: Spacing.s5)
                }
                .placeWideSections()
                .padding(.top, Spacing.s10)
                .padding(.bottom, Spacing.s5)
            }
            FastCheckDock {
                PrimaryButton(title: verifiedLeadsBack ? "Go back" : "Go to your Place") { onGoToPlace() }
                    .accessibilityIdentifier("fastCheck.goToPlace")
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("fastCheck.verified")
    }

    private var seal: some View {
        ZStack {
            Circle().fill(Theme.Color.successBg).frame(width: 76, height: 76)
            Icon(.badgeCheck, size: 34, strokeWidth: 2, color: Theme.Color.success)
        }
        .accessibilityHidden(true)
    }

    private var openNow: some View {
        FastCheckCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Open now", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                checkRow("Message homes near you")
                checkRow("The Verified mark on your home and profile")
                checkRow("Your home's details from the county record")
                if isRenter { checkRow("What others near you pay in rent") }
            }
        }
    }

    private func checkRow(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Icon(.check, size: 15, strokeWidth: 2.5, color: Theme.Color.success)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var needsMail: some View {
        FastCheckCard {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Needs a mailed code", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.lock, size: 16, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Residency letters and home Mail")
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appText)
                        Text(onMailCode == nil ? "Mail verification is currently unavailable." :
                            "Ask for the postcard whenever you need them.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let onMailCode {
                    PlaceTextButton(title: "Mail me a code", minHeight: 44, action: onMailCode)
                        .accessibilityIdentifier("fastCheck.mailCode")
                }
            }
        }
    }
}

// MARK: - B4, the phone number didn't match

struct PhoneCheckNoMatchView: View {
    let address: String
    let number: String
    let rows: [PlaceVerifySheet.FastRow]
    let onStart: (PlaceVerifyMethod) -> Void
    let onNotNow: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                if rows.isEmpty {
                    // Nothing else to offer: the note alone, as before. Half folded like a book, the iPhone Duo's
                    // larger page, not across the fold.
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        explanation
                        nothingChanged
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s5)
                    .readableColumnBesideFold()
                } else {
                    // What happened on the left, the other ways and "Nothing changed" beside it on an iPad window that
                    // holds two columns; one column in this order everywhere else.
                    WideColumns {
                        explanation.placeColumn(.leading, order: 0)
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            Text("Try another way", style: .overline)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            FastCheckRowList(rows: rows, onStart: onStart)
                        }
                        .placeSection(.trailing, order: 1)
                        nothingChanged.placeSection(.trailing, order: 2)
                    }
                    .placeWideSections()
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s5)
                }
            }
            FastCheckDock {
                Button(action: onNotNow) {
                    Text("Not now")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("fastCheck.notNow")
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("fastCheck.noMatch")
    }

    private var explanation: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Text("We couldn't match that number")
                .scaledFont(28, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            (Text("The phone company's records don't show ") + Text(address).bold()
                + Text(" for \(number). That's common with family plans, prepaid phones and a recent move."))
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var nothingChanged: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.info, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text("Nothing changed. Your home tools still work.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// VERIFY2, any check: it didn't match, nothing changed, and the ways left.
struct HomeCheckNoMatchView: View {
    let rows: [PlaceVerifySheet.FastRow]
    let onStart: (PlaceVerifyMethod) -> Void
    let onNotNow: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                // What happened on the left and the ways left beside it where two columns fit; one column elsewhere.
                WideColumns {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Text(HomeVerifyWords.noMatchTitle)
                            .scaledFont(28, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        Text(HomeVerifyWords.noMatchText)
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .placeColumn(.leading, order: 0)
                    if !rows.isEmpty {
                        FastCheckRowList(rows: rows, onStart: onStart)
                            .placeSection(.trailing, order: 1, gapAbove: Spacing.s5)
                    }
                }
                .placeWideSections()
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s5)
            }
            FastCheckDock {
                Button(action: onNotNow) {
                    Text("Not now")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("fastCheck.notNow")
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("fastCheck.noMatch")
    }
}

// MARK: - Shared pieces

/// A fast-check screen's tinted note: what is sent, what happens next.
struct FastCheckNote: View {
    let icon: PantopusIcon
    let text: String
    /// The newer screens pass `primaryInkStrong`: the same blue in light, readable on the note in dark.
    var ink = Theme.Color.primary700

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(icon, size: 16, color: ink)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(14)
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.infoBg))
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// A part of a screen in `WideColumns` after its first: the gap above it that the one-column stack had, left out
    /// where it starts a column (an iPad window that holds two).
    func placeSection(_ column: PlaceColumn, order: Int, gapAbove: CGFloat = Spacing.s4) -> some View {
        padding(.top, gapAbove)
            .placeColumn(column, order: order, trimsTop: gapAbove)
    }

    /// A screen's sections in `WideColumns` with its one-column side margins, the reading column leaving it the
    /// window's width where it holds two (an iPad), and one VoiceOver container, so the sections' reading order
    /// (`placeColumn(_:order:)`) stays among themselves and the bar or dock around them keeps its place. Half folded
    /// like a book, the iPhone Duo has one column on each side of its fold.
    func placeWideSections() -> some View {
        wideColumnsMargins()
            .modifier(PlaceSectionsReadTogether())
            .wideColumnsScreen()
            .placeKeepsBesideFoldInOneColumn()
    }
}

/// "Try another way": the other ways the server offers, with the drawing's short words.
struct FastCheckRowList: View {
    let rows: [PlaceVerifySheet.FastRow]
    var identifier = "fastCheck.other"
    /// Where a document (or an ownership claim) with a person stands; nil leaves such a row as words only.
    var onOpenDocumentStatus: (() -> Void)?
    let onStart: (PlaceVerifyMethod) -> Void

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                switch row.kind {
                case let .start(method):
                    Button { onStart(method) } label: { content(row, opens: true) }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(.isButton)
                        .accessibilityIdentifier("\(identifier).\(method.rawValue)")
                case .documentInReview:
                    Button { onOpenDocumentStatus?() } label: { content(row, opens: onOpenDocumentStatus != nil) }
                        .buttonStyle(.plain)
                        .disabled(onOpenDocumentStatus == nil)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint(onOpenDocumentStatus == nil ? "" : "Opens its status")
                        .accessibilityIdentifier("\(identifier).status")
                }
                if index < rows.count - 1 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 60)
                }
            }
        }
        .placeCard()
    }

    private func content(_ row: PlaceVerifySheet.FastRow, opens: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            PlaceIconTile(icon: row.icon, tone: row.tone, size: 34)
            VStack(alignment: .leading, spacing: 1) {
                Text(row.label)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(row.sub)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            if opens { PlaceChevron() }
        }
        .padding(14)
        .contentShape(Rectangle())
        .pointerRowHover()
    }
}

/// A white card with a hairline, as the drawings' cards.
struct FastCheckCard<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
    }
}

/// The bottom bar of a fast-check screen.
struct FastCheckDock<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(spacing: Spacing.s2) { content }
            // At the largest text sizes the bar would take half the screen; the page above it scrolls instead.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            // A button's width on an iPad, centered in the bar, not the reading column's.
            .padBottomActionWidth()
            // Off the crease of a Duo half folded like a book.
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s4)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
    }
}

extension PlaceVerifySheet {
    /// B4's "Try another way" rows: the other ways the server offers now, with the drawing's short words.
    static func otherWays(_ options: HomeVerifyOptions?, excluding: PlaceVerifyMethod) -> [FastRow] {
        guard let options else { return [] }
        if options.isV2 {
            return confirmRows(options).filter { $0.kind != .start(excluding) && $0.kind != .documentInReview }
        }
        var rows: [FastRow] = []
        if excluding != .location, options.offers(.location) {
            rows.append(FastRow(kind: .start(.location), icon: .mapPin, label: "I'm at home now", sub: "One tap.", tone: .sky))
        }
        if excluding != .phone, options.offers(.phone) {
            rows.append(FastRow(kind: .start(.phone), icon: .smartphone, label: "Use my phone number", sub: "About a minute.", tone: .sky))
        }
        if excluding != .document, options.offers(.document), options.option(.document)?.fast != false {
            rows.append(FastRow(
                kind: .start(.document),
                icon: .camera,
                label: "Take a photo of a bill",
                sub: "About a minute.",
                tone: .sky
            ))
        }
        if excluding != .mail, options.offers(.mail) {
            rows.append(FastRow(kind: .start(.mail), icon: .mail, label: "Mail me a code", sub: "Arrives in about a week.", tone: .muted))
        }
        return rows
    }
}
