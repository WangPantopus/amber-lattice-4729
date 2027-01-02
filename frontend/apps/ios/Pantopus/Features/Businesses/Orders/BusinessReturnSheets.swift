//
//  BusinessReturnSheets.swift
//  Pantopus
//
//  "Say no" to a return, and "It came back": how it is, whether it goes on sale again, and the refund. The money goes only
//  from this sheet, under one `client_request_id` for as long as it is open, however often its button is pressed.
//

import PhotosUI
import SwiftUI

/// The return's sheet that `sheet` names.
@MainActor
struct BusinessReturnSheet: View {
    let sheet: BusinessOrdersSheet
    let viewModel: BusinessOrdersViewModel

    var body: some View {
        switch sheet {
        case let .declineReturn(order): BusinessReturnDeclineSheet(order: order, viewModel: viewModel)
        case let .returnCameBack(order): BusinessReturnCameBackSheet(order: order, viewModel: viewModel)
        default: EmptyView()
        }
    }
}

@MainActor
private struct BusinessReturnDeclineSheet: View {
    let order: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var note = ""
    @State private var problem: String?
    @State private var isSending = false
    @State private var openedAt = Date()
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 330

    private static let most = 200

    private var said: String {
        note.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    PantopusTextField("Why not?", text: $note, identifier: "businessOrders.return.no.note")
                        .onChange(of: note) { _, now in if now.utf16.count > Self.most { note = now.studioCut(Self.most) } }
                    Text("\(order.customer.firstName) reads this.")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if let problem { StorefrontNotice(icon: .alertCircle, text: problem, tone: .error) }
                }
                .padding(Spacing.s4)
                .disabled(isSending)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Say no")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                DestructiveButton(
                    title: "Tell \(order.customer.firstName)",
                    isLoading: isSending,
                    isEnabled: !said.isEmpty && NetworkMonitor.shared.isOnline
                ) {
                    // The second of two quick taps on the ticket's button was meant for that one.
                    guard !isSending, Date().timeIntervalSince(openedAt) > 0.5 else { return }
                    isSending = true
                    problem = await viewModel.answerReturn(order, yes: false, note: said)
                    isSending = false
                    if problem == nil { dismiss() }
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.return.no.send")
            }
        }
        .keepsTypedWords(!note.isEmpty, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.return.no")
        .closesOnEscape("Back", enabled: !isSending && note.isEmpty) { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
    }
}

@MainActor
private struct BusinessReturnCameBackSheet: View {
    let order: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    /// One for this opening of the sheet, kept for every retry.
    @State private var requestId = UUID().uuidString.lowercased()
    @State private var condition: String?
    @State private var restock: Bool?
    @State private var isPart = false
    @State private var amount = ""
    @State private var note = ""
    @State private var picked: PhotosPickerItem?
    @State private var photo: Data?
    @State private var isPhotoSent = false
    @State private var showsCamera = false
    @State private var picksPhoto = false
    @State private var problem: String?
    @State private var isSending = false
    @State private var openedAt = Date()
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 720

    private static let most = 200

    /// As the ticket had it when the sheet was opened.
    private var sentBack: ShopOrderReturnDTO? {
        order.orderReturn
    }

    private var cents: Int? {
        BusinessMoneyFormat.cents(fromDollars: amount)
    }

    private var isTooMuch: Bool {
        guard let cents, let most = sentBack?.maxRefundCents else { return false }
        return cents > most
    }

    private var said: String {
        note.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var holdsWork: Bool {
        condition != nil || restock != nil || isPart || photo != nil
    }

    private var canSend: Bool {
        guard let sentBack, condition != nil, restock != nil || !sentBack.canRestock else { return false }
        return !isPart || ((cents ?? 0) > 0 && !isTooMuch && !said.isEmpty)
    }

    private var sum: String? {
        if isPart { return cents.map(BusinessMoneyFormat.money) }
        guard let sentBack, let all = sentBack.refundCents else { return sentBack?.refundText }
        return BusinessMoneyFormat.money(min(all, sentBack.maxRefundCents ?? all))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let sentBack {
                        how(sentBack)
                        if sentBack.canRestock { sale(sentBack) }
                        refund(sentBack)
                        sums(sentBack)
                    }
                    if !NetworkMonitor.shared.isOnline {
                        StorefrontNotice(icon: .wifiOff, text: OrderHelpWords.offline, tone: .warning)
                    } else if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                            .accessibilityIdentifier("businessOrders.return.problem")
                    }
                }
                .padding(Spacing.s4)
                .disabled(isSending)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("It came back")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PrimaryButton(
                    title: sum.map { "Refund \($0)" } ?? "Refund",
                    isLoading: isSending,
                    isEnabled: canSend && NetworkMonitor.shared.isOnline
                ) {
                    await send()
                }
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                .accessibilityIdentifier("businessOrders.return.refund")
            }
        }
        .task(id: picked) { await read() }
        .photosPicker(isPresented: $picksPhoto, selection: $picked, matching: .images)
        .fullScreenCover(isPresented: $showsCamera) {
            SystemCameraPicker(isPresented: $showsCamera) { image in take(ListingPhotoProcessor.uploadData(from: image)) }
                .ignoresSafeArea()
                .sheetLeavesScreenColumn()
        }
        .onChange(of: [condition, restock?.description, isPart.description, amount, note]) { _, _ in problem = nil }
        .keepsTypedWords(holdsWork, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("businessOrders.return.back")
        .closesOnEscape("Back", enabled: !isSending && !holdsWork) { dismiss() }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
    }

    private func question(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(17, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    private func how(_ sentBack: ShopOrderReturnDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            question("How is it?")
            ForEach(sentBack.conditions) { choice in
                StorefrontChoiceRow(title: choice.label, isOn: condition == choice.key) { condition = choice.key }
                    .accessibilityIdentifier("businessOrders.return.condition.\(choice.key)")
            }
        }
    }

    private func sale(_ sentBack: ShopOrderReturnDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            question("Put it back on sale?")
            FittingColumns(minimum: 150, most: 2, spacing: Spacing.s2) {
                StorefrontChoiceRow(title: sentBack.restockText ?? "Yes", isOn: restock == true) { restock = true }
                    .accessibilityIdentifier("businessOrders.return.restock")
                StorefrontChoiceRow(title: "No", isOn: restock == false) { restock = false }
                    .accessibilityIdentifier("businessOrders.return.noRestock")
            }
        }
    }

    @ViewBuilder
    private func refund(_ sentBack: ShopOrderReturnDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            question("Refund")
            FittingColumns(minimum: 150, most: 2, spacing: Spacing.s2) {
                StorefrontChoiceRow(title: "All of it", isOn: !isPart) { isPart = false }
                    .accessibilityIdentifier("businessOrders.return.all")
                StorefrontChoiceRow(title: "Part of it", isOn: isPart) { isPart = true }
                    .accessibilityIdentifier("businessOrders.return.part")
            }
        }
        if isPart {
            let most = sentBack.maxRefundText
            PantopusTextField(
                "How much?",
                text: $amount,
                placeholder: "5.00",
                state: isTooMuch ? .error(most.map { "It can be up to \($0)." } ?? "That is more than can be refunded.") : .default,
                keyboardType: .decimalPad,
                identifier: "businessOrders.return.amount",
                leadingText: "$"
            )
            if !isTooMuch, let most {
                Text(verbatim: "Up to \(most).")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            PantopusTextField("Why isn\u{2019}t it all of it?", text: $note, identifier: "businessOrders.return.why")
                .onChange(of: note) { _, now in if now.utf16.count > Self.most { note = now.studioCut(Self.most) } }
            addPhoto
        }
    }

    @ViewBuilder private var addPhoto: some View {
        if photo != nil {
            Text("A photo is added.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
            // Once it went up, another takes its place.
            if !isPhotoSent {
                GhostButton(title: "Remove the photo") { (photo, picked) = (nil, nil) }
                    .accessibilityIdentifier("businessOrders.return.photo.remove")
            }
        } else {
            Text("Add a photo (optional)")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                GhostButton(title: "Take a photo") { showsCamera = true }
                    .accessibilityIdentifier("businessOrders.return.photo.take")
            }
            GhostButton(title: "Choose a photo") { picksPhoto = true }
                .accessibilityIdentifier("businessOrders.return.photo.choose")
        }
    }

    private func sums(_ sentBack: ShopOrderReturnDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if isPart {
                row(sentBack.taxText == nil ? "Paid for it" : "Paid for it, with tax", sentBack.refundText)
            } else {
                ForEach(Array(sentBack.items.enumerated()), id: \.offset) { _, item in
                    row("\(item.quantity) \u{00D7} \(item.name)", item.goodsText)
                }
                if let tax = sentBack.taxText { row("Its tax", tax) }
            }
            if let sum { row("\(order.customer.firstName) gets", sum, isTotal: true) }
            if let note = sentBack.refundNote {
                Text(verbatim: note)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func row(_ label: String, _ text: String?, isTotal: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(verbatim: label)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            if let text { Text(verbatim: text).monospacedDigit().wholePrice() }
        }
        .scaledFont(isTotal ? 16 : 14, weight: isTotal ? .bold : .regular)
        .foregroundStyle(Theme.Color.appText)
        .accessibilityElement(children: .combine)
    }

    private func read() async {
        guard let picked else { return }
        let data = try? await picked.loadTransferable(type: Data.self)
        guard !Task.isCancelled else { return }
        take(data.flatMap(ListingPhotoProcessor.uploadData(from:)))
    }

    private func take(_ jpeg: Data?) {
        guard let jpeg else {
            problem = "That photo couldn\u{2019}t be read. Pick another."
            return
        }
        (photo, isPhotoSent) = (jpeg, false)
    }

    private func send() async {
        guard !isSending, canSend, Date().timeIntervalSince(openedAt) > 0.5, let sentBack, let condition else { return }
        Keyboard.close()
        isSending = true
        problem = nil
        defer { isSending = false }
        if isPart, let photo, !isPhotoSent {
            if let refused = await viewModel.uploadReturnPhoto(photo, for: order, returnId: sentBack.id) {
                problem = refused
                return
            }
            isPhotoSent = true
        }
        let body = ReturnCameBackBody(
            id: sentBack.id,
            clientRequestId: requestId,
            condition: condition,
            restock: sentBack.canRestock && restock == true,
            amountCents: isPart ? cents : nil,
            note: isPart ? said : nil
        )
        problem = await viewModel.returnCameBack(order, body: body)
        if let problem {
            UIAccessibility.post(notification: .announcement, argument: problem)
        } else {
            dismiss()
        }
    }
}
