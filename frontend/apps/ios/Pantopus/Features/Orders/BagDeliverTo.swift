//
//  BagDeliverTo.swift
//  Pantopus
//
//  Which of their homes a bag goes to, who it is for, how to find the door, and when the shop brings it, or by when a parcel
//  leaves. No street is typed: it is the home's own. What is typed goes to the server with this bag and is gone when the bag closes.
//

import SwiftUI

@MainActor
struct BagDeliverTo: View {
    let model: StorefrontCheckoutModel
    let onTimes: @MainActor () -> Void
    @FocusState private var focus: BagDelivery.Field?

    private var delivery: BagDelivery {
        model.delivery
    }

    var body: some View {
        Group {
            if let home = delivery.home {
                chosen(home)
                if delivery.isTyping { details } else { changeDetails }
            } else {
                homes
            }
            if model.isShipping {
                leaves
            } else if !delivery.isTyping {
                time
            }
            Text("Only staff filling this order see the address. It\u{2019}s erased 30 days after delivery.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        // What the server didn't take is said aloud, and the field is the next thing to type in.
        .onChange(of: delivery.refused) { _, refused in
            guard let refused else { return }
            focus = refused.field
            AccessibilityNotification.Announcement(refused.text).post()
        }
        .onChange(of: delivery.timeProblem) { _, problem in
            if let problem { AccessibilityNotification.Announcement(problem).post() }
        }
    }

    // MARK: - Where

    private func chosen(_ home: BagDelivery.Home) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.truck, size: 20, color: Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text("\(model.isShipping ? "Ship" : "Deliver") to \(home.title)")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(home.line)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if !delivery.isTyping, !delivery.recipient.isEmpty {
                    Text(verbatim: forWhom)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let refused = delivery.refused, refused.field == nil {
                    Text(verbatim: refused.text)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("checkout.delivery.refused")
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            Spacer(minLength: Spacing.s2)
            if (delivery.homes?.count ?? 0) > 1, !delivery.isTyping {
                link("Change", id: "change") { model.bring(to: nil) }
                    .accessibilityLabel("Change where it goes")
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// "For Ada Moss, (360) 555-0100. Blue door, ring twice".
    private var forWhom: String {
        let who = [delivery.recipient, delivery.words(.phone).map(Self.phone)].compactMap(\.self).joined(separator: ", ")
        return "For \(who)" + (delivery.words(.wayIn).map { ". \($0)" } ?? "")
    }

    /// "3605550100" as "(360) 555-0100"; what isn't a number of ten digits as it was typed.
    static func phone(_ typed: String) -> String {
        let digits = typed.filter(\.isNumber)
        let own = digits.count == 11 && digits.hasPrefix("1") ? String(digits.dropFirst()) : digits
        guard own.count == 10, digits.count == 11 || !typed.hasPrefix("+") else { return typed }
        return "(\(own.prefix(3))) \(own.dropFirst(3).prefix(3))-\(own.suffix(4))"
    }

    private var homes: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(model.isShipping ? "Where to ship" : "Where to deliver")
                .scaledFont(15, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(delivery.homes ?? []) { home in
                Button { model.bring(to: home) } label: {
                    HStack(spacing: Spacing.s2) {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(home.title)
                                .scaledFont(14, weight: .bold)
                                .foregroundStyle(Theme.Color.appText)
                            Text(home.line)
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                            .accessibilityHidden(true)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s2)
                    .frame(minHeight: 48)
                    .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("checkout.delivery.home")
            }
            Text(verbatim: theyCome + (delivery.hasWaitingHome ? " One of yours isn\u{2019}t confirmed yet." : ""))
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var theyCome: String {
        "They \(model.isShipping ? "ship" : "bring") orders to homes you\u{2019}ve added in Pantopus."
    }

    // MARK: - Who it is for

    private var changeDetails: some View {
        let hasMore = delivery.words(.phone) != nil || delivery.words(.wayIn) != nil
        return link(hasMore ? "Change who it\u{2019}s for or how to find you" : "Add how to find you", id: "details") { delivery.type() }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            field(.recipient, "Who it is for", content: .name)
            field(.phone, "Phone (optional)", keyboard: .phonePad, content: .telephoneNumber)
            field(.wayIn, "How to find you (optional)", placeholder: "Blue door, ring twice")
            GhostButton(title: "Done") {
                Keyboard.close()
                model.finishTyping()
            }
            .accessibilityIdentifier("checkout.delivery.done")
        }
    }

    private func field(
        _ field: BagDelivery.Field,
        _ label: String,
        placeholder: String = "",
        keyboard: UIKeyboardType = .default,
        content: UITextContentType? = nil
    ) -> some View {
        PantopusTextField(
            label,
            text: Binding(get: { delivery.draft[field] ?? "" }, set: { delivery.change(field, to: $0) }),
            placeholder: placeholder,
            state: delivery.refused?.field == field ? .error(delivery.refused?.text ?? "") : .default,
            keyboardType: keyboard,
            contentType: content,
            identifier: "checkout.delivery.\(field.rawValue)"
        )
        .focused($focus, equals: field)
    }

    // MARK: - When

    /// When a parcel leaves. No day of arrival: nobody has promised one.
    private var leaves: some View {
        let said = model.preview?.fulfillment?.leavesText ?? delivery.way(.shipping)?.leavesText
        let words = [said.map { "\($0)." }, "You\u{2019}ll get tracking if the shop adds it."].compactMap(\.self).joined(separator: " ")
        return HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.clock, size: 15, color: Theme.Color.business)
                .accessibilityHidden(true)
            Text(verbatim: words)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("checkout.delivery.leaves")
    }

    @ViewBuilder private var time: some View {
        if let problem = delivery.timeProblem {
            Text(problem)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.warningStrong)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("checkout.delivery.time.lost")
        }
        if delivery.time != nil || delivery.timeProblem != nil {
            Button { onTimes() } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.calendarClock, size: 16, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    Text(delivery.time?.text ?? "Choose a delivery time")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(delivery.time == nil ? Theme.Color.business : Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    Icon(.chevronRight, size: 15, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 46)
                .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerCardHover()
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(delivery.time.map { "Delivery time: \($0.text)" } ?? "Choose a delivery time")
            .accessibilityHint("Opens the delivery times")
            .accessibilityIdentifier("checkout.delivery.time")
            if let by = delivery.time?.orderByText {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.clock, size: 15, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text("Order by \(by).")
                        .fixedSize(horizontal: false, vertical: true)
                }
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            }
        } else {
            Shimmer(height: 46, cornerRadius: Radii.lg)
                .accessibilityLabel("Looking for a time")
        }
    }

    private func link(_ title: String, id: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(13.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.leading)
                .pointerHighlight(outset: 6)
                .hitArea(horizontal: 6, vertical: 13)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("checkout.delivery.\(id)")
    }
}

/// The times the shop brings orders in, over the bag.
@MainActor
struct DeliveryTimeSheet: View {
    let businessName: String
    let delivery: BagDelivery
    let onPick: @MainActor (DeliverySlotDTO) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.s2) {
                    ForEach(delivery.times) { slot in row(slot) }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("When")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("deliveryTime.cancel")
                }
            }
        }
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .accessibilityIdentifier("deliveryTime")
        .closesOnEscape("Cancel") { dismiss() }
        // Every time went meanwhile: the bag says so.
        .onChange(of: delivery.times.isEmpty) { _, isEmpty in if isEmpty { dismiss() } }
    }

    private func row(_ slot: DeliverySlotDTO) -> some View {
        let isChosen = slot.id == delivery.time?.id
        return Button {
            onPick(slot)
            dismiss()
        } label: {
            VStack(alignment: .leading, spacing: 1) {
                Text(slot.text)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(isChosen ? Theme.Color.business : Theme.Color.appText)
                if let by = slot.orderByText {
                    Text("Order by \(by)")
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            .background(
                isChosen ? Theme.Color.businessBg : Theme.Color.appSurface,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(isChosen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isChosen ? 2 : 1)
            )
            .pointerLift()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("deliveryTime.slot.\(slot.startAt)")
    }
}
