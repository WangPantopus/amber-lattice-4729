//
//  PlaceVerifyConfirmSheet.swift
//  Pantopus
//
//  "Confirm you live here" (VERIFY2): the verify sheet while the server
//  answers `version: 2`. The same sheet with one main button, the other ways
//  under it, the owner's way for someone who owns the home, and a page for
//  people who keep their address private.
//

import SwiftUI

extension PlaceVerifySheet {
    @ViewBuilder
    func confirmSheet(_ options: HomeVerifyOptions, documentInReview: Bool) -> some View {
        if showsPrivateAddress {
            PrivateAddressPage(
                // The person's choice goes to the upload screen inside the app, never into a link.
                onAddDocument: options.offers(.document) ? { onStart(.documentForPerson) } : nil,
                onBack: { showsPrivateAddress = false },
                onClose: onClose
            )
        } else {
            confirmWays(options, documentInReview: documentInReview)
        }
    }

    private func confirmWays(_ options: HomeVerifyOptions, documentInReview: Bool) -> some View {
        let main = Self.mainWay(options)
        let rows = Self.confirmRows(options, documentInReview: documentInReview).filter { $0.kind != main.map { .start($0) } }
        return VStack(spacing: 0) {
            PlaceVerifyGrabber()
            VerifySheetHeader(title: HomeVerifyWords.sheetTitle, address: address, onClose: onClose)
            VerifySheetScroll(onClose: onClose) {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        if options.level == .added {
                            PlaceChip(model: PlaceChipModel(tone: .success, text: "Home added"))
                                .accessibilityIdentifier("place.verifySheet.homeAdded")
                        }
                        if let main {
                            Text(Self.sheetText(main, options))
                                .scaledFont(15)
                                .lineSpacing(2)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                            PrimaryButton(title: HomeVerifyWords.mainButton) { onStart(main) }
                                .accessibilityIdentifier("place.verifySheet.confirm")
                        }
                    }
                    if !rows.isEmpty {
                        VStack(alignment: .leading, spacing: 9) {
                            if main != nil { waysTitle(HomeVerifyWords.otherWays) }
                            FastCheckRowList(
                                rows: rows,
                                identifier: "place.verifySheet",
                                onOpenDocumentStatus: onOpenDocumentStatus,
                                onStart: onStart
                            )
                        }
                    }
                    if let owner = options.owner { ownerWay(owner) }
                    privateLink
                }
                .padding(.bottom, 16)
            }
        }
        .verifySheetPage()
        // Keeps the rows' own identifiers under the page's.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("place.verifySheet.confirmSheet")
    }

    /// Grows with the text size: the person it is for has to find it.
    private var privateLink: some View {
        Button { showsPrivateAddress = true } label: {
            Text(HomeVerifyWords.privateLink)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 2)
        .accessibilityIdentifier("place.verifySheet.private")
    }

    private func waysTitle(_ text: String) -> some View {
        Text(text)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, 2)
            .accessibilityAddTraits(.isHeader)
    }

    /// Someone who says they own the home: "Confirm with your ID", or where that stands.
    @ViewBuilder
    private func ownerWay(_ owner: HomeOwnerProgress) -> some View {
        if let row = Self.ownerRow(owner) {
            VStack(alignment: .leading, spacing: 9) {
                waysTitle("If you own this home")
                FastCheckRowList(
                    rows: [row],
                    identifier: "place.verifySheet",
                    onOpenDocumentStatus: onOpenDocumentStatus,
                    onStart: onStart
                )
            }
        }
    }

    static func ownerRow(_ owner: HomeOwnerProgress) -> FastRow? {
        switch owner.state {
        case .canStart, .idNeeded:
            guard owner.idCheckAvailable else { return nil }
            return FastRow(
                kind: .start(.owner),
                icon: PlaceVerifyMethod.owner.icon,
                label: HomeVerifyWords.idTitle,
                sub: HomeVerifyWords.ownerIDRow,
                tone: .home
            )
        case .idProcessing, .checkingTitle:
            return FastRow(
                kind: .documentInReview,
                icon: .hourglass,
                label: "Checking your ID",
                sub: "This usually takes under a minute.",
                tone: .muted
            )
        case .waiting:
            return FastRow(
                kind: .documentInReview,
                icon: .badgeCheck,
                label: HomeVerifyWords.ownerWaitingTitle,
                sub: HomeVerifyWords.ownerOpens(HomeVerifyWords.day(owner.opensAt)),
                tone: .home
            )
        case .personReview:
            return FastRow(
                kind: .documentInReview,
                icon: owner.needsDocument ? .filePlus2 : .hourglass,
                label: "Your ownership claim",
                sub: owner.needsDocument ? "Add a document and a person will review it." : HomeVerifyWords.withAPerson,
                tone: owner.needsDocument ? .home : .muted
            )
        case .confirmed, nil:
            return nil
        }
    }

    /// What the main button's check takes: a minute, or a person who reads the document.
    private static func sheetText(_ main: PlaceVerifyMethod, _ options: HomeVerifyOptions) -> String {
        let byAPerson = main == .document && options.options.contains { $0.id == "document" && $0.fast == false }
        return byAPerson ? HomeVerifyWords.sheetTextByAPerson : HomeVerifyWords.sheetText
    }

    /// The main button's check: the server's pick, while it offers it and this app can open it.
    static func mainWay(_ options: HomeVerifyOptions) -> PlaceVerifyMethod? {
        guard let primary = options.primary, options.offers(primary) else { return nil }
        return method(for: primary)
    }

    private static func method(for kind: HomeVerifyOption.Kind) -> PlaceVerifyMethod {
        switch kind {
        case .phone: .phone
        case .id: .id
        case .location: .location
        case .document: .document
        case .landlord: .landlord
        case .mail: .mail
        }
    }

    /// Every way the server offers, in its order, in the contract's words. A way this app doesn't know is left out.
    static func confirmRows(_ options: HomeVerifyOptions, documentInReview: Bool = false) -> [FastRow] {
        options.options.compactMap { option in
            guard let kind = HomeVerifyOption.Kind(rawValue: option.id) else { return nil }
            if kind == .document, documentWaitsOnReview(option, documentInReview: documentInReview) {
                return FastRow(
                    kind: .documentInReview,
                    icon: .hourglass,
                    label: "Document under review",
                    sub: "A person is reviewing your document. You'll get a notification when it's decided.",
                    tone: .muted
                )
            }
            guard option.available else { return nil }
            return confirmRow(method(for: kind))
        }
    }

    private static func confirmRow(_ method: PlaceVerifyMethod) -> FastRow {
        let row = { (icon: PantopusIcon, label: String, sub: String) in
            FastRow(kind: .start(method), icon: icon, label: label, sub: sub, tone: method == .mail ? .muted : .sky)
        }
        return switch method {
        case .phone: row(.smartphone, "Use my phone", HomeVerifyWords.phoneRow)
        case .id: row(.idCard, "Use my ID", HomeVerifyWords.idRow)
        case .location: row(.mapPin, "I'm at home now", HomeVerifyWords.locationRow)
        case .document: row(.receipt, "Use a bill or lease", HomeVerifyWords.documentRow)
        case .mail: row(.mail, "Mail me a code", "A postcard to this home. It arrives in about a week.")
        case .landlord, .owner, .documentForPerson: row(method.icon, method.label, method.sub)
        }
    }
}

// MARK: - The sheet's parts

/// The verify sheet's title and address, growing with the reader's text size.
private struct VerifySheetHeader: View {
    let title: String
    let address: String?
    var onBack: (() -> Void)?
    let onClose: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if let onBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 20, strokeWidth: 2.2, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                // The arrow keeps its place; the tap area around it is larger.
                .padding(-3)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("place.verifySheet.back")
            } else {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Theme.Color.homeBg)
                    RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Theme.Color.successLight, lineWidth: 1)
                    Icon(.shieldCheck, size: 20, strokeWidth: 2, color: Theme.Color.home)
                }
                .frame(width: 38, height: 38)
                .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let address, !address.isEmpty {
                    Text(address)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
            Button(action: onClose) {
                Icon(.x, size: 16, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                    .frame(width: 30, height: 30)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            // The circle keeps its place; the tap area around it is larger.
            .padding(-7)
            .accessibilityLabel("Close")
            .closesOnEscape(perform: onClose)
        }
        // At the largest sizes the title would push the ways off the first screen.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .padding(.bottom, 18)
    }
}

/// The ways, over "Not now". At the accessibility text sizes "Not now" scrolls with them, so they keep the sheet's room.
private struct VerifySheetScroll<Content: View>: View {
    let onClose: () -> Void
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        ScrollView {
            content
            if textSize.isAccessibilitySize { VerifySheetFoot(onClose: onClose) }
        }
        if !textSize.isAccessibilitySize { VerifySheetFoot(onClose: onClose) }
    }
}

private struct VerifySheetFoot: View {
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 2) {
            Button(action: onClose) {
                Text("Not now")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerRowHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("place.verifySheet.notNow")
            Text("Your home tools work either way.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextMuted)
                .multilineTextAlignment(.center)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.top, 4)
    }
}

private extension View {
    func verifySheetPage() -> some View {
        padding(.horizontal, 20)
            .padding(.bottom, 30)
            .background(Theme.Color.appSurface)
    }
}

/// "Keeping your address private". Opening it asks, sends and records nothing; its button opens the document upload that
/// only a person reads.
private struct PrivateAddressPage: View {
    /// Nil where no document can be added now.
    let onAddDocument: (() -> Void)?
    let onBack: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            PlaceVerifyGrabber()
            VerifySheetHeader(title: HomeVerifyWords.privateTitle, address: nil, onBack: onBack, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    ForEach(HomeVerifyWords.privateText, id: \.self) { text in paragraph(Text(text)) }
                    paragraph(mail)
                        .tint(Theme.Color.primaryInk)
                }
                .padding(.bottom, Spacing.s5)
            }
            if let onAddDocument {
                PrimaryButton(title: HomeVerifyWords.privateButton) { onAddDocument() }
                    .padding(.top, 4)
                    .accessibilityIdentifier("place.verifySheet.private.add")
            }
        }
        .verifySheetPage()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("place.verifySheet.privatePage")
    }

    private func paragraph(_ text: Text) -> some View {
        text
            .scaledFont(16)
            .lineSpacing(3)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "You can also write to help@pantopus.com. You don't have to tell us why."
    private var mail: Text {
        var address = AttributedString(HomeVerifyWords.privateMail)
        address.link = URL(string: "mailto:\(HomeVerifyWords.privateMail)")
        return Text(AttributedString("You can also write to ") + address + AttributedString(". You don't have to tell us why."))
    }
}
