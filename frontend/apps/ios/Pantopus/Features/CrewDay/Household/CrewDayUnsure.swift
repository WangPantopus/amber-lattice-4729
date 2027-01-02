//
//  CrewDayUnsure.swift
//  Pantopus
//
//  The note of one tap that takes money: written down before the tap goes out, and there until the server says how it ended.
//

import CryptoKit
import Foundation

struct CrewDayUnsure: Codable, Equatable {
    /// The tap's own number. It goes with the request, and only what became of this number ends "not known".
    private(set) var id = UUID()
    /// What it is about: `pay`, `card`, `hold`, `looks_good`, `case_accept`, `approve_extra`, `yes` to the crew's date, `dates`,
    /// one of theirs picked, or `instead`, another open day of theirs.
    let key: String
    /// The approval on the bank's own page is a tap of its own: that moves money too.
    let isApproval: Bool
    /// Whose tap it was: nobody else on this device reads of it.
    let account: String
    /// For the bank's approval: a print of the card, the sum and the hold it was opened for. It says nothing of them itself.
    private(set) var card: String?
    /// The server took its number. Else the visit's own page decides what became of it.
    var isNumbered: Bool
    /// How it ended is certain, but something of the visit is still being asked: no other tap until the server allows one.
    var isOver = false
    /// The server can say where the visit stands but cannot confirm this card change.
    var statusOnly = false
    /// An approval whose bank page closed with a yes. Without one nobody knows of a yes, and the visit is only read.
    var bankSaidYes = false
    /// The server has answered the finishing check of a hold or a payment, or the visit was read where nobody heard of the bank's
    /// yes, and it still asks: another card may be used too.
    var isHeard = false
    /// Older numbered notes also set isOver on a neutral refusal. Only a matched terminal result can distinguish them.
    var checkedCardResult: Bool?
    /// Another tap is allowed, but the refusal that said so carried no visit: the page still shows the old terms. The note goes
    /// with the next visit that comes.
    var waitsForPage = false
    /// The bank has said since that it took nothing, while its end isn't told yet: a yes to a lower price may follow it.
    var bankAnswered: Bool?
    /// Something is stored, and nobody can say what: no tap that takes money until the person has checked again.
    private(set) var isUnreadable = false
    /// Where the whole file couldn't be read: the visits for which somebody has checked again.
    private var checked: [String]?

    private static let noNumber = UUID(uuidString: "00000000-0000-0000-0000-000000000000") ?? UUID()

    /// By the last part of the address each one goes to.
    static let taps = [
        "pay": "pay", "card": "card", "hold": "card", "looks_good": "looks-good", "case_accept": "problem-answer",
        "approve_extra": "extra-answer", "yes": "ask-answer", "dates": "new-date",
        "instead": "instead"
    ]
    /// A yes to a date is noted only where the server takes its number. For an older one the page stays as it was.
    private static let onlyNumbered: Set = ["yes", "dates", "instead"]
    /// The actions on the page that lead to such a tap.
    static let buttons = Set(taps.keys).union(["fix_card", "pick_date"])

    static func notes(_ key: String, _ visit: CrewDayVisitDTO?) -> Bool {
        guard let tap = taps[key] else { return false }
        return !onlyNumbered.contains(key) || visit?.tries?.contains(tap) == true
    }

    @MainActor
    init(key: String, visit: CrewDayVisitDTO?, isApproval: Bool = false, isPlain: Bool = false) {
        (self.key, self.isApproval, account) = (key, isApproval, Self.me)
        let tap = isApproval ? "card-check" : Self.taps[key]
        isNumbered = !isPlain && tap.map { visit?.tries?.contains($0) == true } ?? false
        card = isApproval ? visit.flatMap(Self.print) : nil
    }

    /// The server's own code for what a new card would mean is another one after every card, sum and hold. Without that code
    /// nobody can say that it is still the same card: nil, which equals nothing.
    private static func print(_ visit: CrewDayVisitDTO) -> String? {
        guard let shown = visit.yes?.card?.shown, !shown.isEmpty else { return nil }
        let parts = [visit.agreement?.cardText ?? "", "\(visit.pay?.totalCents ?? visit.agreement?.totalCents ?? 0)", shown]
        return SHA256.hash(data: Data(parts.joined(separator: "|").utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    /// The visit still has the card and the hold that the bank's page was opened for. Else its word is about another one.
    func isAbout(_ visit: CrewDayVisitDTO?) -> Bool {
        guard let card, let now = visit.flatMap(Self.print) else { return false }
        return card == now
    }

    private init(id: UUID?, key: String, account: String, isNumbered: Bool, isApproval: Bool) {
        (self.key, self.account, self.isNumbered, self.isApproval) = (key, account, isNumbered, isApproval)
        self.id = id ?? Self.noNumber
    }

    /// An unreadable note is always this one: it has no number of its own, and none is made up.
    private init(unreadable account: String) {
        self.init(id: nil, key: "", account: account, isNumbered: false, isApproval: false)
        isUnreadable = true
    }

    /// An older form keeps what it says. Its number counts only where it says that the server got it.
    init(from decoder: any Decoder) throws {
        let fields = try? decoder.container(keyedBy: CodingKeys.self)
        func read<Value: Decodable>(_ key: CodingKeys) -> Value? {
            try? fields?.decodeIfPresent(Value.self, forKey: key)
        }
        let number: UUID? = read(.id)
        let (key, account) = (read(.key) ?? "", read(.account) ?? "")
        let isNumbered = read(.isNumbered) ?? false
        guard !key.isEmpty, !account.isEmpty, number != nil || !isNumbered else {
            self.init(unreadable: account)
            checked = read(.checked)
            return
        }
        self.init(id: number, key: key, account: account, isNumbered: isNumbered, isApproval: read(.isApproval) ?? false)
        isOver = read(.isOver) ?? false
        statusOnly = read(.statusOnly) ?? false
        bankSaidYes = read(.bankSaidYes) ?? false
        isHeard = read(.isHeard) ?? false
        checkedCardResult = read(.checkedCardResult)
        waitsForPage = read(.waitsForPage) ?? false
        bankAnswered = read(.bankAnswered)
        card = read(.card)
    }

    var isCardChange: Bool {
        !isApproval && (key == "card" || key == "hold")
    }

    /// A payment or an action elsewhere cannot answer an unresolved change of card. Without a number the page decides, as ever.
    var needsCardStatus: Bool {
        isNumbered && isCardChange && (statusOnly || !isOver || (!waitsForPage && checkedCardResult != true))
    }

    /// The bank approved it, no number went with it, and the server's word for that got lost: the person may have it finished.
    var finishes: Bool {
        isApproval && !isNumbered && bankSaidYes && card != nil
    }

    /// A hold or a payment whose finishing check was answered leaves the home both ways, and so does one of whose bank nobody heard,
    /// once the visit was read and still asks for the same. An extra keeps its own two answers.
    var leavesOtherCard: Bool {
        isApproval && !isNumbered && card != nil && key != "approve_extra" && isHeard
    }

    /// A payment of finished work that went out without a number: only the server's word on the visit ends it.
    var isPlainPay: Bool {
        !isNumbered && !isApproval && (key == "pay" || key == "card")
    }

    /// The bank's page for a payment of finished work was cut off before the bank said yes, and the server says that the bank still
    /// waits for the approval. Then "Pay" may be pressed again: the server ends that payment first and asks the bank anew. After
    /// "Use another card" only where the page names that very card, for the same sum.
    func mayPayAnew(on visit: CrewDayVisitDTO) -> Bool {
        guard isApproval, !isNumbered, !bankSaidYes, visit.paymentNeedsApproval == true, let pay = visit.payBeside("pay") else {
            return false
        }
        if key == "pay" { return true }
        guard key == "card", isAbout(visit), let card = pay.cardLast4, !card.isEmpty else { return false }
        return pay.text.contains(card)
    }

    /// Nothing of the visit's price is taken by it: the card is held, for a date too.
    var isHold: Bool {
        ["hold", "approve_extra", "yes", "dates", "instead"].contains(key)
    }

    var finishTitle: String {
        if !bankSaidYes { return isHold ? "Finish with this card" : "Finish this payment" }
        return isHold ? "Finish approving the card" : "Finish the approved payment"
    }

    func finishLine(_ cents: Int) -> String {
        let sum = CrewDayMoney.text(cents)
        // The app closed before the bank's page said how it ended.
        if !bankSaidYes {
            return isHold ? "Your bank may have approved this card for \(sum). This may hold it now."
                : "Your bank may have said yes. This may take your payment of \(sum) now."
        }
        return isHold ? "Your bank approved this card for \(sum). This may hold it now."
            : "Your bank said yes. This may take your payment of \(sum) now."
    }

    /// Above that line.
    var onceMoreWords: String {
        guard bankSaidYes else { return "We didn't hear what your bank said." }
        return isHold ? "Your card isn't held yet." : "Your payment isn't through yet."
    }

    static let cardStatus = "We can't confirm this card change. Check the visit before doing anything else."

    var title: String {
        if leavesOtherCard { return isHold ? "Your card still needs approval" : "Your payment hasn't gone through yet" }
        if needsCardStatus || (isNumbered && isCardChange && isOver && !waitsForPage) { return "Check this visit" }
        return switch key {
        case "approve_extra": "Check before you approve it again"
        case "hold": "Check before you try again"
        case "yes", "dates", "instead": "Check before you choose a date again"
        default: "Check before you pay again"
        }
    }

    var words: String {
        if isUnreadable {
            return "This phone noted an earlier step here and can't read it any more. \(please) Check how this visit stands first."
        }
        if waitsForPage { return "This page is from before your last tap. Check again to see how it stands now." }
        if leavesOtherCard {
            guard bankSaidYes else { return "\(onceMoreWords) You can use another card." }
            return isHold ? "Your bank approved this card, but the hold isn't there yet. Finish approving it, or use another card."
                : "Your bank approved this payment, but it isn't there yet. Finish it, or use another card."
        }
        if finishes { return "Your \(isHold ? "card" : "payment") is being checked. This can take a few minutes." }
        if isOver { return "Something about this visit is still being checked. \(please)" }
        return switch key {
        case "approve_extra":
            "We didn't hear back, so we can't say yet whether you approved the extra work. \(please)"
        case "hold":
            "We didn't hear back, so we can't say yet whether your new card was taken. \(please)"
        case "yes", "dates", "instead":
            "We didn't hear back, so we can't say yet whether your visit has its new date. \(please)"
        default:
            isPlainPay ? "We don't know yet whether your payment went through. Please don't pay again. Check again in a moment."
                : "We didn't hear back, so we can't say yet whether you paid. \(please)"
        }
    }

    /// The server's sentence, where there is one. How a tap ended doesn't say why there is no button yet: that comes after it.
    func saying(_ text: String?) -> String {
        if needsCardStatus { return text ?? Self.cardStatus }
        if isNumbered, isCardChange, isOver, !waitsForPage, let text { return text }
        guard let text else { return words }
        return isOver ? "\(text) \(words)" : text
    }

    var please: String {
        switch key {
        case "approve_extra": "Please don't approve it again yet."
        case "hold": "Please don't try again yet."
        case "yes", "dates", "instead": "Please don't choose one again yet."
        default: "Please don't pay again yet."
        }
    }

    /// Whether this visit still asks for the same tap.
    func isOffered(by visit: CrewDayVisitDTO) -> Bool {
        let keys = Set(visit.actions.map(\.key))
        return switch key {
        case "pay", "card": visit.payBeside("pay") != nil || (visit.status == "payment_failed" && keys.contains("fix_card"))
        case "hold": keys.contains("fix_card")
        case "case_accept": visit.problem?.can?.answer == true
        case "dates": keys.contains("pick_date")
        case "yes": Self.offersDate(visit)
        case "instead": !visit.instead.isEmpty
        default: keys.contains(key)
        }
    }

    /// The app closed before it asked how the bank's approval went, and the visit still asks for the payment: it is asked once
    /// more, with a new number. Only where the server closed this very number and allows another.
    func asksBankAgain(_ attempt: CrewDayTryDTO?, _ visit: CrewDayVisitDTO) -> Bool {
        isApproval && isNumbered && attempt?.isOf(id) == true && attempt?.known == true && attempt?.again == true
            && attempt?.outcome == "void" && Self.asks(visit) && isAbout(visit)
    }

    /// Whether anything on it takes money or a card: none of that before this tap's end is known.
    static func asks(_ visit: CrewDayVisitDTO) -> Bool {
        visit.payBeside("pay") != nil || visit.problem?.can?.answer == true || offersDate(visit)
            || visit.actions.contains { ["fix_card", "looks_good", "approve_extra", "pick_date"].contains($0.key) }
    }

    /// The crew agreed to a date, and the home's yes moves the visit and its hold.
    private static func offersDate(_ visit: CrewDayVisitDTO) -> Bool {
        visit.asks.contains { $0.isLive && $0.asksCard }
    }

    /// Taps that are on their way from this app right now, whichever page sent them. Nobody asks about one before it is back:
    /// settling a number that hasn't arrived yet closes it.
    @MainActor private(set) static var underWay: Set<UUID> = []

    @MainActor
    static func went(_ old: CrewDayUnsure?, _ new: CrewDayUnsure?) {
        if let old { underWay.remove(old.id) }
        if let new { underWay.insert(new.id) }
    }

    @MainActor var isUnderWay: Bool {
        Self.underWay.contains(id)
    }

    /// Those that wait for the bank's own page, with nothing sent yet. No page asks about one by itself, but the person may: the
    /// bank's page may have gone with its window and never say how it ended.
    @MainActor static var atBank: Set<UUID> = []

    @MainActor var mayBeAsked: Bool {
        !isUnderWay || Self.atBank.contains(id)
    }

    /// Both visits have a code to compare.
    func canTell(_ visit: CrewDayVisitDTO?) -> Bool {
        card != nil && visit.flatMap(Self.print) != nil
    }

    // MARK: On this device

    private static let file = CrewDayNoteFile()
    /// Read, compared and written in one step, whoever else is at it.
    private static let step = NSLock()

    /// Where a file with broken bytes leaves its one note: it stands for every visit.
    private static let anyVisit = "*"

    /// Nil where there is a file that can't be read now. Broken bytes are a note that nobody can read, never none.
    private static var all: [String: CrewDayUnsure]? {
        guard let data = file.read() else { return file.isThere ? nil : [:] }
        return (try? JSONDecoder().decode([String: CrewDayUnsure].self, from: data)) ?? [anyVisit: CrewDayUnsure(unreadable: "")]
    }

    /// What stands there for this visit and person.
    private static func note(in notes: [String: CrewDayUnsure], for visit: String, of account: String) -> CrewDayUnsure? {
        if let there = notes[visit], there.account == account || (there.isUnreadable && there.account.isEmpty) { return there }
        guard let any = notes[anyVisit], any.checked?.contains("\(account) \(visit)") != true else { return nil }
        return CrewDayUnsure(unreadable: "")
    }

    /// False where the change isn't wanted for what stands there now, or this device couldn't keep it.
    @discardableResult
    private static func change(_ edit: (inout [String: CrewDayUnsure]) -> Bool) -> Bool {
        step.withLock {
            guard let before = all else { return false }
            var now = before
            guard edit(&now) else { return false }
            if now == before { return true }
            if now.isEmpty { return file.remove() }
            guard let data = try? JSONEncoder().encode(now) else { return false }
            return file.write(data)
        }
    }

    @MainActor private static var me: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    /// The person who tapped is the one who is signed in.
    @MainActor var isMine: Bool {
        !account.isEmpty && account == Self.me
    }

    @MainActor
    static func kept(for visit: String) -> CrewDayUnsure? {
        guard !me.isEmpty else { return nil }
        guard let all else { return CrewDayUnsure(unreadable: "") }
        return note(in: all, for: visit, of: me)
    }

    /// Certain that no note of this tap is on the device any more: another page of the visit had its end, with the visit.
    func isGone(from visit: String) -> Bool {
        !isUnreadable && (Self.all.map { !isSame($0[visit]) } ?? false)
    }

    /// Signing out leaves none, and another account none of the one before. An unreadable one that doesn't say whose it is stays.
    static func keepOnly(_ stays: (String) -> Bool) {
        change { notes in
            notes = notes.filter { ($0.value.isUnreadable && $0.value.account.isEmpty) || stays($0.value.account) }
            return true
        }
    }

    /// Puts a new tap down. True only when it is on this device: the write went through, and what is read back is this very tap.
    /// Never over another tap of the same person, but the one it follows.
    @MainActor
    func keep(for visit: String, after older: UUID? = nil) -> Bool {
        guard isMine else { return false }
        let isWritten = Self.change { notes in
            if let there = Self.note(in: notes, for: visit, of: account), there.isUnreadable || there.id != older { return false }
            notes[visit] = self
            return true
        }
        return isWritten && Self.kept(for: visit)?.id == id
    }

    /// What became of it, on its own note alone. A late answer never touches the note of another tap or another person.
    func update(for visit: String) {
        Self.change { notes in
            guard isSame(notes[visit]), statusOnly || notes[visit]?.statusOnly != true else { return false }
            notes[visit] = self
            return true
        }
    }

    func forget(for visit: String) {
        Self.change { notes in
            guard isSame(notes[visit]) else { return false }
            notes[visit] = nil
            return true
        }
    }

    /// An unreadable note goes only this way: the person checked again, and the visit was read after that.
    @MainActor
    static func setAside(for visit: String) -> Bool {
        let person = me
        return change { notes in
            guard note(in: notes, for: visit, of: person)?.isUnreadable == true else { return false }
            if notes[visit]?.isUnreadable == true { notes[visit] = nil }
            if var any = notes[anyVisit] {
                any.checked = (any.checked ?? []) + ["\(person) \(visit)"]
                notes[anyVisit] = any
            }
            return true
        }
    }

    private func isSame(_ other: CrewDayUnsure?) -> Bool {
        other?.id == id && other?.account == account
    }
}

/// A new card for a hold that went out without a number. Its lost answer closes nothing, but the next card reads the visit first,
/// also once the page or the app was closed meanwhile. It stands beside the visit's own note, and goes at sign-out like that one.
@MainActor
extension CrewDayUnsure {
    private static func plainCard(_ visit: String) -> String {
        "card \(visit)"
    }

    static func keepPlainCard(for visit: CrewDayVisitDTO) {
        var mark = CrewDayUnsure(key: "hold", visit: visit, isPlain: true)
        mark.card = print(visit)
        guard mark.isMine else { return }
        change { notes in
            notes[plainCard(visit.id)] = mark
            return true
        }
    }

    /// True as well where the device can't say.
    static func hasPlainCard(for visit: String) -> Bool {
        all.map { $0[plainCard(visit)]?.isMine == true } ?? true
    }

    static func forgetPlainCard(for visit: String) {
        change { notes in
            guard notes[plainCard(visit)]?.isMine == true else { return false }
            notes[plainCard(visit)] = nil
            return true
        }
    }

    /// It arrived, or nothing of the visit asks for a card any more.
    static func forgetPlainCard(on visit: CrewDayVisitDTO) {
        guard let mark = all?[plainCard(visit.id)], mark.canTell(visit) ? !mark.isAbout(visit) : !asks(visit) else { return }
        forgetPlainCard(for: visit.id)
    }
}
