//
//  HolidayCardNote.swift
//  Pantopus
//
//  The note on the back of a Christmas card, set by TextKit so each line
//  sits on one of the back's rules: fountain-pen blue italic serif, its size
//  and line pitch a share of the card's width (4.7% and 7.6%, as on the
//  web). The same view writes the note (no scrolling: a card holds what fits
//  on it, up to the letter limit) and reads it on the card page. On the card
//  table the pen starts large and steps down as the note grows (plan Part 1).
//

import SwiftUI
import UIKit

enum HolidayCardNote {
    /// The note's type size and line pitch, as shares of the card's width. The pen on the table's card is larger.
    static var size: CGFloat {
        LaunchFeatures.cardTable ? 0.06 : 0.047
    }

    static let pitch: CGFloat = 0.076

    /// Letters as the server counts them (code points).
    static func letters(_ text: String) -> Int {
        text.unicodeScalars.count
    }

    static func font(size: CGFloat) -> UIFont {
        if LaunchFeatures.cardTable { return CardTableType.pen(size) }
        let base = UIFont.systemFont(ofSize: size)
        let serif = base.fontDescriptor.withDesign(.serif) ?? base.fontDescriptor
        let italic = serif.withSymbolicTraits(.traitItalic) ?? serif
        return UIFont(descriptor: italic, size: size)
    }

    /// The note's type; on the card table, at one of the pen's sizes (`fit`, today's 6u pen by default).
    static func attributes(
        cardWidth: CGFloat,
        color: UIColor,
        fit: CardTableNoteLayout.Fit = .today
    ) -> [NSAttributedString.Key: Any] {
        let table = LaunchFeatures.cardTable
        let lineHeight = cardWidth * (table ? fit.pitch / 100 : pitch)
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
        style.lineBreakMode = .byWordWrapping
        let font = font(size: cardWidth * (table ? fit.size / 100 : size))
        guard table else {
            return [.font: font, .foregroundColor: color, .paragraphStyle: style]
        }
        // TextKit hangs a tall font's line from its descent; the card sets it in the middle of the line, as read.
        let middle = (lineHeight - (font.ascender - font.descender)) / 2
        return [.font: font, .foregroundColor: color, .paragraphStyle: style, .baselineOffset: middle]
    }
}

/// A note to read on the back of a card: in the pen with the key on, each word with its small shift and turn, as it
/// lies on the table.
struct HolidayCardReadNote: View {
    let text: String
    /// The card's number, for the writing's shifts and turns.
    var number: Int?
    let cardWidth: CGFloat
    /// A long note's first or second leaf (plan Part 9).
    var leaf: CardTableLeaf = .whole

    var body: some View {
        if LaunchFeatures.cardTable {
            Canvas(rendersAsynchronously: false) { context, _ in
                let unit = cardWidth / 100
                var page = context
                page.translateBy(x: -CardTableNoteLayout.left * unit, y: -CardTableNoteLayout.top * unit)
                CardTableNoteLayout(text: text, seed: number, u: unit, leaf: leaf).draw(in: page)
            }
            .blendMode(.multiply)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        } else {
            HolidayCardNoteText(text: .constant(text), cardWidth: cardWidth)
        }
    }
}

/// The note on its rules: written while `isEditable`, read otherwise.
struct HolidayCardNoteText: UIViewRepresentable {
    @Binding var text: String
    /// The width of the whole card (the type scales with it).
    let cardWidth: CGFloat
    var placeholder = ""
    var isEditable = false
    var limit = Int.max
    /// A compact bar over the on-screen keyboard with Done and "Seal it" (an iPad's desk, cards on big screens); nil
    /// keeps the keyboard bare, as on a phone.
    var keyboardBar: HolidayCardNoteKeyboardBar?

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> HolidayCardNoteView {
        let view = HolidayCardNoteView()
        view.editor.delegate = context.coordinator
        view.editor.isEditable = isEditable
        view.editor.isSelectable = isEditable
        view.isUserInteractionEnabled = isEditable
        if isEditable {
            view.editor.accessibilityLabel = "Your note on the back of the card"
            view.editor.accessibilityIdentifier = "sendCardNote"
            if keyboardBar != nil { view.editor.inputAccessoryView = context.coordinator.makeKeyboardBar() }
        } else {
            view.accessibilityElementsHidden = true
        }
        return view
    }

    func updateUIView(_ view: HolidayCardNoteView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.sealItem?.isEnabled = keyboardBar?.canSeal ?? false
        view.setStyle(cardWidth: cardWidth)
        if view.editor.text == text {
            context.coordinator.given = []
        } else if !context.coordinator.given.contains(text) {
            view.editor.attributedText = NSAttributedString(string: text, attributes: view.inkAttributes)
        }
        view.restyle()
        view.placeholderView.attributedText = NSAttributedString(string: placeholder, attributes: view.placeholderAttributes)
        view.placeholderView.isHidden = !text.isEmpty
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView _: HolidayCardNoteView, context _: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 0, height: proposal.height ?? 0)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: HolidayCardNoteText
        /// The keyboard bar's "Seal it", enabled while the note can be sealed.
        var sealItem: UIBarButtonItem?
        /// The words given on as they were typed, until the last of them come back: older ones that come back late, on a
        /// busy phone, aren't put over newer typing (the cursor would jump to the end).
        var given: [String] = []

        init(_ parent: HolidayCardNoteText) {
            self.parent = parent
        }

        /// Done closes the keyboard; "Seal it" closes it and goes on to Seal it for the day.
        @MainActor func makeKeyboardBar() -> UIToolbar {
            let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
            let done = UIBarButtonItem(title: "Done", style: .plain, target: self, action: #selector(closeKeyboard))
            done.accessibilityIdentifier = "sendCardKeyboardDone"
            let seal = UIBarButtonItem(title: "Seal it", style: .done, target: self, action: #selector(seal))
            seal.tintColor = UIColor(MailPaper.wax)
            seal.accessibilityIdentifier = "sendCardKeyboardSealIt"
            seal.isEnabled = parent.keyboardBar?.canSeal ?? false
            sealItem = seal
            bar.items = [done, .flexibleSpace(), seal]
            bar.sizeToFit()
            return bar
        }

        @MainActor @objc private func closeKeyboard() {
            Keyboard.close()
        }

        @MainActor @objc private func seal() {
            Keyboard.close()
            parent.keyboardBar?.onSeal()
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            reportCaret(textView)
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard textView.isFirstResponder else { return }
            reportCaret(textView)
        }

        /// The caret's line as a share of the card's height (the note box starts 9% of the card's width down it).
        private func reportCaret(_ textView: UITextView) {
            guard let onCaret = parent.keyboardBar?.onCaret, let end = textView.selectedTextRange?.end else { return }
            let width = parent.cardWidth
            guard width > 0 else { return }
            let caret = textView.caretRect(for: end)
            let down = CardTableNoteLayout.top * width / 100 + caret.midY
            onCaret(min(1, max(0, down / (width / CardTableShape.aspect))))
        }

        func textViewDidChange(_ textView: UITextView) {
            given.append(textView.text)
            parent.text = textView.text
            let view = textView.superview as? HolidayCardNoteView
            view?.restyle()
            view?.placeholderView.isHidden = !textView.text.isEmpty
        }

        /// Up to the letter limit (a paste is cut to what's left, as on the
        /// web), and no more than fits on the card.
        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText: String) -> Bool {
            let current = textView.text ?? ""
            guard let swiftRange = Range(range, in: current) else { return false }
            let kept = HolidayCardNote.letters(current) - HolidayCardNote.letters(String(current[swiftRange]))
            let room = max(0, parent.limit - kept)
            var insert = replacementText
            if HolidayCardNote.letters(insert) > room {
                insert = String(String.UnicodeScalarView(insert.unicodeScalars.prefix(room)))
            }
            let next = current.replacingCharacters(in: swiftRange, with: insert)
            guard (textView.superview as? HolidayCardNoteView)?.fits(next) ?? true else { return false }
            guard insert != replacementText else { return true }
            // Cut to the limit: put in what's left by hand.
            textView.textStorage.replaceCharacters(
                in: range,
                with: NSAttributedString(string: insert, attributes: textView.typingAttributes)
            )
            let caret = range.location + (insert as NSString).length
            textView.selectedRange = NSRange(location: caret, length: 0)
            textViewDidChange(textView)
            return false
        }
    }
}

/// The bar over the keyboard while the note is written on an iPad's desk: Done, and "Seal it" when the note can go.
struct HolidayCardNoteKeyboardBar {
    let canSeal: Bool
    let onSeal: () -> Void
    /// Where the caret is down the card, 0 at its top and 1 at its foot, as the note is written: the desk scrolls so
    /// that line stays above the keyboard.
    var onCaret: ((CGFloat) -> Void)?
}

/// The note's text view, which says when the keyboard goes from it.
final class HolidayCardNoteEditor: UITextView {
    var onResign: (() -> Void)?

    override func resignFirstResponder() -> Bool {
        if isFirstResponder { onResign?() }
        return super.resignFirstResponder()
    }
}

/// The text view and, under it, its placeholder set the same way, so "Dear
/// Maya," sits where the writing will start.
final class HolidayCardNoteView: UIView {
    let editor = HolidayCardNoteEditor()
    let placeholderView = UITextView()
    private(set) var inkAttributes: [NSAttributedString.Key: Any] = [:]
    private(set) var placeholderAttributes: [NSAttributedString.Key: Any] = [:]
    private var styledWidth: CGFloat = 0
    /// The pen the note is written with now; nil until the width is known.
    private var styledFit: CardTableNoteLayout.Fit?
    /// The card's room: the note at today's 6u pen on 11 rules.
    private var roomAttributes: [NSAttributedString.Key: Any] = [:]

    override init(frame: CGRect) {
        super.init(frame: frame)
        for view in [placeholderView, editor] {
            view.backgroundColor = .clear
            view.textContainerInset = .zero
            view.textContainer.lineFragmentPadding = 0
            view.isScrollEnabled = false
            view.autocorrectionType = .default
            view.frame = bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(view)
        }
        placeholderView.isEditable = false
        placeholderView.isSelectable = false
        placeholderView.isUserInteractionEnabled = false
        placeholderView.isAccessibilityElement = false
        editor.tintColor = UIColor(MailPaper.cardInk)
        editor.onResign = { [weak self] in self?.stopsWriting() }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    /// The type for this card width; re-sets the note when the width changes.
    func setStyle(cardWidth: CGFloat) {
        guard cardWidth > 0, abs(cardWidth - styledWidth) > 0.5 else { return }
        styledWidth = cardWidth
        roomAttributes = HolidayCardNote.attributes(cardWidth: cardWidth, color: UIColor(MailPaper.cardInk))
        styledFit = nil
        restyle()
    }

    /// Sets the note in the pen its words call for (plan Part 1): large while it's short, a size smaller when the
    /// next line wouldn't fit, and larger again as words are deleted. Waits while a word is being composed.
    func restyle() {
        guard styledWidth > 0, editor.markedTextRange == nil else { return }
        let fit = LaunchFeatures.cardTable ? penFit(editor.text ?? "") : .today
        guard fit != styledFit else { return }
        styledFit = fit
        let ink = UIColor(MailPaper.cardInk)
        inkAttributes = HolidayCardNote.attributes(cardWidth: styledWidth, color: ink, fit: fit)
        placeholderAttributes = HolidayCardNote.attributes(cardWidth: styledWidth, color: ink.withAlphaComponent(0.45), fit: fit)
        editor.typingAttributes = inkAttributes
        let selection = editor.selectedRange
        editor.textStorage.setAttributes(inkAttributes, range: NSRange(location: 0, length: editor.textStorage.length))
        editor.selectedRange = selection
        placeholderView.attributedText = NSAttributedString(string: placeholderView.text ?? "", attributes: placeholderAttributes)
    }

    /// Where the writing was when an iPad or the open Duo turned: the Mail tab draws its page anew there, with a new field.
    private static var writing: (at: Date, caret: Int)?
    private weak static var newest: HolidayCardNoteView?
    /// The keyboard just went from this field: iOS takes it before the field leaves the page.
    private var stopped: Date?

    private func stopsWriting() {
        stopped = Date()
    }

    override func willMove(toWindow new: UIWindow?) {
        super.willMove(toWindow: new)
        guard new == nil, window != nil, WideLayout.mayBeBigScreen,
              editor.isFirstResponder || stopped.map({ Date().timeIntervalSince($0) < 0.3 }) == true else { return }
        Self.writing = (Date(), editor.selectedRange.location)
        if let next = Self.newest, next !== self { next.goOnWriting() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, editor.isEditable, WideLayout.mayBeBigScreen else { return }
        Self.newest = self
        goOnWriting()
    }

    /// The keyboard and the caret of the field this one takes the place of. Asked for until it has them: the page may still
    /// be turning.
    private func goOnWriting() {
        guard let last = Self.writing, Date().timeIntervalSince(last.at) < 2 else { return }
        Self.writing = nil
        Task { @MainActor [weak self] in
            for _ in 0..<12 {
                guard let self, window != nil else { return }
                if editor.isFirstResponder { break }
                if editor.becomeFirstResponder() {
                    editor.selectedRange = NSRange(location: min(last.caret, editor.textStorage.length), length: 0)
                }
                try? await Task.sleep(for: .milliseconds(80))
            }
        }
    }

    /// Once the box has its size, TextKit can check the pen against it.
    override func layoutSubviews() {
        super.layoutSubviews()
        restyle()
    }

    /// Whether this note fits on the card's lines, at today's pen.
    func fits(_ text: String) -> Bool {
        guard bounds.height > 0, bounds.width > 0 else { return true }
        return height(text, roomAttributes) <= bounds.height + 1
    }

    /// The card's own rule (the one the back's rules and the reader use), a size smaller if TextKit's lines run past
    /// the box.
    private func penFit(_ text: String) -> CardTableNoteLayout.Fit {
        let start = CardTableNoteLayout.fit(text, u: styledWidth / 100)
        guard bounds.height > 0, bounds.width > 0 else { return start }
        let ink = UIColor(MailPaper.cardInk)
        return CardTableNoteLayout.Fit.all.drop { $0 != start }.first { fit in
            height(text, HolidayCardNote.attributes(cardWidth: styledWidth, color: ink, fit: fit)) <= bounds.height + 1
        } ?? .today
    }

    private func height(_ text: String, _ attributes: [NSAttributedString.Key: Any]) -> CGFloat {
        // A last empty line still takes a line.
        let measured = text.hasSuffix("\n") ? text + "x" : text
        return NSAttributedString(string: measured, attributes: attributes)
            .boundingRect(
                with: CGSize(width: bounds.width, height: .greatestFiniteMagnitude),
                options: [.usesLineFragmentOrigin],
                context: nil
            )
            .height
    }
}
