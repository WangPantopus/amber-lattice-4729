//
//  BusinessOrderHandOver.swift
//  Pantopus
//
//  Handing over an order that has a pickup code (V2.1 M05): the counter's money first, recorded once, then the four
//  digits the customer says. Staff never see the code: the server compares it, counts the tries, and closes the
//  handover for a while after five wrong ones.
//

import SwiftUI

@MainActor
struct BusinessOrderHandOver: View {
    struct Actions {
        /// The money was taken at the counter, or is taken off again.
        let onPaid: @MainActor (Bool) -> Void
        /// What the customer said. Answers why not, or nil once it is handed over.
        let onCode: @MainActor (String) async -> String?
    }

    let order: BusinessOrderDTO
    let isBusy: Bool
    let actions: Actions

    @State private var code = ""
    @State private var problem: String?
    @State private var showsHelp = false
    @FocusState private var isTyping: Bool
    @Environment(\.horizontalSizeClass) private var width

    var body: some View {
        if order.allows(.recordPayment), order.status == .ready {
            box { payment }
        } else if order.allows(.handOver) {
            box { handOver }
        }
    }

    private func box(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) { content() }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
    }

    // MARK: - The money

    @ViewBuilder private var payment: some View {
        title("First, take the payment")
        words("Cash or your own card reader. Record it once, then ask for the code.")
        main("Record \(order.totalText) collected") { actions.onPaid(true) }
            .accessibilityIdentifier("businessOrders.recordPayment")
    }

    // MARK: - The code

    @ViewBuilder private var handOver: some View {
        TimelineView(.periodic(from: .now, by: 10)) { context in
            if let until = StorefrontTime.date(order.pickupCodeLockedUntil), until > context.date {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    title("Too many wrong codes")
                    words("You can try again at \(StorefrontTime.clock(until)). Nothing was handed over.")
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("businessOrders.codeLocked")
            } else {
                entry
            }
        }
        plain("They can\u{2019}t open their code") { showsHelp.toggle() }
            .accessibilityHint(showsHelp ? "Hides what to tell them" : "Shows what to tell them")
            .accessibilityIdentifier("businessOrders.codeHelp")
        if showsHelp {
            words(
                (order.customer.isGuest
                    ? "Ask them to open the link in their order email and confirm it with the six digits we send there."
                    : "Ask them to sign in to Pantopus and open this order.")
                    + " The code shows there, and they can get a new one. If that doesn\u{2019}t work, they can write to Pantopus support."
                    + " You never see the code."
            )
        }
        if order.allows(.removePayment) {
            plain("Remove the \(order.totalText) payment") { actions.onPaid(false) }
                .accessibilityIdentifier("businessOrders.removePayment")
        }
    }

    private var entry: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            title("Pickup code from \(order.customer.firstName)")
            // Above the box: the keypad opens again after a wrong code and covers what stands under it.
            if let problem {
                Text(problem)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("businessOrders.codeProblem")
            }
            TextField("4 digits", text: $code)
                .keyboardType(.numberPad)
                .focused($isTyping)
                .onSubmit { Task { await send() } }
                .scaledFont(20, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 50)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(problem == nil ? Theme.Color.appBorderStrong : Theme.Color.error, lineWidth: 1)
                )
                .accessibilityLabel("Pickup code from \(order.customer.firstName), 4 digits")
                .accessibilityIdentifier("businessOrders.code")
                .onChange(of: code) { _, typed in
                    let digits = String(typed.filter { $0.isASCII && $0.isNumber }.prefix(4))
                    if digits != typed { code = digits }
                    if !digits.isEmpty { problem = nil }
                    // The iPad's keypad floats, and the first tap outside only closes it: with all four in, it closes itself.
                    if digits.count == 4 { isTyping = false }
                }
                // The box rests while the server answers, which closes the keyboard: after a wrong code it is open for the next.
                .onChange(of: isBusy) { _, busy in
                    if !busy, problem != nil { typesAgain() }
                }
            main("Hand over") { Task { await send() } }
                .disabled(code.count != 4)
                // The fourth digit closes the keypad, and Return on a keyboard still sends the code.
                .keyboardShortcut(.defaultAction)
                .opacity(code.count == 4 ? 1 : 0.5)
                .accessibilityIdentifier("businessOrders.handOver")
        }
    }

    private func send() async {
        guard code.count == 4, !isBusy else { return }
        let said = code
        problem = await actions.onCode(said)
        code = ""
        guard let problem else { return }
        typesAgain()
        AccessibilityNotification.Announcement(problem).post()
    }

    /// Not where there is room for the iPad's floating keypad: it would open over the reason and the tries that are left.
    private func typesAgain() {
        if width != .regular { isTyping = true }
    }

    // MARK: - Parts

    private func title(_ text: String) -> some View {
        Text(text)
            .scaledFont(15, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func main(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack {
                Text(title)
                    .scaledFont(17, weight: .bold)
                    .multilineTextAlignment(.center)
                    .opacity(isBusy ? 0 : 1)
                if isBusy { ProgressView().tint(Theme.Color.appTextInverse) }
            }
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 54)
            .background(Theme.Color.businessSolid, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    private func plain(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.leading)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
    }
}
