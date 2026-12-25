//
//  HolidayCardFlowViewModel.swift
//  Pantopus
//
//  Send a Christmas card (launch keys `holiday_cards` + `mailbox`; the web's
//  `SendCardFlow`): who it's for → pick a card → write on the back → seal it
//  for the day → look it over, exactly as the other person will see it,
//  then seal and send. One card a day: once it's sent, the screen shows
//  today's card, which can be taken back until the 7 a.m. pickup (by email:
//  until they open it). `GET`/`POST /api/mailbox/cards`, `POST
//  /api/mailbox/cards/preview`, `POST /api/mailbox/cards/:id/take-back`, and
//  the Mail recipient search for people only.
//

// swiftlint:disable file_length

import Foundation
import Observation
import UIKit

enum HolidayCardFlowState {
    case loading
    case loaded(HolidayCardsResponse)
    case error(message: String)
}

/// The flow's five steps, then the card on its way.
enum HolidayCardStep: Int, CaseIterable {
    case to, pick, write, seal, look, sent

    /// The five steps the dots count.
    static let counted: [HolidayCardStep] = [.to, .pick, .write, .seal, .look]

    /// The five steps in order: with `improved`, Pick a card comes first (cards-next 3.1).
    static func order(improved: Bool) -> [HolidayCardStep] {
        improved ? [.pick, .to, .write, .seal, .look] : counted
    }

    var title: String {
        switch self {
        case .to: "Who it’s for"
        case .pick: "Pick a card"
        case .write: "Write on the back"
        case .seal: "Seal it for the day"
        case .look: "Look it over"
        case .sent: "On its way"
        }
    }
}

/// Who the card is for: a person found by name, or an email address.
enum HolidayCardRecipient: Hashable {
    case person(userId: String, name: String)
    case email(String)
    /// Whoever opens the link (`card_table`). It comes the way a card by email does.
    case link
    /// Two or more people or addresses (digital stamps on): a card each
    /// (`POST /api/mailbox/cards/batch`).
    case list([HolidayCardRecipient])

    var name: String {
        switch self {
        case let .person(_, name): name
        case let .email(address): address
        case .link: "whoever opens your link"
        case let .list(entries): HolidayCardWords.listNames(entries.map(\.name))
        }
    }

    /// By email (a list of addresses only comes that way too).
    var isEmail: Bool {
        switch self {
        case .person: false
        case .email, .link: true
        case let .list(entries): entries.allSatisfy(\.isEmail)
        }
    }

    var isLink: Bool {
        self == .link
    }

    /// The people and addresses on a list; nil for one card.
    var entries: [HolidayCardRecipient]? {
        guard case let .list(entries) = self else { return nil }
        return entries
    }

    /// The same person or address, however it was typed.
    var key: String {
        switch self {
        case let .person(userId, _): "person:\(userId)"
        case let .email(address): "email:\(address.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
        case .link: "link"
        case let .list(entries): entries.map(\.key).joined(separator: ",")
        }
    }

    /// The name on the envelope: a card by link has none until someone opens
    /// it; a list's first card shows.
    var envelopeName: String {
        switch self {
        case .link: "Their name"
        case let .list(entries): entries.first?.envelopeName ?? ""
        default: name
        }
    }
}

/// The stamp books opened because a list's cards need more stamps than are left.
struct StampShort: Equatable {
    let cards: Int
    let missing: Int
}

/// The name search under "Who it's for".
enum HolidayCardSearch: Equatable {
    /// Fewer than two letters typed.
    case idle
    case looking
    case found([MailRecipientDTO])
    case failed(String)

    /// While newer words are looked for: the people found last stay up until the answer.
    var whileLooking: Self {
        if case let .found(people) = self, !people.isEmpty { self } else { .looking }
    }
}

@Observable
@MainActor
// swiftlint:disable:next type_body_length
final class HolidayCardFlowViewModel {
    private(set) var state: HolidayCardFlowState = .loading
    private(set) var step: HolidayCardStep = .to {
        // Each time Pick a card opens from another step, its card shelves start afresh (at the chosen card).
        didSet {
            guard step != oldValue else { return }
            // A greeting is recorded on Write on the back only: leaving it keeps what was said, as Stop does.
            if oldValue == .write { attachments.recorder.stop() }
            shelfPage = nil
            if step == .pick {
                shelfRowPlaces = [:]
                shelvesStart = true
            }
        }
    }

    private(set) var recipient: HolidayCardRecipient?
    var designId: String? {
        // Another card chosen in place of the photo card: its cropped photo and front go with it, or the photo went
        // out as that card's own photo (and took a free photo card or a bought stamp). The photo picked in the studio
        // stays, so the photo card can be made again.
        didSet {
            guard let photoCard = photoCardSpec?.design, oldValue == photoCard, designId != photoCard else { return }
            attachments.remove()
            photoFront = nil
        }
    }

    /// The pad for signing beside FROM is up (plan 8.2), and what is drawn on it so far; the "Help me write it" sheet is up.
    /// Kept here: the Mail tab draws its page anew when an iPad or the open Duo turns, and they stay open.
    var isSigning = false
    @ObservationIgnored var signingStrokes: [[CGPoint]]?
    var getsNoteHelp = false
    /// The photo card's studio, while its page is drawn anew under it.
    @ObservationIgnored var photoStudioWork: CardPhotoStudioWork?
    /// The card rack over Pick a card (plan Part 5): the picture it opened at, nil when it's closed.
    var largeDesign: HolidayCardDesign?
    /// Where each of the card shelves' rows was scrolled to (its first card in view), while Pick a card shows.
    @ObservationIgnored var shelfRowPlaces: [String: String] = [:]
    /// The shelf the card shelves' page scrolls to (the line under a large card, or the chosen card's as the shelves
    /// open); nil once there.
    var shelfJump: HolidayCardShelfJump?
    /// Pick a card has just opened: the card shelves go to the chosen card's shelf as they first show (card shelves B6),
    /// not again after the card rack or a collection's page.
    @ObservationIgnored var shelvesStart = true
    /// The shelf at the top of the page now, nil over the first: where shelves drawn anew open again.
    @ObservationIgnored var shelfAtTop: String?
    /// The collection whose page lies over the card shelves (card shelves B4); nil on the shelves.
    var shelfPage: String?
    /// The card on the card shelves the card rack grows out of (card shelves B8); nil opens it as before.
    @ObservationIgnored var rackZoomSource: String?
    var message = "" {
        didSet {
            sendError = nil
            previewError = nil
        }
    }

    /// Signed beside FROM with a finger (plan 8.2); nil keeps the typed first name. Kept for every look and retry of
    /// this card, like its note.
    var signature: CardSignature? {
        didSet {
            sendError = nil
            previewError = nil
        }
    }

    /// The signature the account keeps for the next cards (founder, 2026-11-16): read with the cards, then as it's
    /// saved or forgotten here. A new card starts signed with it.
    private(set) var savedSignature: CardSignature?
    /// Done with "Keep this signature" ticked, but the account didn't keep it: this card is still signed.
    private(set) var keepSignatureFailed = false

    /// The card's own photo beside its note (memories plan step 4, `holiday_card_memories`), uploaded as it's chosen.
    let attachments = HolidayCardAttachments()

    /// When it comes. Changing it here keeps a sentence about a choice
    /// that closed; the person's own pick clears it (`pick(_:)`).
    var arrival: HolidayCardArrival? {
        didSet { sendError = nil }
    }

    /// When a card to the person chosen can come, by their clock; nil until
    /// it's read (the sender's next morning stands in meanwhile).
    private(set) var theirs: HolidayCardArrivalsFor?

    /// What the other person will see (step 5), read when "Look it over" is tapped.
    private(set) var preview: HolidayCardPreview?
    private(set) var previewing = false
    /// Why the card can't be looked over, or a choice that closed while it
    /// was: under the choices on "Seal it for the day".
    private(set) var previewError: String?
    /// The server can't show the look (it doesn't have Look it over yet, or
    /// its answer can't be read): step 4 says so and seals and sends itself.
    /// Each visit to step 4 asks for the look again.
    private(set) var lookUnavailable = false

    /// What step 4 says under its choices: why the card didn't go, or that
    /// the look can't be shown.
    var sealNotice: String? {
        previewError ?? (lookUnavailable ? "Pantopus can’t show how your card will look yet. You can still seal and send it." : nil)
    }

    /// The card just sent, shown as "On its way".
    private(set) var sent: SentHolidayCard?
    private(set) var sending = false
    /// Why "Seal and send" didn't go, on "Look it over".
    private(set) var sendError: String?
    private(set) var takingBack = false
    private(set) var takeBackError: String?
    /// A card was taken back: step 1 says the day is free again.
    private(set) var tookBack = false
    /// A retry of a card that was taken back meanwhile: the server's
    /// sentence, on a new card's first step.
    private(set) var takenBackNote: String?
    /// Asks "Take your card back?" first.
    var confirmsTakeBack = false
    /// The share sheet open under the card just sent: the Mail tab draws the page anew in each layout.
    let shares = CardTableShares()
    /// "Seal and send" opened the table to seal it by hand (plan Part 2, `card_table`).
    var sealsAtTable = false
    /// "Let it travel" (travelling card plan Part 2, `HolidayCardFlowViewModel+Travel.swift`): on to begin with.
    var travels = true
    /// The town just chosen on "Where does it start?" ("Vancouver, WA").
    var travelTown: String?
    /// "Where does it start?" is up, and what waits for its town.
    var asksTown = false
    @ObservationIgnored var afterTown: (@MainActor () -> Void)?
    /// The card (or list) just sent travels: its sent words gain "It can travel."
    var sentTravels = false
    /// One request ID per card, sent with every look and retry of it, so a
    /// send whose answer was lost is answered with the card it stored, never
    /// a second one. A new card starts once this one is sent or taken back.
    private var requestId: String?

    /// What step 1 says about a card taken back, if anything.
    var backNote: String? {
        guard !tookBack || takenBackNote != nil else {
            return cards?.postageEnabled == true
                ? "You took your card back, and its stamp is back with you."
                : "You took your card back. You can send a card again today."
        }
        return takenBackNote
    }

    /// Digital stamps (postage on): the balance, the books and buying them.
    let stamps = MailStampStore()
    /// The stamp books sheet is up (the header's count, "Get stamps to send", or a send the server refused for a stamp).
    var showsStampBooks = false {
        didSet {
            if !showsStampBooks {
                stampShort = nil
                stampsForMedia = false
            }
        }
    }

    /// The stamp books opened for a list whose cards need more stamps than are left.
    var stampShort: StampShort?
    /// The stamp books opened for the card's photo or greeting, which go only with a bought stamp.
    var stampsForMedia = false
    /// A list's "needs N bought stamps" sentence from the server (`improved`), shown under the choices until stamps are
    /// bought.
    @ObservationIgnored private var listMediaRefusal: String?

    // A list (digital stamps on): who's on it, a request ID for each (kept
    // for the whole card, so every look and retry of the list finds the
    // cards it already sent), its look and what sending it did.
    private(set) var listed: [HolidayCardRecipient] = []
    private var listIds: [String: String] = [:]
    private(set) var listPreview: HolidayCardListPreview?
    private(set) var listResults: [HolidayCardListResult]?
    /// Cards taken back from On its way: their stamps came back.
    private(set) var listTakenBack: Set<String> = []
    private(set) var listTakingBack: String?
    /// Why a card on the list couldn't be taken back: its id and the sentence.
    private(set) var listTakeBackError: (id: String, message: String)?

    /// Who it's for: the name typed, the search, or an email address.
    var query = "" {
        didSet { if query != oldValue { scheduleSearch() } }
    }

    private(set) var search: HolidayCardSearch = .idle
    var byEmail = false
    /// The "Name on the envelope" form for a card by link is up (`improved`, cards-next 3.2).
    var byLink = false
    /// The name typed for a link's envelope ("Mom"); kept with the draft.
    var linkName = ""
    /// A photo card's frame and line (cards-next 4.2); its photo is `attachments.photo`. Nil for every other card.
    var photoFront: CardFront?
    /// "Make a photo card": the studio is up.
    var makesPhotoCard = false
    /// The photo picked in the studio, whole, so it opens again on it to crop another way.
    @ObservationIgnored var photoCardSource: UIImage?
    /// The link to send, just after sending a card by link.
    private(set) var sentLink: String?
    var email = ""

    /// Who it's from, printed at the bottom of the back and on the envelope:
    /// the name neighbors see (the Local Profile), as the card will show it;
    /// the account's name until that answers.
    private(set) var fromName: String
    private var didReadOwnName = false

    private let api: APIClient
    /// "Help me write it" on the write step (HolidayCardNoteHelp.swift): its notes and its Undo, for this card.
    let noteHelp: HolidayCardNoteHelp
    private var searchTask: Task<Void, Never>?
    private var theirsTask: Task<Void, Never>?

    /// The person "Send {first name} a card" chose on a card's table (plan Part 3): the flow opens at Pick a card.
    @ObservationIgnored private var chosenAtStart: HolidayCardRecipient?
    /// The card the assistant put together ("Open the card" in the Pantopus AI thread), until the cards have loaded; and
    /// then, that its look is still to be read.
    @ObservationIgnored private var assistantDraft: AIChristmasCardDraft?
    @ObservationIgnored private var looksOverDraft = false
    /// Opened for someone or for a picture on purpose (send one back, a card's link): no draft comes back.
    @ObservationIgnored private let openedOnPurpose: Bool
    /// "Send this card to someone else" (experience plan Part 6): the picture is kept, so Who it's for goes straight on
    /// to Write on the back.
    @ObservationIgnored private var keepsPicture: Bool
    /// The kept draft was looked for once the cards loaded; only then is the card kept as it changes.
    @ObservationIgnored private var draftRead = false

    init(
        api: APIClient = .shared,
        fromName: String,
        designId: String? = nil,
        to person: (id: String, name: String)? = nil,
        keepsPicture: Bool = false,
        draft: AIChristmasCardDraft? = nil
    ) {
        self.api = api
        noteHelp = HolidayCardNoteHelp(api: api)
        self.fromName = fromName
        self.designId = draft?.design ?? designId
        assistantDraft = draft
        chosenAtStart = person.map { .person(userId: $0.id, name: $0.name) }
        openedOnPurpose = designId != nil || person != nil || draft != nil
        self.keepsPicture = keepsPicture && designId != nil
    }

    // MARK: - Reading

    var cards: HolidayCardsResponse? {
        if case let .loaded(cards) = state { return cards }
        return nil
    }

    /// The cards' read says the next round of improvements is on (cards-next contract section 1): only then does the
    /// flow draw the new experience. Read afresh with each load, never kept.
    var improved: Bool {
        cards?.improved == true
    }

    /// The steps in the order this flow takes them.
    var steps: [HolidayCardStep] {
        HolidayCardStep.order(improved: improved)
    }

    /// Where a new card starts: Who it's for, or with `improved` Pick a card (Who it's for when a card's page or "Send
    /// this card again" chose the picture).
    var firstStep: HolidayCardStep {
        steps[0]
    }

    /// The name on a link's envelope (`improved`): trimmed, runs of whitespace folded, at most 40 letters as the server
    /// counts them (code points: an emoji can be several); nil when none was typed.
    var linkEnvelopeName: String? {
        guard improved, recipient?.isLink == true else { return nil }
        let folded = linkName.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return folded.isEmpty ? nil : String(String.UnicodeScalarView(folded.unicodeScalars.prefix(Self.linkNameLimit)))
    }

    static let linkNameLimit = 40

    /// The name the envelope carries: a link's typed name with `improved`, else as before ("Their name").
    func envelopeName(_ recipient: HolidayCardRecipient) -> String {
        recipient.isLink ? linkEnvelopeName ?? recipient.envelopeName : recipient.envelopeName
    }

    /// The button under Pick a card: with `improved` and no one chosen yet, on to Who it's for.
    var pickButtonTitle: String {
        improved && recipient == nil ? "Choose who it’s for" : "Write on this card"
    }

    /// Where "Let this card travel" starts: off when the server says so (`improved`, `travel.default_on`), else on.
    var travelStartsOn: Bool {
        improved ? cards?.travel?.defaultOn ?? true : true
    }

    /// The card sent today, while it still counts.
    var today: SentHolidayCard? {
        sent ?? HolidayCardWords.today(cards)
    }

    var design: HolidayCardDesign? {
        if isPhotoCard, let designId { return photoCardDesign(id: designId) }
        return cards?.designs.first { $0.id == designId }
    }

    /// The arrivals open for who it's for: a person's by their clock once
    /// read, an email's by the sender's (all four for an address or a list
    /// of only addresses when the server words them; a link keeps its two).
    var arrivals: [HolidayCardArrival] {
        // A thank-you card (Wave 5): the server's choices for one, nothing sealed.
        thankYouArrivals(christmasArrivals)
    }

    private var christmasArrivals: [HolidayCardArrival] {
        guard let cards, let recipient else { return [] }
        if recipient.isLink { return cards.emailArrivals }
        if recipient.isEmail { return cards.emailAllArrivals ?? cards.emailArrivals }
        // One person on Pantopus can have it right away (`improved`, cards-next 3.3); a list keeps its morning mail.
        if improved, case .person = recipient {
            if let theirs {
                if let all = theirs.arrivalsAll { return all }
            } else if let all = cards.personAllArrivals {
                return all
            }
        }
        return theirs?.arrivals ?? cards.personArrivals
    }

    /// The day of the person's next 7 a.m. mail where they live, once read.
    var theirDay: String? {
        recipient?.isEmail == false ? theirs?.nextRoundOn : nil
    }

    var letterCount: Int {
        HolidayCardNote.letters(message)
    }

    var emailIsValid: Bool {
        Self.isEmail(email.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// "Dear Maya," on the back before anything's written; "Dear friends," on a card to two or more people, which names
    /// no one.
    var placeholder: String {
        if recipient?.entries != nil { return "Dear friends," }
        guard case let .person(_, name) = recipient else { return "Dear friend," }
        return "Dear \(HolidayCardWords.firstName(name)),"
    }

    static func isEmail(_ text: String) -> Bool {
        text.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$"#, options: .regularExpression) != nil
    }

    func load() async {
        if case .loaded = state { return }
        state = .loading
        await fetch()
        // "Send a thank-you card" on a card's table (Wave 5): the thank-you shelf's first card, picked.
        let chosenId: String? = if case let .person(userId, _) = chosenAtStart { userId } else { nil }
        if HolidayCardThankYouIntent.take(for: chosenId), let spec = thankYouSpec {
            designId = spec.collections.first?.pick ?? spec.designs.first?.id
        }
        // Chosen on a card's table: straight to Pick a card while sending is open and today's card is free, or with
        // stamp books on, where a card uses a stamp instead (as web does).
        let drafted = takeAssistantDraft()
        if !drafted, let chosen = chosenAtStart, let cards, cards.open, HolidayCardWords.today(cards) == nil {
            chosenAtStart = nil
            choose(chosen)
            // With `improved`, someone chosen at the start (Write back, chat, a profile) still picks the card first.
            if improved { step = .pick }
        } else if !drafted, improved, step == .to, recipient == nil {
            // Pick a card first; a picture already chosen goes on to Who it's for (cards-next 3.1).
            step = design != nil ? .to : .pick
        }
        travels = travelStartsOn
        restoreDraftOnce()
        await lookOverAssistantDraft()
        await readOwnName()
    }

    /// The name the card goes out with (`sender_display`): the Local Profile's.
    private func readOwnName() async {
        guard !didReadOwnName else { return }
        let own: OwnLocalProfileResponse? = try? await api.request(LocalProfileEndpoints.me)
        guard let name = MailPieceModel.firstText(own?.profile.displayName) else { return }
        didReadOwnName = true
        fromName = name
    }

    func retry() async {
        state = .loading
        await fetch()
        if !takeAssistantDraft(), improved, step == .to, recipient == nil, !draftRead { step = design != nil ? .to : .pick }
        travels = travelStartsOn
        restoreDraftOnce()
        await lookOverAssistantDraft()
    }

    private func fetch() async {
        do {
            let response: HolidayCardsResponse = try await api.request(HolidayCardEndpoints.cards())
            // A link can name a picture that isn't one of this year's: nothing is chosen then. A photo card's ("Send
            // this card to someone else" from Sent) opens the studio empty, its photo went with that card (4.2).
            if let designId, !response.sendsNow(designId) {
                self.designId = nil
                let photoCards = [response.photoCard?.design, response.photoCardEveryday?.photo.design]
                if response.improved, photoCards.contains(designId) { makesPhotoCard = true }
            } else if designId == nil, response.improved, response.onlyEverydayPhoto != nil {
                // Only the year-round photo card can be sent: the way in leads straight to its studio.
                makesPhotoCard = true
            }
            state = .loaded(response)
            savedSignature = response.signature?.saved
            HolidayCardWords.postageOn = response.postageEnabled
            // The card shelves' first screen (two large cards, the first shelf's first two) while step 1 is up, so
            // Pick a card opens with its pictures there.
            if response.showsShelves { HolidayCardPicture.loadAhead(response.shelvesFirstScreen, thumb: true) }
        } catch {
            // Drawn anew by a turn or a fold: the new page reads.
            if Task.isCancelled { return }
            state = .error(message: Self.loadFailure(error))
        }
    }

    // MARK: - Steps

    /// Back a step; false on the first step and on a sent card, which leave.
    func back() -> Bool {
        // A collection's page goes back to the card shelves, where they were.
        if step == .pick, shelfPage != nil {
            shelfPage = nil
            return true
        }
        guard step != .sent, let index = steps.firstIndex(of: step), index > 0 else { return false }
        step = steps[index - 1]
        sendError = nil
        previewError = nil
        return true
    }

    func choose(_ recipient: HolidayCardRecipient) {
        if recipient != self.recipient { theirs = nil }
        self.recipient = recipient
        readTheirs()
        // The arrival choices depend on who it's for: the first that's open.
        if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
        if improved {
            // The card is picked first (cards-next 3.1): on to Write on the back.
            step = design != nil ? .write : .pick
        } else {
            step = keepsPicture && design != nil ? .write : .pick
        }
    }

    /// "Change" beside the card on Who it's for (`improved`): back to Pick a card, the person kept.
    func changeCard() {
        step = .pick
    }

    /// "Send it by link" with `improved`: the name on its envelope is asked first (cards-next 3.2).
    func chooseLink() {
        byLink = false
        choose(.link)
    }

    func chooseEmail() {
        guard emailIsValid else { return }
        choose(.email(email.trimmingCharacters(in: .whitespacesAndNewlines)))
    }

    /// Pick a card's button: Write on the back, or with `improved` and no one chosen yet, Who it's for.
    func toWrite() {
        guard design != nil else { return }
        step = improved && recipient == nil ? .to : .write
    }

    func toSeal() {
        guard !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, attachments.wait == nil else { return }
        // A photo card whose photo is gone (its upload failed and was removed) has no front to seal, and nothing on
        // these steps adds one: the studio opens for it again.
        if isPhotoCard, attachments.photo == nil {
            makesPhotoCard = true
            return
        }
        if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
        lookUnavailable = false
        step = .seal
        // Read their day again: it moves on at 7 a.m. where they live.
        readTheirs()
    }

    /// A choice on "Seal it for the day", picked by the person.
    func pick(_ arrival: HolidayCardArrival) {
        self.arrival = arrival
        previewError = nil
    }

    /// "Look it over": what the other person will see, from the same checks
    /// sending runs (nothing is stored or sent), then step 5. A refusal stays
    /// on step 4 with the server's sentence; a server that can't show the
    /// look leaves "Seal and send" on step 4. With `opens` false (step 4's
    /// "Seal and send", experience plan 5.1) the check runs and step 5 stays
    /// closed. True when the check passed.
    @discardableResult
    func lookItOver(opens: Bool = true) async -> Bool {
        guard !previewing else { return false }
        // A card that travels starts in the sender's town: asked once, before the look.
        if askTownFirst(then: { [weak self] in Task { await self?.lookItOver(opens: opens) } }) { return false }
        if recipient?.entries != nil {
            return await lookOverList(opens: opens)
        }
        requestId = requestId ?? UUID().uuidString.lowercased()
        guard let body = sendBody else { return false }
        saveDraft()
        previewing = true
        previewError = nil
        defer { previewing = false }
        do {
            let look: HolidayCardPreview = try await answer(HolidayCardEndpoints.preview(body))
            preview = look
            sendError = nil
            if opens { step = .look }
            return true
        } catch {
            if await wentEarlier(error) { return false }
            if Self.lookIsUnavailable(error) {
                lookUnavailable = true
                return false
            }
            if needsTown(error, retry: { [weak self] in Task { await self?.lookItOver(opens: opens) } }) { return false }
            previewError = Self.refusal(error, fallback: "Couldn’t show your card just now. Try again in a moment.")
            await needsBoughtStamp(error)
            return false
        }
    }

    /// No bought stamp for the card's photo or greeting (402 `CARD_MEDIA_NEEDS_STAMP` at Look it over or the seal):
    /// the stamp books open, saying why (over the table when sealing by hand), and the card, note, photo and greeting
    /// stay as they are. True when it was that.
    @discardableResult
    private func needsBoughtStamp(_ error: any Error) async -> Bool {
        guard Self.refusalCode(error) == "CARD_MEDIA_NEEDS_STAMP" else { return false }
        // Seal it for the day says it in the app's words, whatever an older server says, and clears it once bought. A
        // list (`improved`) keeps the server's sentence: it says how many bought stamps the list needs. So does a card by
        // link: it says what goes free.
        let isList = improved && recipient?.entries != nil
        let isFreeLink = cards?.linkFree == true && recipient?.isLink == true
        if isList || isFreeLink {
            listMediaRefusal = previewError ?? sendError
        } else if previewError != nil {
            previewError = HolidayCardMediaRow.needsStampLine
        }
        openStampsForMedia()
        await stamps.refresh()
        await rereadCards()
        return true
    }

    /// Bought stamps came (or went): a list's "needs N bought stamps" sentence no longer holds.
    func boughtStampsChanged() {
        guard let said = listMediaRefusal else { return }
        listMediaRefusal = nil
        if previewError == said { previewError = nil }
        if sendError == said { sendError = nil }
    }

    /// The season's answer again, keeping what's shown when it can't be read: after stamps were bought, a photo and
    /// a greeting can go without leaving the step.
    func rereadCards() async {
        guard let response: HolidayCardsResponse = try? await api.request(HolidayCardEndpoints.cards()) else { return }
        state = .loaded(response)
        if response.mediaStamp == .ready, previewError == HolidayCardMediaRow.needsStampLine { previewError = nil }
    }

    /// When a card to the person chosen can come, by their clock. A failure
    /// keeps the sender's next morning; sending says why if it can't go.
    private func readTheirs() {
        theirsTask?.cancel()
        guard case let .person(userId, _) = recipient else { return }
        theirsTask = Task { [weak self] in
            guard let self else { return }
            let answer: HolidayCardArrivalsFor? = try? await api.request(HolidayCardEndpoints.arrivals(toUserId: userId))
            guard !Task.isCancelled, let answer, case let .person(current, _) = recipient, current == userId else { return }
            theirs = answer
            if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
        }
    }

    // MARK: - Search

    private func scheduleSearch() {
        searchTask?.cancel()
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 2 else {
            search = .idle
            return
        }
        search = search.whileLooking
        searchTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled else { return }
            await self?.runSearch(text)
        }
    }

    /// "Try again" under a search that couldn't be read.
    func searchAgain() {
        scheduleSearch()
    }

    private func runSearch(_ text: String) async {
        do {
            let response: MailComposeRecipientsResponse = try await api.request(
                MailComposeEndpoints.recipients(query: text, homeId: HomesStoreReads.knownHomeId, peopleOnly: true)
            )
            guard !Task.isCancelled else { return }
            search = .found(response.recipients)
        } catch {
            guard !Task.isCancelled else { return }
            search = .failed("Couldn’t search just now. \(Self.loadFailure(error))")
        }
    }

    // MARK: - Send and take back

    /// The card as it stands: what "Look it over" checks and "Seal and send" sends.
    private var sendBody: SendHolidayCardBody? {
        guard let recipient, let design, let arrival else { return nil }
        let to: SendHolidayCardBody.Recipient
        switch recipient {
        case let .person(userId, _): to = .person(userId: userId)
        case let .email(address): to = .email(address)
        case .link: to = linkEnvelopeName.map { .namedLink($0) } ?? .link
        case .list: return nil
        }
        var body = SendHolidayCardBody(
            design: design.id,
            message: message.trimmingCharacters(in: .whitespacesAndNewlines),
            arrival: arrival,
            to: to,
            requestId: requestId,
            useStamp: cards?.postageEnabled == true ? true : nil,
            signature: cards?.signature == nil ? nil : signature,
            media: mediaPick
        )
        body.travel = letsTravel ? true : nil
        body.front = isPhotoCard ? photoFront : nil
        return body
    }

    /// The photo the card carries, only while the server takes one: one person's card only (a list goes without), or a
    /// list too with `improved` (cards-next Wave 2).
    var mediaPick: HolidayCardMediaPick {
        guard improved || recipient?.entries == nil, cards?.takesMemories == true else { return .none }
        var pick = attachments.pick
        // A photo card's photo goes as a still (cards-next 4.2: no Live Photo on a front).
        if isPhotoCard { pick.photoLive = nil }
        return pick
    }

    /// Who a greeting is for, on its label ("For Maya"): the person, or "you" for an address or a link.
    var greetingFor: String {
        if case let .person(_, name) = recipient { return name }
        return "you"
    }

    /// "Seal and send", from "Look it over" (or from step 4 when the look
    /// can't be shown). A refusal stays there with the server's sentence; a
    /// choice that closed meanwhile (the 7 a.m. pickup came) goes back to
    /// step 4 to pick again.
    func send() async {
        guard !sending else { return }
        requestId = requestId ?? UUID().uuidString.lowercased()
        guard let body = sendBody else { return }
        // Kept before the answer comes: a retry after the app was closed finds the card it stored.
        saveDraft()
        sending = true
        sendError = nil
        if step == .seal { previewError = nil }
        defer { sending = false }
        do {
            let response: SendHolidayCardResponse = try await answer(HolidayCardEndpoints.send(body))
            requestId = nil
            sent = response.card
            sentLink = response.link
            sentTravels = body.travel == true
            step = .sent
            tookBack = false
            HolidayCardDraftStore.clear()
            // The guidance card "It's on its way" follows in Mail, after the first letter or card.
            GuidanceCenter.shared.pend(.doneFirstLetter)
            // The free photo cards left (`improved`), for the next card. Not waited for: the card is on its way, and the
            // seal held until this read answered.
            if improved, body.photo != nil || body.voice != nil { Task { await rereadCards() } }
        } catch {
            if await wentEarlier(error) { return }
            // The stamps ran out meanwhile (another device sent a card): the stamp books open; the card stays as it is.
            if Self.refusalCode(error) == "STAMPS_REQUIRED" {
                showsStampBooks = true
                await stamps.refresh()
                return
            }
            // Its photo or greeting needs a bought stamp and none is left: the same, saying why.
            if await needsBoughtStamp(error) { return }
            // A card that travels needs the sender's town: asked once, then sealed again.
            if needsTown(error, retry: { [weak self] in self?.sealOrSend() }) { return }
            let sentence = Self.refusal(error, fallback: "Couldn’t send your card just now. Try again in a moment.")
            let closed = Self.refusalCode(error) == "CARD_ARRIVAL_CLOSED"
            guard closed || step == .seal else {
                sendError = sentence
                return
            }
            // Step 4 says why, under its choices.
            previewError = sentence
            step = .seal
            if closed { await readOpenArrivals() }
        }
    }

    /// The arrivals open now, read again after one closed: a person's by
    /// their clock, an email's from the season's answer. A failure keeps
    /// what's shown.
    private func readOpenArrivals() async {
        if recipient?.isEmail == false {
            readTheirs()
            return
        }
        guard let response: HolidayCardsResponse = try? await api.request(HolidayCardEndpoints.cards()) else { return }
        state = .loaded(response)
        if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
    }

    func takeBack() async {
        confirmsTakeBack = false
        guard let card = today, !takingBack else { return }
        takingBack = true
        takeBackError = nil
        defer { takingBack = false }
        do {
            let _: TakeBackHolidayCardResponse = try await answer(HolidayCardEndpoints.takeBack(cardId: card.id))
            tookBack = true
            takenBackNote = card.noStamp ? "You took your card back." : nil
            startOver()
            // Today's card is free again.
            await fetch()
        } catch {
            takeBackError = Self.refusal(error, fallback: "Couldn’t take your card back just now. Try again in a moment.")
        }
    }

    /// "Send this card to someone else" (experience plan Part 6): a new card on step 1 with the same picture and the
    /// saved signature; the note starts empty and when it comes is asked again.
    func sendThisCardAgain() {
        let picture = designId
        // A photo card's file went with that card: the studio opens empty (cards-next 4.2).
        if isPhotoCard {
            startOver()
            makesPhotoCard = true
            return
        }
        startOver()
        designId = picture
        keepsPicture = picture != nil
        // With `improved`, the picture is kept, so the card starts at Who it's for.
        if improved, picture != nil { step = .to }
    }

    /// Another card can go now: a stamp left (or by link, with none), or without stamps, today's card not used
    /// (experience plan Part 6).
    var canSendAnother: Bool {
        guard let cards, cards.open else { return false }
        guard cards.postageEnabled else { return today == nil }
        return cards.linkFree || (stamps.balance?.available ?? cards.stamps?.available ?? 0) > 0
    }

    /// Everything written goes, and the next card starts on step 1 with a
    /// request ID of its own.
    func startOver() {
        keepsPicture = false
        HolidayCardDraftStore.clear()
        requestId = nil
        listIds = [:]
        listed = []
        listPreview = nil
        listResults = nil
        listTakenBack = []
        listTakeBackError = nil
        sent = nil
        preview = nil
        lookUnavailable = false
        recipient = nil
        theirs = nil
        designId = nil
        message = ""
        if let savedSignature { signature = savedSignature }
        attachments.reset()
        photoFront = nil
        photoCardSource = nil
        arrival = nil
        query = ""
        email = ""
        byEmail = false
        byLink = false
        linkName = ""
        travels = travelStartsOn
        sentTravels = false
        step = firstStep
    }

    // MARK: - Saved signature

    /// The account keeps one signature for the next cards (GET /cards `signature.saves`).
    var signatureSaves: Bool {
        cards?.signature?.saves == true
    }

    /// The card is signed with the account's saved signature.
    var signedWithSaved: Bool {
        signature != nil && signature == savedSignature
    }

    /// Signed on the pad: this card takes it, and with "Keep this signature" ticked the account keeps it too.
    func signed(_ new: CardSignature, keep: Bool) {
        signature = new
        keepSignatureFailed = false
        guard keep, signatureSaves, new != savedSignature else { return }
        Task { await keepSignature(new) }
    }

    private func keepSignature(_ new: CardSignature) async {
        do {
            let kept: CardSignatureBody = try await api.request(HolidayCardEndpoints.saveSignature(new))
            savedSignature = kept.signature
        } catch {
            keepSignatureFailed = true
        }
    }

    /// Forgets the saved signature (this card keeps its own); false when the server couldn't.
    func forgetSavedSignature() async -> Bool {
        do {
            _ = try await api.request(HolidayCardEndpoints.forgetSignature())
            savedSignature = nil
            return true
        } catch {
            return false
        }
    }

    /// This card already went with an earlier try whose answer was lost: show
    /// the card it sent, or, once it was taken back, say so and start a new
    /// card. True when it was one of those.
    private func wentEarlier(_ error: any Error) async -> Bool {
        switch Self.refusalCode(error) {
        case "CARD_REQUEST_SENT":
            guard let card = Self.storedCard(error) else { return false }
            requestId = nil
            HolidayCardDraftStore.clear()
            sent = card
            preview = nil
            tookBack = false
            step = .sent
        case "CARD_TAKEN_BACK":
            takenBackNote = Self.refusal(error, fallback: "You took this card back.")
            startOver()
            await fetch()
        default:
            return false
        }
        sendError = nil
        previewError = nil
        return true
    }

    /// A card answer (`answer(_:api:)`).
    private func answer<Response: Decodable>(_ endpoint: Endpoint) async throws -> Response {
        try await Self.answer(endpoint, api: api)
    }
}

// MARK: - A list (digital stamps on)

extension HolidayCardFlowViewModel {
    /// How many one card can go to at once; more than one: a list.
    var maxRecipients: Int {
        cards?.maxRecipients ?? 1
    }

    var listIsFull: Bool {
        listed.count >= maxRecipients
    }

    func isListed(_ entry: HolidayCardRecipient) -> Bool {
        listed.contains { $0.key == entry.key }
    }

    /// A person from the search onto the list, or off it again (also a chip's ×).
    func toggle(_ entry: HolidayCardRecipient) {
        if let index = listed.firstIndex(where: { $0.key == entry.key }) {
            listed.remove(at: index)
        } else if !listIsFull {
            listed.append(entry)
        }
    }

    /// The address typed onto the list, and back to the name search.
    func addEmail() {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isEmail(address) else { return }
        if !isListed(.email(address)), !listIsFull { listed.append(.email(address)) }
        email = ""
        byEmail = false
    }

    /// Step 1 done: one on the list goes as today's single card, two or more as a list.
    func continueWithList() {
        guard let first = listed.first else { return }
        choose(listed.count == 1 ? first : .list(listed))
    }

    /// The request ID of this person's or address's card on the list.
    func listId(_ entry: HolidayCardRecipient) -> String {
        if let id = listIds[entry.key] { return id }
        let id = UUID().uuidString.lowercased()
        listIds[entry.key] = id
        return id
    }

    /// The person or address on the list whose card has this request ID (once the list was looked over or sent).
    func listEntry(requestId: String) -> HolidayCardRecipient? {
        recipient?.entries?.first { listIds[$0.key] == requestId }
    }

    /// The list's first card that can go: who it's for (Look it over shows it as they'll see it).
    var listFirst: HolidayCardRecipient? {
        guard let ready = listPreview?.recipients.first(where: { $0.status == "ready" }) else { return nil }
        return listEntry(requestId: ready.requestId)
    }

    /// The list as it stands, every card with its own request ID.
    private func listBody() -> SendHolidayCardListBody? {
        guard let entries = recipient?.entries, let design, let arrival else { return nil }
        let recipients: [SendHolidayCardListBody.Recipient] = entries.compactMap { entry in
            switch entry {
            case let .person(userId, _): .init(to: .person(userId: userId), requestId: listId(entry))
            case let .email(address): .init(to: .email(address), requestId: listId(entry))
            case .link, .list: nil
            }
        }
        var body = SendHolidayCardListBody(
            design: design.id,
            message: message.trimmingCharacters(in: .whitespacesAndNewlines),
            arrival: arrival,
            recipients: recipients,
            signature: cards?.signature == nil ? nil : signature,
            media: mediaPick,
            // Each address keeps the list's choice, worded with all four (else the older mapping).
            emailsKeepArrival: cards?.emailAllArrivals == nil ? nil : true
        )
        body.travel = letsTravel ? true : nil
        body.front = isPhotoCard ? photoFront : nil
        return body
    }

    /// "Look it over" for a list: every card's line, and the first card that
    /// can go as its person will see it. A refusal of the whole list (the
    /// season closed, say) stays on step 4. With `opens` false the check runs
    /// and step 5 opens only when a card on the list won't go, since that page
    /// shows each person's line (experience plan 5.1). True when every card
    /// on the list can go.
    private func lookOverList(opens: Bool) async -> Bool {
        guard let body = listBody() else { return false }
        saveDraft()
        previewing = true
        previewError = nil
        defer { previewing = false }
        do {
            let look: HolidayCardListPreview = try await answer(HolidayCardEndpoints.previewList(body))
            listPreview = look
            sendError = nil
            let allGo = look.needed > 0 && look.recipients.allSatisfy { $0.status == "ready" }
            if opens || !allGo { step = .look }
            return allGo
        } catch {
            if needsTown(error, retry: { [weak self] in Task { await self?.lookItOver(opens: opens) } }) { return false }
            previewError = Self.refusal(error, fallback: "Couldn’t show your cards just now. Try again in a moment.")
            if improved { await needsBoughtStamp(error) }
            return false
        }
    }

    /// "Seal and send" for a list, card by card; again ("Send the rest") with
    /// the same request IDs, so only the cards that didn't go can go. Too few
    /// stamps: nothing went, and the stamp books open saying how many more
    /// these cards need.
    func sendList() async {
        guard !sending, let body = listBody() else { return }
        saveDraft()
        sending = true
        sendError = nil
        defer { sending = false }
        do {
            let response: SendHolidayCardListResponse = try await answer(HolidayCardEndpoints.sendList(body))
            listResults = response.results
            listPreview = nil
            tookBack = false
            sentTravels = body.travel == true
            step = .sent
            HolidayCardDraftStore.clear()
            if improved, body.photo != nil || body.voice != nil { Task { await rereadCards() } }
        } catch {
            if needsTown(error, retry: { [weak self] in self?.sealOrSend() }) { return }
            // Its photo or greeting needs more bought stamps than are left (`improved`): the server's sentence says
            // how many, and the stamp books open.
            if improved, Self.refusalCode(error) == "CARD_MEDIA_NEEDS_STAMP" {
                sendError = Self.refusal(error, fallback: HolidayCardMediaRow.needsStampLine)
                await needsBoughtStamp(error)
                return
            }
            guard Self.refusalCode(error) == "STAMPS_REQUIRED" else {
                sendError = Self.refusal(error, fallback: "Couldn’t send your cards just now. Try again in a moment.")
                return
            }
            let counts = Self.stampCounts(error)
            await stamps.refresh()
            let needed = counts.needed ?? body.recipients.count
            stampShort = StampShort(cards: needed, missing: max(1, needed - (counts.available ?? stamps.balance?.available ?? 0)))
            showsStampBooks = true
        }
    }

    /// "Get stamps to send" on a list's look: the stamp books, saying how many more these cards need.
    func getStampsForList() {
        let needed = listPreview?.needed ?? 0
        stampShort = StampShort(cards: needed, missing: max(1, needed - (stamps.balance?.available ?? 0)))
        showsStampBooks = true
    }

    /// One card on a sent list taken back: its stamp comes back.
    func takeBackFromList(_ card: SentHolidayCard) async {
        guard listTakingBack == nil else { return }
        listTakingBack = card.id
        listTakeBackError = nil
        defer { listTakingBack = nil }
        do {
            let _: TakeBackHolidayCardResponse = try await answer(HolidayCardEndpoints.takeBack(cardId: card.id))
            listTakenBack.insert(card.id)
            await stamps.refresh()
            // A card taken back hands its free photo card back (`improved`).
            if improved { await rereadCards() }
        } catch {
            listTakeBackError = (card.id, Self.refusal(error, fallback: "Couldn’t take your card back just now. Try again in a moment."))
        }
    }
}

// MARK: - The draft (memories plan section 2 "Drafts")

extension HolidayCardFlowViewModel {
    /// The account whose draft this is.
    private var draftUser: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// The card as it would be kept now: nil when there's nothing to keep (nothing chosen or written yet, or it went).
    /// An upload is kept by reference once it's stored; one still uploading or refused is not.
    var draft: HolidayCardDraft? {
        guard let user = draftUser, step != .sent, sent == nil, listResults == nil,
              recipient != nil || designId != nil || !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return nil }
        let photo = attachments.photo
        let voice = attachments.voice
        return HolidayCardDraft(
            user: user,
            step: (step == .look ? HolidayCardStep.seal : step).rawValue,
            to: recipient.map(HolidayCardDraft.Recipient.init),
            designId: designId,
            message: message,
            signature: signature,
            photo: photo?.status == .ready ? photo?.stored : nil,
            photoAlt: photo?.status == .ready ? attachments.photoAlt : "",
            voice: voice?.status == .ready ? voice?.stored : nil,
            arrival: arrival?.rawValue,
            requestId: requestId,
            listIds: listIds,
            linkName: linkEnvelopeName,
            front: isPhotoCard ? photoFront : nil
        )
    }

    /// Kept as it changes, and gone once there's nothing to keep.
    func saveDraft() {
        guard draftRead else { return }
        if let draft { HolidayCardDraftStore.save(draft) } else { HolidayCardDraftStore.clear() }
    }

    /// The card being written, back after the system closed the app: once, when the cards first load, while sending is
    /// open. Look it over comes back as Seal it for the day, which looks again; the request ID comes back with it, so
    /// a send whose answer was lost finds the card it stored.
    private func restoreDraftOnce() {
        guard !draftRead, let cards else { return }
        draftRead = true
        // A new card starts with the saved signature beside FROM; a draft brought back keeps its own.
        if let savedSignature { signature = savedSignature }
        guard !openedOnPurpose, cards.open, let user = draftUser, let kept = HolidayCardDraftStore.read(user: user) else { return }
        if let to = kept.to?.recipient {
            recipient = to
            listed = to.entries ?? (to.isLink ? [] : [to])
        }
        // A photo card comes back with its frame and line while the server still offers one (cards-next 4.2), and only
        // with its photo: kept while the upload was still going or had failed, it has none, and comes back as no card
        // picked (the note and who it's for stay).
        let photoCardHere = kept.front != nil && kept.photo != nil && kept.designId != nil && kept.designId == photoCardSpec?.design
        let designHere = photoCardHere || (kept.designId.map(cards.sendsNow) ?? false)
        if designHere { designId = kept.designId }
        // A style the server no longer offers (or this build can't draw) comes back as its fallback frame.
        if photoCardHere, let front = kept.front {
            let offered = front.style.map { id in photoCardStyles.contains { $0.id == id } } ?? true
            photoFront = offered ? front : CardFront(frame: front.frame, caption: front.caption)
        }
        message = String(kept.message.prefix(cards.messageLimit))
        signature = kept.signature
        attachments.restore(photo: kept.photo, alt: kept.photoAlt, voice: kept.voice)
        arrival = kept.arrival.flatMap(HolidayCardArrival.init(rawValue:))
        requestId = kept.requestId
        listIds = kept.listIds
        linkName = kept.linkName ?? ""
        if recipient == nil {
            // With `improved` a new card starts at Pick a card; a picture already picked goes on to Who it's for.
            step = improved && !designHere ? .pick : .to
        } else if !designHere {
            step = .pick
        } else {
            let keptStep = HolidayCardStep(rawValue: kept.step) ?? .write
            step = keptStep == .look || keptStep == .sent ? .seal : keptStep
        }
        guard recipient != nil else { return }
        readTheirs()
        if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
    }
}

// MARK: - A card the assistant put together

extension HolidayCardFlowViewModel {
    /// Once the cards have loaded: the draft's picture, person or address, note and arrival, chosen as the person's own
    /// picks are. Signing, a photo or greeting, stamps and "Seal and send" stay theirs. A draft in a thread can be old:
    /// a picture that can't go any more leaves Pick a card, the rest kept, and with sending closed, or today's card
    /// already sent, the screen says so. True when there was one.
    private func takeAssistantDraft() -> Bool {
        guard let drafted = assistantDraft, let cards else { return false }
        assistantDraft = nil
        guard cards.open, HolidayCardWords.today(cards) == nil else { return true }
        recipient = drafted.to
        if maxRecipients > 1 {
            listed = [drafted.to]
        } else if case let .email(address) = drafted.to {
            (byEmail, email) = (true, address)
        }
        message = String(drafted.message.prefix(cards.messageLimit))
        arrival = drafted.arrival.flatMap(HolidayCardArrival.init(rawValue:))
        looksOverDraft = design != nil
        step = design != nil ? .seal : .pick
        readTheirs()
        return true
    }

    /// Then Look it over, where the person sees the card as it will arrive (its arrival while that's still open for who
    /// it's for, else the first that is). A refusal stays on Seal it for the day with the server's sentence, and a card
    /// that would first ask where it starts its travels waits there too, as on the web.
    private func lookOverAssistantDraft() async {
        guard looksOverDraft else { return }
        looksOverDraft = false
        await theirsTask?.value
        if arrival.map({ !arrivals.contains($0) }) ?? true { arrival = arrivals.first }
        if step == .seal, !letsTravel || startTown != nil { await lookItOver() }
    }
}

extension HolidayCardFlowViewModel {
    /// `needed` and `available` from a list's 402 STAMPS_REQUIRED answer.
    static func stampCounts(_ error: any Error) -> (needed: Int?, available: Int?) {
        let body: String? = switch error as? APIError {
        case let .clientError(_, body): body
        case let .server(_, body): body
        default: nil
        }
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return (nil, nil) }
        return (json["needed"] as? Int, json["available"] as? Int)
    }

    /// A card answer: the decoded body, or the server's own sentence for a
    /// card it turned down (a limit, a choice that closed, someone it can't
    /// reach), which a 403 or 404 carries too. Sent's take-back reads it too.
    static func answer<Response: Decodable>(_ endpoint: Endpoint, api: APIClient) async throws -> Response {
        let reply = try await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true)
        guard (200..<300).contains(reply.response.statusCode) else {
            let text = String(data: reply.data, encoding: .utf8)
            throw HolidayCardRefusal(
                sentence: Self.serverSentence(text), code: Self.serverCode(text), status: reply.response.statusCode
            )
        }
        do {
            return try JSONDecoder().decode(Response.self, from: reply.data)
        } catch {
            throw APIError.decoding(underlying: error)
        }
    }

    // MARK: Words

    /// The server's sentence from a card's error answer (`{ error, code }`),
    /// or what's wrong when the card failed its field checks (an email
    /// address the server doesn't take, say `name@example.test`).
    static func serverSentence(_ body: String?) -> String? {
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let field = (json["details"] as? [[String: Any]])?.first {
            if field["field"] as? String == "to.email" {
                return "That email address doesn’t look right. Go back to “Who it’s for” and check it."
            }
            if let message = (field["message"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !message.isEmpty {
                return message
            }
        }
        guard json["code"] is String,
              let sentence = (json["error"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !sentence.isEmpty else { return nil }
        return sentence
    }

    /// The code of a card's error answer (`CARD_ARRIVAL_CLOSED`, …).
    static func serverCode(_ body: String?) -> String? {
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["code"] as? String
    }

    /// The code of a refusal, however it came (a 403 or 404 the card
    /// answer reads, or another 4xx or 5xx the client throws).
    static func refusalCode(_ error: any Error) -> String? {
        if let refusal = error as? HolidayCardRefusal { return refusal.code }
        switch error as? APIError {
        case let .clientError(_, body):
            return serverCode(body)
        case let .server(_, body):
            return serverCode(body)
        default:
            return nil
        }
    }

    /// The card a `CARD_REQUEST_SENT` answer carries: the one an earlier try
    /// of this draft sent.
    static func storedCard(_ error: any Error) -> SentHolidayCard? {
        guard case let .clientError(_, body) = error as? APIError, let data = body?.data(using: .utf8) else { return nil }
        return (try? JSONDecoder().decode(SendHolidayCardResponse.self, from: data))?.card
    }

    /// The server can't show the look: it has no Look it over yet (a 404
    /// without the server's code, as a server from before it answers), or
    /// its answer can't be read. Sending still works there.
    static func lookIsUnavailable(_ error: any Error) -> Bool {
        if let refusal = error as? HolidayCardRefusal { return refusal.status == 404 && refusal.code == nil }
        if case .decoding = error as? APIError { return true }
        return false
    }

    /// What to say when a send or a take-back didn't go: the server's own
    /// sentence when it gave one, else offline or "try again".
    static func refusal(_ error: any Error, fallback: String) -> String {
        if let refusal = error as? HolidayCardRefusal { return refusal.sentence ?? fallback }
        switch error as? APIError {
        case .transport:
            return "You’re offline. Check your connection and try again."
        case let .clientError(_, body):
            return serverSentence(body) ?? fallback
        case let .server(_, body):
            return serverSentence(body) ?? fallback
        default:
            return fallback
        }
    }

    /// Why the cards couldn't load, or a search didn't answer.
    static func loadFailure(_ error: any Error) -> String {
        switch error as? APIError {
        case .transport:
            "You’re offline. Check your connection and try again."
        case .notFound:
            "Christmas cards aren’t available right now. Try again later."
        default:
            "Pantopus is having trouble just now. Try again in a moment."
        }
    }
}

/// A card the server turned down, with its sentence and code when it gave them.
struct HolidayCardRefusal: Error {
    let sentence: String?
    var code: String?
    /// The answer's status (a 403 or a 404).
    var status: Int?
}

/// Whether "Send {first name} a card" shows on a card's table (plan Part 3): sending is open for the season, and the
/// server would take a card to them now (the arrivals check runs the send's own person checks: neither has blocked
/// the other, and their account is still here).
enum HolidayCardSendBack {
    static func isOpen(to userId: String, api: APIClient = .shared) async -> Bool {
        guard let cards: HolidayCardsResponse = try? await api.request(HolidayCardEndpoints.cards()), cards.open else {
            return false
        }
        let arrivals: HolidayCardArrivalsFor? = try? await api.request(HolidayCardEndpoints.arrivals(toUserId: userId))
        return arrivals != nil
    }
}
