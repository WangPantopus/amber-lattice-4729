//
//  ChatAttachItems.swift
//  Pantopus
//
//  What the + button offers. A new thing to send is one entry in `attachItems`; what it opens is a sheet of its own.
//

import SwiftUI

/// One thing the + menu offers.
struct ChatAttachItem: Identifiable {
    let id: String
    let title: LocalizedStringKey
    let perform: @MainActor () -> Void
}

extension ChatConversationView {
    /// Camera hides itself where no capture device exists (simulator).
    private var attachItems: [ChatAttachItem] {
        var items: [ChatAttachItem] = []
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            items.append(ChatAttachItem(id: "camera", title: "Camera") { cameraPresented = true })
        }
        items += [
            ChatAttachItem(id: "photos", title: "Photos and videos") {
                if mode == .aiAssistant { photosPickerPresented = true } else { chatMediaPickerPresented = true }
            },
            ChatAttachItem(id: "document", title: "Document") { documentImporterPresented = true },
            ChatAttachItem(id: "location", title: "Location") { Task { await viewModel.sendCurrentLocation() } }
        ]
        return items + businessAttachItems + pantopusItems + moneyAttachItems
    }

    /// A business's chat with a customer: an invoice or a quote to them (money loop).
    private var businessAttachItems: [ChatAttachItem] {
        guard let businessId = viewModel.actingBusinessId, let customer = viewModel.businessCustomer else { return [] }
        var items: [ChatAttachItem] = []
        if quoting.offersInvoice {
            items.append(ChatAttachItem(id: "sendInvoice", title: "Send invoice") {
                money.startInvoice(businessId: businessId, customer: customer)
            })
        }
        if quoting.offersQuote {
            items.append(ChatAttachItem(id: "sendQuote", title: "Send quote") {
                quoting.startQuote(businessId: businessId, customer: customer)
            })
        }
        return items
    }

    /// A one-to-one chat between two people: ask for money, or pay, for a named thing.
    private var moneyAttachItems: [ChatAttachItem] {
        guard mode == .dm, planContext == nil, let people = viewModel.moneyPeople else { return [] }
        var items: [ChatAttachItem] = []
        if people.offersRequest {
            items.append(ChatAttachItem(id: "requestMoney", title: "Request money") {
                money.startPersonMoney(.request, chat: viewModel)
            })
        }
        if people.offersPay {
            items.append(ChatAttachItem(id: "pay", title: "Pay") { money.startPersonMoney(.pay, chat: viewModel) })
        }
        return items
    }

    /// Everything else in Pantopus is behind these two: the server lists it, so a new kind needs no entry here.
    private var pantopusItems: [ChatAttachItem] {
        guard mode == .dm else { return [] }
        return [
            ChatAttachItem(id: "pantopus", title: "Send from Pantopus") { sendItemPresented = true },
            ChatAttachItem(id: "ask", title: viewModel.itemOtherName.map { "Ask \($0) for something" } ?? "Ask for something") {
                askPresented = true
            }
        ]
    }

    /// The + button's menu (`ChatComposer`).
    @ViewBuilder var attachActions: some View {
        ForEach(attachItems) { item in
            Button(item.title) { item.perform() }
                .accessibilityIdentifier("chatAttach.\(item.id)")
        }
        Button("Cancel", role: .cancel) {}
    }
}
