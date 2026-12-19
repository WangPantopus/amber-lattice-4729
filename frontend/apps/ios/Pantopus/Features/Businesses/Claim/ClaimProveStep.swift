//
//  ClaimProveStep.swift
//  Pantopus
//
//  K3 Prove it: the code went to the phone on record (masked), to an address at the business's domain, or by
//  post; six boxes that take the phone's one-time-code autofill, "Send it again" with its wait, "Call me instead",
//  "Try another way". For a website check: the line to add, with Copy. Every refusal (K5) is said in place, under
//  the boxes.
//

import SwiftUI
import UIKit

struct ClaimProveStep: View {
    @Bindable var model: BusinessClaimModel

    var body: some View {
        ClaimIdentityChip(mode: model.mode)
        switch model.proof {
        case .domainEmail where model.start == nil:
            emailEntry
        case .dnsTxt:
            ClaimWebsiteCheck(model: model)
        default:
            codeEntry
        }
    }

    // MARK: - Email at your domain

    private var emailEntry: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            HeadlineBlock(
                "Email at your domain",
                subtitle: "Enter an address at \(model.candidate?.websiteDomain ?? "your business's website"). "
                    + "We send a code to it. Free mail like Gmail doesn't count."
            )
            PantopusTextField(
                "Email at \(model.candidate?.websiteDomain ?? "your domain")",
                text: $model.domainEmail,
                placeholder: "you@\(model.candidate?.websiteDomain ?? "yourbusiness.com")",
                keyboardType: .emailAddress,
                contentType: .emailAddress,
                identifier: "businessClaim.domainEmail"
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            if let refusal = model.refusal {
                ClaimRefusalNotice(refusal: refusal, model: model)
            }
            otherWaysCard(includeResend: false)
        }
    }

    // MARK: - Enter the code

    private var codeEntry: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            HeadlineBlock("Enter the code", subtitle: nil)
            whereItWent
            ClaimCodeBoxes(
                code: $model.code,
                isError: model.refusal?.code == "wrong_code",
                isDisabled: model.start == nil || blocksTyping
            ) { _ in
                Task { await model.confirm() }
            }
            .accessibilityIdentifier("businessClaim.codeBoxes")
            underTheBoxes
            if model.proof != .mailCode {
                otherWaysCard(includeResend: true)
            } else {
                otherWaysCard(includeResend: false)
            }
            // Only a record's number is masked; a listing's is public.
            if model.proof == .registryPhone {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text("We never show the full number, so only someone who answers that phone can claim this business.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// `too_many_codes` stops new codes only: a code already sent can still be typed.
    private var blocksTyping: Bool {
        ["record_linked", "no_phone_on_record", "proof_unavailable"].contains(model.refusal?.code ?? "")
    }

    @ViewBuilder private var whereItWent: some View {
        if let start = model.start {
            Text(whereText(start))
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("businessClaim.codeTarget")
        } else if model.refusal == nil {
            Text("Sending your code…")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private func whereText(_ start: ClaimStartResponse) -> AttributedString {
        let name = model.candidate?.name ?? "this business"
        let label = model.candidate?.sourceLabel ?? "the record"
        let target = start.targetHint ?? start.addressHint ?? ""
        var text: AttributedString
        switch model.proof {
        case .registryPhone:
            text = AttributedString(start.channel == "call" ? "We're calling " : "We texted six digits to ")
            text += bold(target)
            text += AttributedString(", the phone \(label) has on record for \(name).")
        case .catalogPhone:
            text = AttributedString(start.channel == "call" ? "We're calling " : "We texted six digits to ")
            text += bold(target)
            text += AttributedString(", the phone on \(name)'s listing.")
        case .domainEmail:
            text = AttributedString("We emailed six digits to ")
            text += bold(target)
            text += AttributedString(".")
        case .mailCode:
            text = AttributedString("A postcard with six digits is on its way to ")
            text += bold(target)
            if let day = ClaimDates.long(start.expectedBy) {
                text += AttributedString(". It should arrive by \(day). Your page stays a draft until you enter it.")
            } else {
                text += AttributedString(". It takes about a week. Your page stays a draft until you enter it.")
            }
        default:
            text = AttributedString("Enter the six digits we sent.")
        }
        return text
    }

    private func bold(_ value: String) -> AttributedString {
        var part = AttributedString(value)
        part.font = .callout.weight(.semibold)
        part.foregroundColor = Theme.Color.appText
        return part
    }

    @ViewBuilder private var underTheBoxes: some View {
        if let refusal = model.refusal {
            ClaimRefusalNotice(refusal: refusal, model: model)
        } else if model.start != nil {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if model.proof != .mailCode {
                    Text("The code is good for 10 minutes.")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text("5 tries. Nothing is claimed until the code matches.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - Send again · Call me instead · Try another way

    private func otherWaysCard(includeResend: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            if includeResend, model.start != nil {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    resendRow(now: context.date)
                }
                Divider()
            }
            if model.canCallInstead {
                ClaimLinkRow(icon: .phone, title: "Call me instead", identifier: "businessClaim.callInstead") {
                    Task { await model.callInstead() }
                }
                Divider()
            }
            ClaimLinkRow(icon: .arrowRightLeft, title: "Try another way", identifier: "businessClaim.tryAnother") {
                model.openOtherWays()
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
        )
        .disabled(model.isWorking)
    }

    @ViewBuilder
    private func resendRow(now: Date) -> some View {
        let wait = model.resendWait(now: now)
        let outOfCodes = model.outOfCodesToday(now: now)
        Button {
            Task { await model.resend() }
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.refreshCw, size: 18, color: wait > 0 || outOfCodes ? Theme.Color.appTextSecondary : Theme.Color.appText)
                Text("Send it again")
                    .scaledFont(16)
                    .foregroundStyle(wait > 0 || outOfCodes ? Theme.Color.appTextSecondary : Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                if outOfCodes {
                    Text("tomorrow").scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
                } else if wait > 0 {
                    Text(ClaimWait.text(wait))
                        .scaledFont(16)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(Spacing.s4)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(wait > 0 || outOfCodes)
        .accessibilityLabel("Send it again")
        .accessibilityValue(outOfCodes ? "Tomorrow" : wait > 0 ? ClaimWait.spoken(wait) : "")
        .accessibilityIdentifier("businessClaim.resend")
    }
}

/// A row in the "Send it again" card: icon, title, chevron.
struct ClaimLinkRow: View {
    let icon: PantopusIcon
    let title: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: Theme.Color.appText)
                    .accessibilityHidden(true)
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            .padding(Spacing.s4)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

/// K5: a refusal in one plain sentence, with the next thing to do.
struct ClaimRefusalNotice: View {
    let refusal: ClaimRefusal
    @Bindable var model: BusinessClaimModel

    var body: some View {
        switch refusal.code {
        case "wrong_code":
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(wrongCodeSentence)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                Text("After the fifth wrong try this code stops working and you ask for a new one.")
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("businessClaim.refusal.wrong_code")
        case "record_linked":
            ClaimNotice(tone: .error, text: refusal.message) {
                ClaimOutlineButton(title: "Write to support") { model.writeToSupport() }
            }
            .accessibilityIdentifier("businessClaim.refusal.record_linked")
        case "could_not_send":
            ClaimNotice(tone: .warning, text: refusal.message) {
                if model.canCallInstead {
                    ClaimOutlineButton(title: "Call me instead") { Task { await model.callInstead() } }
                }
            }
            .accessibilityIdentifier("businessClaim.refusal.could_not_send")
        case "code_expired", "too_many_tries", "not_found":
            ClaimNotice(tone: .warning, icon: .clock, text: refusal.message)
                .accessibilityIdentifier("businessClaim.refusal.\(refusal.code ?? "")")
        case "too_many_codes":
            ClaimNotice(tone: .warning, icon: .clock, text: refusal.message)
                .accessibilityIdentifier("businessClaim.refusal.too_many_codes")
        case "no_phone_on_record", "no_domain_on_record", "no_street_for_mail", "home_address", "proof_unavailable":
            ClaimNotice(tone: .warning, text: refusal.message) {
                ClaimOutlineButton(title: "Prove it another way") { model.openOtherWays() }
            }
            .accessibilityIdentifier("businessClaim.refusal.\(refusal.code ?? "")")
        default:
            ClaimNotice(tone: .error, text: refusal.message)
                .accessibilityIdentifier("businessClaim.refusal.\(refusal.code ?? "other")")
        }
    }

    private var wrongCodeSentence: String {
        guard let left = refusal.triesLeft else { return refusal.message }
        return "That code doesn't match. \(left == 1 ? "1 try" : "\(left) tries") left."
    }
}

struct ClaimOutlineButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
                .padding(.horizontal, Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Six digit boxes over one hidden field: the keyboard offers the code from the text, a paste fills all six, and
/// the boxes go red when the code didn't match.
struct ClaimCodeBoxes: View {
    @Binding var code: String
    var isError = false
    var isDisabled = false
    var identifier = "businessClaim.codeField"
    var onComplete: ((String) -> Void)?
    @FocusState private var focused: Bool
    /// The code just refused, while it is in the boxes (the business claim leaves it there, until a new one is sent).
    @State private var refused: String?

    var body: some View {
        ZStack {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<6, id: \.self) { index in
                    box(index)
                }
            }
            .allowsHitTesting(false)
            TextField("", text: Binding(get: { code }, set: apply))
                .textContentType(.oneTimeCode)
                .keyboardType(.numberPad)
                .focused($focused)
                .opacity(0.02)
                .frame(width: 1, height: 1)
                .disabled(isDisabled)
                .accessibilityIdentifier(identifier)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { if !isDisabled { focused = true } }
        .opacity(isDisabled ? 0.6 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Six-digit code")
        .accessibilityValue(code.isEmpty ? "Empty" : code.map(String.init).joined(separator: " "))
        .accessibilityHint(isDisabled ? "" : "Double-tap to type the code")
        .accessibilityAction { if !isDisabled { focused = true } }
        .onChange(of: isError, initial: true) { if isError { refused = code.count == 6 ? code : nil } }
        .onChange(of: code) { if code.isEmpty { refused = nil } }
        .task(id: isDisabled) {
            guard !isDisabled, code.isEmpty else { return }
            try? await Task.sleep(nanoseconds: 250_000_000)
            focused = true
        }
    }

    /// Typed, pasted or offered by the keyboard, one digit or all six at once. iOS can hand over the same text twice, so
    /// the same text always gives the same code; six digits that weren't there complete it.
    private func apply(_ raw: String) {
        let typed = String(added(in: raw.filter(\.isNumber)).prefix(6))
        let isNew = typed != code
        code = typed
        if typed.count == 6, isNew { onComplete?(typed) }
    }

    /// What was put after, before or inside the refused code: it starts a new one, instead of six backspaces first.
    private func added(in digits: String) -> String {
        guard let refused, digits.count > refused.count else { return digits }
        if digits.hasPrefix(refused) { return String(digits.dropFirst(refused.count)) }
        if digits.hasSuffix(refused) { return String(digits.dropLast(refused.count)) }
        let front = digits.commonPrefix(with: refused).count
        guard digits.hasSuffix(refused.dropFirst(front)) else { return digits }
        return String(digits.dropFirst(front).dropLast(refused.count - front))
    }

    private func box(_ index: Int) -> some View {
        let chars = Array(code)
        let char = index < chars.count ? String(chars[index]) : ""
        let isCaret = focused && !isDisabled && index == min(code.count, 5) && code.count < 6
        let border: Color = isError ? Theme.Color.error : isCaret ? Theme.Color.business : Theme.Color.appBorder
        return RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(border, lineWidth: isError || isCaret ? 2 : 1)
            )
            .overlay(
                Text(char)
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                    .foregroundStyle(Theme.Color.appText)
            )
            .frame(maxWidth: 56)
            .frame(height: 60)
    }
}

/// The website check: a TXT record or a meta tag, each with Copy, then "Check my website".
struct ClaimWebsiteCheck: View {
    @Bindable var model: BusinessClaimModel
    @State private var copied: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            HeadlineBlock(
                "Add a line to your website",
                subtitle: "Put one of these on \(model.start?.domain ?? model.candidate?.websiteDomain ?? "your website"), "
                    + "then tap Check my website. Either one works."
            )
            if let start = model.start {
                if let txt = start.txtRecord {
                    copyBlock(title: "A TXT record in your domain's DNS", value: txt, id: "txt")
                }
                if let meta = start.metaTag {
                    copyBlock(title: "Or this tag in your home page's <head>", value: meta, id: "meta")
                }
            }
            if let refusal = model.refusal {
                if refusal.code == "not_found_yet" {
                    ClaimNotice(
                        tone: .warning,
                        text: "We didn't find it yet. DNS changes can take a few minutes; try again shortly."
                    )
                } else {
                    ClaimRefusalNotice(refusal: refusal, model: model)
                }
            }
            ClaimLinkRow(icon: .arrowRightLeft, title: "Try another way", identifier: "businessClaim.tryAnother") {
                model.openOtherWays()
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }

    private func copyBlock(title: String, value: String, id: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title)
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(alignment: .top, spacing: Spacing.s2) {
                Text(value)
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(Theme.Color.appText)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    UIPasteboard.general.string = value
                    copied = id
                } label: {
                    Text(copied == id ? "Copied" : "Copy")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(copied == id ? "Copied" : "Copy \(title)")
                .accessibilityIdentifier("businessClaim.copy.\(id)")
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }
}
