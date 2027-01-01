//
//  CardTableLayout.swift
//  Pantopus
//
//  Fitting the card to the screen (launch key `card_table`): the card as wide
//  as the phone (9 pt of table at each side), kept clear of the round buttons
//  above it and the buttons below it (at least 12 pt clear of any paper). The
//  open envelope lies behind it, its flap rising above the card by at least 13%
//  of the card's width; on a phone the flap's tip may run off the top of the
//  screen, as an envelope bigger than the screen would. If the screen is too
//  short, the card shrinks. A card with its own photo or voice greeting lies
//  lower while its picture is up and moves up as it's turned over, which leaves
//  the table under it for them: what a full-size card leaves, at least 124 pt
//  (110 on a short screen). Open on the iPhone Duo, the two pages of the
//  folded card meet at the hinge. On a wide screen in landscape (an iPad), the
//  front and the back lie side by side, a little apart (cards on big screens).
//  With the round's switch on, a tablet's envelope keeps its whole flap on the
//  screen.
//

import CoreGraphics

/// Where the mail lies, for the room it has.
struct CardTableLayout: Equatable {
    /// The whole screen.
    let screen: CGSize
    /// The room left of any side strip (the closed Duo's); it runs from the screen's left edge.
    let width: CGFloat
    let height: CGFloat
    let safeTop: CGFloat
    /// What the buttons take at the bottom, with the safe area.
    let bottomControls: CGFloat
    /// The table kept under the turned-over card for its own photo and voice greeting; 0 without them.
    let mediaRoom: CGFloat
    /// The card.
    let cardWidth: CGFloat
    let cardHeight: CGFloat
    let cardX: CGFloat
    /// Laid down, picture side up.
    let cardTop: CGFloat
    /// Laid down, note side up: higher when its photo or greeting lies under it.
    let cardTopBack: CGFloat
    /// The card just out of the envelope, before it's laid down.
    let cardTopOut: CGFloat
    /// The envelope.
    let envelopeWidth: CGFloat
    let envelopeHeight: CGFloat
    let flapDepth: CGFloat
    let envelopeX: CGFloat
    /// Shut, a little above the middle of the free space.
    let envelopeTop: CGFloat
    /// With the flap open, low enough that the tip stays on a short screen.
    let envelopeTopOpen: CGFloat
    /// Sunk as the card rises out.
    let envelopeTopOut: CGFloat
    /// Laid down behind the card: picture side up, and note side up.
    let envelopeTopFinal: CGFloat
    let envelopeTopFinalBack: CGFloat

    /// The widest the card gets in this much width: 470 on a phone, 560 from 560 wide, growing to 640 on tablets and
    /// wide windows (plan 6.3), so the open Duo upright gets one card about 600 wide (plan 6.4). The height can make it
    /// smaller.
    static func cardCap(width: CGFloat) -> CGFloat {
        width < 560 ? 470 : min(640, max(560, (width * 0.9).rounded()))
    }

    /// The least of the open flap that shows above the laid-down card, as a share of the card's width.
    static let leastPeek: CGFloat = 0.13
    /// How far the round buttons at the top reach below the safe area (10 + 40), the gap under them, and 4 for the
    /// card's small turn, which lifts a corner.
    static let underTopButtons: CGFloat = 62
    /// The least and the most table kept under a turned-over card for its own photo and greeting: a little less on a
    /// short screen, where the card needs every point.
    static func mediaRoom(height: CGFloat) -> ClosedRange<CGFloat> {
        (height < 720 ? 110 : 124)...160
    }

    /// - Parameters:
    ///   - screen: the whole screen.
    ///   - trailingStrip: the system strip down one side (the closed Duo's), to keep clear of.
    ///   - safeTop: the top of the safe area.
    ///   - bottomControls: how much the buttons take at the bottom, with the safe area.
    ///   - keepsMediaRoom: the card's own photo or voice greeting lies under it once it's turned over.
    ///   - wordsBottom: how far down the words at the top reach, from the screen's top.
    ///   - showsWholeFlap: the laid-down card leaves room above it for the open flap's tip (a tablet with the round's
    ///     switch on: cards on big screens, founder 2026-11-29), where a phone lets it run off the top.
    init(
        screen: CGSize,
        trailingStrip: CGFloat,
        safeTop: CGFloat,
        bottomControls: CGFloat,
        keepsMediaRoom: Bool = false,
        wordsBottom: CGFloat,
        showsWholeFlap: Bool = false
    ) {
        self.screen = screen
        self.safeTop = safeTop
        self.bottomControls = bottomControls
        let width = screen.width - trailingStrip
        let height = screen.height
        self.width = width
        self.height = height
        // The buttons start at least 12 pt below the lowest paper edge (plan 1.7), and 4 more for the
        // envelope's and the card's small turns, which lower a corner.
        let bottom = bottomControls + 12 + 4
        let topGap = safeTop + 6
        let underButtons = safeTop + Self.underTopButtons
        let room = height - topGap - bottom
        let side: CGFloat = width < 560 ? 9 : 14
        // The card is as wide as the screen lets it be. Turned over, with its photo or greeting under it, it needs
        // its own height below the round buttons and the least of the flap above it. Shut, the envelope sits at least
        // 88 pt below the safe area (under the words when there's room; at the largest text sizes the words get their
        // own glass instead), with nothing under it but the buttons. If the screen is too short for any of these, the
        // card shrinks.
        let widest = min(width - side * 2, Self.cardCap(width: width))
        let shutRoom = height - safeTop - bottom - 88
        let shutLimit = shutRoom / (1.012 * 1392 / 1200)
        // Laid down, the envelope's body ends at the card's lower edge, so its flap rises this many card widths above
        // the card.
        let flapRise = 1.012 * (512 + 1392) / 1200 - 1.2
        let peekNeeded = showsWholeFlap ? flapRise : Self.leastPeek
        func fitted(above mediaRoom: CGFloat) -> CGFloat {
            max(0, min(
                widest,
                (room - mediaRoom) / (1.2 + peekNeeded),
                (height - underButtons - bottom - mediaRoom) / 1.2,
                shutLimit
            ))
        }
        // The card comes first: its photo and greeting get what a full-size card leaves under it, up to 160 pt (a
        // tap opens the photo over the whole screen, so its print can be small). Only where the least isn't left does
        // the card give way.
        let kept = Self.mediaRoom(height: height)
        let mediaRoom = keepsMediaRoom
            ? min(kept.upperBound, max(kept.lowerBound, height - underButtons - bottom - fitted(above: 0) * 1.2))
            : 0
        self.mediaRoom = mediaRoom
        let cardWidth = fitted(above: mediaRoom)
        // The flap rises 0.406 card widths above the card: on a phone, past the top of the screen where the card
        // nearly fills it. With more room than that (a small card on a tall screen, or a tablet keeping its whole
        // flap), the card lies lower and all of the flap shows, up to 47% of the card's width above it.
        let flapAbove = flapRise * cardWidth
        func laid(in room: CGFloat) -> (card: CGFloat, envelopeTip: CGFloat) {
            let peek = min(max(room - cardWidth * 1.2, cardWidth * peekNeeded), cardWidth * 0.47)
            let spare = max(0, room - cardWidth * 1.2 - peek)
            let top = max(topGap + spare * 0.46 + peek, underButtons)
            return (top, top - max(peek, flapAbove))
        }
        let front = laid(in: room)
        let back = laid(in: room - mediaRoom)
        let envelopeWidth = cardWidth * 1.012
        let envelopeHeight = envelopeWidth * 1392 / 1200
        let flapDepth = envelopeWidth * 512 / 1200
        let free = height - safeTop - bottom
        let envelopeTop = safeTop + max(88, min(max((free - envelopeHeight) * 0.56, wordsBottom - safeTop + 8), free - envelopeHeight))
        let envelopeTopOut = min(height - envelopeHeight * 0.5, cardWidth * 1.2 * 0.8 + 8)
        self.cardWidth = cardWidth
        cardHeight = cardWidth * 1.2
        cardX = (width - cardWidth) / 2
        cardTop = front.card
        cardTopBack = back.card
        cardTopOut = envelopeTopOut - cardWidth * 1.2 * 1.02 - 8
        self.envelopeWidth = envelopeWidth
        self.envelopeHeight = envelopeHeight
        self.flapDepth = flapDepth
        envelopeX = (width - envelopeWidth) / 2
        self.envelopeTop = envelopeTop
        envelopeTopOpen = max(envelopeTop, safeTop + flapDepth * 0.9 + 4)
        self.envelopeTopOut = envelopeTopOut
        envelopeTopFinal = front.envelopeTip + flapDepth
        envelopeTopFinalBack = back.envelopeTip + flapDepth
    }

    /// The laid-down card's top edge for how far it's turned over: 0 picture side up, 1 note side up.
    func cardTop(turned: CGFloat) -> CGFloat {
        cardTop + (cardTopBack - cardTop) * turned
    }
}

/// How the iPhone Duo is holding the folded card.
enum CardTableFold: Equatable {
    /// One page at a time, as on any phone.
    case single
    /// Open sideways: the hinge runs down the screen, at this x. Half closed is `halfClosed`.
    case sideways(hingeX: CGFloat, halfClosed: Bool)
    /// Upright: the hinge runs across the screen, at this y. Only half closed (tabletop): flat, the fold reader says
    /// `single` (plan 6.4).
    case upright(hingeY: CGFloat, halfClosed: Bool)
    /// Laid open on a wide screen in landscape (an iPad; cards on big screens, founder 2026-11-29, only with the
    /// round's switch): the picture side and the note side side by side, a little apart either side of `spine`, their
    /// tops at `top`, with the open flap above them. No hinge: nothing to read from the screen.
    /// `actionsBeside`: an iPhone held sideways (option B), the sides filling its height at the left with the buttons in a
    /// column on the right, and no flap above them.
    case laidOpen(spine: CGFloat, top: CGFloat, pageWidth: CGFloat, actionsBeside: Bool = false)

    var isSpread: Bool {
        self != .single
    }

    /// Laid open on a wide screen (an iPad), not the Duo's pages.
    var isLaidOpen: Bool {
        if case .laidOpen = self { return true }
        return false
    }

    /// Laid open on an iPhone held sideways: the buttons in a column on the right.
    var actionsBeside: Bool {
        if case let .laidOpen(_, _, _, beside) = self { return beside }
        return false
    }

    /// The column of buttons beside the sides on an iPhone held sideways.
    static let besideColumn: CGFloat = 210

    var isHalfClosed: Bool {
        switch self {
        case .single, .laidOpen: false
        case let .sideways(_, halfClosed), let .upright(_, halfClosed): halfClosed
        }
    }

    /// Half folded like a book, the words over the mail and the button under it stand on the left page, off the crease the
    /// mail lies across; nil where they are in the middle.
    var wordsWidth: CGFloat? {
        guard case let .sideways(hingeX, true) = self else { return nil }
        return hingeX - 20
    }

    /// The space between the two sides laid open, for a side this wide.
    static func laidOpenGap(_ pageWidth: CGFloat) -> CGFloat {
        (pageWidth * 0.06).rounded()
    }

    /// How much of the open flap shows above the sides laid open, for a side this wide: half of it, as on the Duo.
    static func laidOpenPeek(_ pageWidth: CGFloat) -> CGFloat {
        pageWidth * 1.1 * 512 / 1200 * 0.5
    }

    /// The card laid open on a wide screen, or nil where it lies as on a phone: landscape, with room for two sides at
    /// least 340 pt wide beside each other above the buttons. Each side is at most 470 pt wide (about the card's size
    /// on the iPad Pro), the room going to showing both rather than to a bigger card; the two and the flap's peek sit
    /// a little above the middle of the room over the buttons.
    /// - Parameters:
    ///   - screen: the whole screen.
    ///   - safeTop: the top of the safe area.
    ///   - sideInset: the safe area's wider side.
    ///   - bottomControls: what the buttons take at the bottom, with the safe area.
    static func laidOpen(screen: CGSize, safeTop: CGFloat, sideInset: CGFloat, bottomControls: CGFloat) -> CardTableFold? {
        guard screen.width > screen.height else { return nil }
        // An iPhone held sideways: too short for the buttons under the sides.
        if screen.height < 600 { return besideActions(screen: screen, safeTop: safeTop, sideInset: sideInset) }
        let side = max(24, sideInset)
        let top = safeTop + 6
        let bottom = screen.height - bottomControls - 16
        // The peek and the side's height, and two sides and the gap between them.
        let byHeight = (bottom - top) / (1.2 + laidOpenPeek(1))
        let byWidth = (screen.width - side * 2) / (2 + laidOpenGap(100) / 100)
        let width = min(470, byHeight, byWidth).rounded(.down)
        guard width >= 340 else { return nil }
        let spare = bottom - top - width * 1.2 - laidOpenPeek(width)
        return .laidOpen(
            spine: (screen.width / 2).rounded(),
            top: (top + spare * 0.46 + laidOpenPeek(width)).rounded(),
            pageWidth: width
        )
    }

    /// An iPhone held sideways (cards on big screens, option B): the two sides from the left, under the round buttons'
    /// row and as tall as the rest of the screen allows, a little apart; the buttons in `besideColumn` at the right.
    private static func besideActions(screen: CGSize, safeTop: CGFloat, sideInset: CGFloat) -> CardTableFold? {
        let side = max(12, sideInset)
        let left = side + 4
        let right = screen.width - side - besideColumn - 16
        let top = safeTop + 58
        let bottom = screen.height - 24
        let byWidth = (right - left) / (2 + laidOpenGap(100) / 100)
        let width = min(470, byWidth, (bottom - top) / 1.2).rounded(.down)
        guard width >= 160 else { return nil }
        let gap = laidOpenGap(width)
        return .laidOpen(
            spine: (left + width + gap / 2).rounded(),
            top: (top + (bottom - top - width * 1.2) / 2).rounded(),
            pageWidth: width,
            actionsBeside: true
        )
    }

    /// The two pages and the flap above them, for this fold on a screen this wide. `bottomRoom`: when a button can
    /// show under the open card, the pages end this far above the bottom (the buttons start 12 pt below the paper).
    func pages(screen: CGSize, bottomRoom: CGFloat? = nil) -> CardTablePages? {
        switch self {
        case .single:
            return nil
        case let .laidOpen(spine, top, width, beside):
            // Fixed above the buttons, which keep their room whatever shows. Sideways on an iPhone no flap shows.
            let gap = Self.laidOpenGap(width)
            let height = width * 1.2
            let flapWidth: CGFloat? = beside ? nil : width * 1.1
            return CardTablePages(
                pictureFrame: CGRect(x: spine - gap / 2 - width, y: top, width: width, height: height),
                noteFrame: CGRect(x: spine + gap / 2, y: top, width: width, height: height),
                spine: spine,
                isSideways: true,
                flapWidth: flapWidth,
                flapTop: top - Self.laidOpenPeek(width),
                gap: gap
            )
        case let .sideways(hingeX, _):
            // Each page is as big as the whole card on an iPhone, from just under the top.
            var width: CGFloat = 391
            let top = min(100, max(0, screen.height - width * 1.2 - 100))
            if let bottomRoom { width = min(width, max(200, (screen.height - top - bottomRoom) / 1.2)) }
            let height = width * 1.2
            return CardTablePages(
                pictureFrame: CGRect(x: hingeX - width, y: top, width: width, height: height),
                noteFrame: CGRect(x: hingeX, y: top, width: width, height: height),
                spine: hingeX,
                isSideways: true,
                flapWidth: 430,
                flapTop: 9
            )
        case let .upright(hingeY, _):
            // Half closed (tabletop; flat it's one card): each page about 366 wide in the middle of the screen, the
            // picture standing on the top half and the note lying on the bottom one, meeting at the hinge with no gap
            // so it reads as one folded card; the crease is shaded (plan 6.5).
            let gap: CGFloat = 0
            var width: CGFloat = 366
            if let bottomRoom { width = min(width, max(200, (screen.height - hingeY - gap - bottomRoom) / 1.2)) }
            let height = width * 1.2
            let x = (screen.width - width) / 2
            return CardTablePages(
                pictureFrame: CGRect(x: x, y: hingeY - gap - height, width: width, height: height),
                noteFrame: CGRect(x: x, y: hingeY + gap, width: width, height: height),
                spine: hingeY,
                isSideways: false,
                flapWidth: nil,
                flapTop: 0
            )
        }
    }
}

/// The folded card's two pages on the open Duo.
struct CardTablePages: Equatable {
    let pictureFrame: CGRect
    let noteFrame: CGRect
    /// The hinge: x sideways, y upright.
    let spine: CGFloat
    let isSideways: Bool
    /// The flap's width above the pages (sideways only).
    let flapWidth: CGFloat?
    let flapTop: CGFloat
    /// The space between the two sides: none on the Duo, where they meet at the hinge; a little laid open.
    var gap: CGFloat = 0
}
