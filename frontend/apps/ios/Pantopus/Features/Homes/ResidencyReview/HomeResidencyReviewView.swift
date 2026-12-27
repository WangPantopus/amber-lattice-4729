import SwiftUI

/// One request to join the Home: who asks, the access they have, and the decision. A sheet of its own on phones; beside the
/// queue on a big screen, where the facts and the decision stand side by side once there is room for both.
struct HomeResidencyReviewView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.besideList) private var besideList
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State var model: HomeResidencyReviewViewModel
    /// The decision the queue beside was last told of: reading the review again says it anew.
    @Binding var toldOf: String?
    @State private var visible = false
    /// The pane's width beside the queue.
    @State private var width: CGFloat = 0
    @FocusState private var reasonFocused: Bool

    init(model: HomeResidencyReviewViewModel, toldOf: Binding<String?> = .constant(nil)) {
        _model = State(initialValue: model)
        _toldOf = toldOf
    }

    var body: some View {
        if isOpenedBesideList {
            whileOnScreen(pane)
        } else {
            NavigationStack {
                whileOnScreen(sheetForm)
            }
            .keepsTypedWords(holdsReason)
            .mailClosesOnEscape(dropsWords: holdsReason) {
                model.suspend()
                dismiss()
            }
        }
    }

    /// A reason typed and not sent.
    private var holdsReason: Bool {
        !model.reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var sheetForm: some View {
        Form {
            facts
            decision
        }
        .navigationTitle("Request to join")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { model.suspend()
                    dismiss()
                }.accessibilityIdentifier("homeResidencyReview.close")
            }
            ToolbarItem(placement: .confirmationAction) { reloadOrDone }
        }
    }

    /// Beside the queue: its own bar, and the decision past the facts from the width that holds a phone's column of each.
    private var pane: some View {
        let splits = width >= FormColumns.minimumWidth && !dynamicTypeSize.isAccessibilitySize
        return VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s3) {
                Text("Request to join")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s0)
                reloadOrDone
                    .frame(minHeight: 44)
            }
            .padding(.horizontal, Spacing.s5)
            .frame(minHeight: 52)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            HStack(spacing: Spacing.s0) {
                if splits {
                    Form { facts }
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
                }
                // The decision's fields stay in this form through a turn, and with them the cursor.
                Form {
                    if !splits { facts }
                    decision
                }
                // One column in a wide pane keeps a reading width.
                .contentMargins(.horizontal, !splits && width > 712 ? (width - 672) / 2 : nil, for: .scrollContent)
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
        .onChange(of: model.receipt == nil ? nil : model.pending?.requestId) { _, decided in
            // Decided: the request leaves the queue; this page keeps saying so until Done.
            guard let decided, decided != toldOf else { return }
            toldOf = decided
            besideList?.itemChanged()
        }
        // Another request, a tab or Back asks before it throws the reason away.
        .hasUnsavedChanges(holdsReason)
    }

    /// The read when it shows, and nothing of it kept once it doesn't.
    private func whileOnScreen(_ page: some View) -> some View {
        page
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("homeResidencyReview")
            .task { visible = true
                guard isOpenedBesideList else { return await model.open() }
                await model.openAfterPrevious(goingOnFrom: toldOf)
                if model.isCurrent, model.review != nil, model.pending == nil { toldOf = nil }
            }
            .onDisappear { visible = false
                retire()
            }
            .onChange(of: scenePhase) { _, phase in
                guard visible else { return }
                if phase == .active { Task { await model.open() } } else { retire() }
            }
            .onChange(of: model.isCurrent) { _, current in if !current { retire() } }
    }

    @ViewBuilder private var reloadOrDone: some View {
        if reasonFocused {
            Button("Done") { reasonFocused = false }.accessibilityIdentifier("homeResidencyReview.keyboardDone")
        } else {
            Button("Reload") { Task { await model.open() } }
                .disabled(model.isWorking || model.isGoingOn || !model.isCurrent)
                .accessibilityLabel("Reload")
                .accessibilityIdentifier("homeResidencyReview.reload")
        }
    }

    @ViewBuilder private var facts: some View {
        if !model.isCurrent {
            Text("Your account changed. Close this and open it again to continue.")
        } else {
            if model.isWorking || model.isGoingOn {
                ProgressView("Loading…").accessibilityIdentifier("homeResidencyReview.loading")
            }
            if let error = model.error {
                Text(error).foregroundStyle(Theme.Color.error).accessibilityIdentifier("homeResidencyReview.error")
            }
            if let review = model.review, !model.isGoingOn {
                request(review)
            } else if model.opened, model.error == nil, !model.isWorking, !model.isGoingOn {
                Text("Nothing to finish here. Choose a request to review.")
                    .accessibilityIdentifier("homeResidencyReview.empty")
            }
        }
    }

    @ViewBuilder private var decision: some View {
        if model.isCurrent, model.review != nil, !model.isGoingOn {
            if let pending = model.pending {
                recovery(pending)
            } else if model.showsDecisionForm {
                controls
            } else if !model.isWorking {
                Text(model.unavailableDecisionMessage)
                    .accessibilityIdentifier("homeResidencyReview.noPendingClaim")
            }
        }
    }

    private func retire() {
        reasonFocused = false
        model.suspend()
    }

    /// Who asks, what they say, and what they see of this home now, in the website's words; the dates wait under "Details".
    private func request(_ review: HomeResidencyCurrentReview) -> some View {
        Section {
            let asks = review.claim["status"]?.stringValue == "pending" ? "asks" : "asked"
            Text(model.claimant.map { "\($0) \(asks) to join your home" } ?? "Request to join")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("homeResidencyReview.title")
            Text(livesHere(review))
            if review.claim["status"]?.stringValue != "pending" {
                Text(claimStatus(review.claim["status"])).accessibilityIdentifier("homeResidencyReview.claimStatus")
            }
            if let note = review.claim["review_note"]?.stringValue, !note.isEmpty { Text("Note: \(note)") }
            Text(seesNow(review)).fontWeight(.medium).accessibilityIdentifier("homeResidencyReview.access")
            if let occupancy = review.occupancy, !dates(of: occupancy).isEmpty || occupancy["age_band"]?.stringValue != nil {
                DisclosureGroup("Details") {
                    Text("Verification: \(verification(review))")
                    if occupancy["age_band"]?.stringValue != nil { Text("Age group: \(words(occupancy["age_band"]))") }
                    ForEach(dates(of: occupancy), id: \.self) { key in
                        LabeledContent(dateTitle(key), value: dateLabel(occupancy[key]))
                    }
                }
                .accessibilityIdentifier("homeResidencyReview.details")
            }
            if model.pending != nil { Text("Above is how the request looks now. Your saved answer is below.").font(.caption) }
        }
    }

    private var controls: some View {
        Section {
            if model.action == .approve {
                Picker("Let \(them) in as", selection: $model.role) {
                    ForEach(HomeResidencyReviewRole.allCases, id: \.self) { Text($0.label).tag($0) }
                }.accessibilityIdentifier("homeResidencyReview.role")
                Text("It doesn’t make them an owner. You can change the role or remove them later.").font(.caption)
            } else {
                Text(afterNo).font(.caption)
                TextField("Why not? (optional)", text: $model.reason, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($reasonFocused)
                    .accessibilityIdentifier("homeResidencyReview.reason")
                    .typesInFieldOnTap(reach: Spacing.s2)
                Text("\(model.reason.utf16.count)/2000").font(.caption)
            }
            Button(model.action == .approve ? "Let \(them) in" : "Say no") { reasonFocused = false
                Task { await model.submit() }
            }
            .fontWeight(.semibold)
            .disabled(!model.canSubmit)
            .accessibilityIdentifier("homeResidencyReview.submit")
            Button(model.action == .approve ? "Say no instead" : "Let \(them) in instead") { reasonFocused = false
                model.action = model.action == .approve ? .reject : .approve
            }.accessibilityIdentifier("homeResidencyReview.action")
        }.disabled(!model.canDecide)
    }

    private func recovery(_ pending: PendingHomeResidencyReview) -> some View {
        let letsIn = pending.action == .approve
        return Section(model.receipt == nil ? "Check your last answer" : letsIn ? "You let \(them) in" : "You said no to \(them)") {
            if model.receipt == nil { Text("You chose: \(letsIn ? "Let \(them) in" : "Say no")") }
            if let role = pending.role { Text("Role: \(role.label)") }
            if let reason = pending.reason, !reason.isEmpty { Text("Reason: \(reason)") }
            if let receipt = model.receipt {
                Text("Saved \(dateLabel(.string(receipt.recordedAt)))")
            } else {
                Text("We couldn’t confirm your answer went through. Try again; it won’t be applied twice.")
                    .font(.caption)
            }
            if model.isRecoveringAnotherClaim { Text("Finish this before you answer another request.").font(.caption) }
            if model.canRetry {
                Button(model.receipt != nil ? "Save again" : "Try again") { Task { await model.retry() } }
                    .accessibilityIdentifier("homeResidencyReview.retry")
            }
            if model.canAcknowledge {
                Button(pending.receipt != nil ? "Done" : "Start over") {
                    // A decision left over from another request: this one is reviewed next.
                    let isDone = pending.receipt != nil && !model.isRecoveringAnotherClaim
                    Task {
                        await model.acknowledge()
                        guard isDone, model.pending == nil, model.error == nil else { return }
                        // Beside the queue the next request takes its place.
                        if let besideList {
                            besideList.close()
                        } else {
                            model.suspend()
                            dismiss()
                        }
                    }
                }
                .accessibilityIdentifier("homeResidencyReview.acknowledge")
            }
        }
    }
}

// MARK: - Words

/// The page's sentences, the same as on the website and Android.
extension HomeResidencyReviewView {
    private func dates(of occupancy: [String: JSONValue]) -> [String] {
        ["start_at", "end_at", "access_start_at", "access_end_at", "verification_expires_at"].filter { occupancy[$0]?.stringValue != nil }
    }

    private func livesHere(_ review: HomeResidencyCurrentReview) -> String {
        let says = switch review.claim["claimed_role"]?.stringValue {
        case "renter", "tenant": "Says they rent here"
        case "household", "member": "Says they live here with you"
        default: "Didn’t say how they live here"
        }
        guard let address = review.claim["claimed_address"]?.stringValue, !address.isEmpty else { return says + "." }
        return "\(says), at \(address)."
    }

    /// In the household already: a request beside that changes nothing they have.
    private func isMember(_ review: HomeResidencyCurrentReview) -> Bool {
        review.occupancy?["is_active"] == .bool(true) && review.occupancy?["verification_status"]?.stringValue == "verified"
    }

    /// What they can see of this home now. A request that waits, or was turned down, keeps a row that opens nothing.
    private func seesNow(_ review: HomeResidencyCurrentReview) -> String {
        let who = model.firstName ?? "They"
        let verb = model.firstName == nil ? "are" : "is"
        if isMember(review) {
            let role = roleLabel(review.occupancy?["role_base"] == .null ? review.occupancy?["role"] : review.occupancy?["role_base"])
            return "\(who) \(verb) already in this household, as \(role.lowercased())."
        }
        if review.onProbation {
            return "Nobody answered in 7 days, so \(model.firstName ?? "they") \(verb) on probation: household records stay private "
                + "until you decide."
        }
        if review.provedByMail {
            return "\(who) proved this address by mail and \(verb) waiting for the review time to pass. "
                + "Household records stay private until then."
        }
        return "\(who) can’t see anything in this home yet."
    }

    /// What a no does to this person, before it is said.
    private var afterNo: String {
        guard let review = model.review else { return "" }
        if review.onProbation {
            return "Saying no also ends their probation, and they can’t ask again. "
                + "If they prove the address by mail, Pantopus reviews it."
        }
        if review.provedByMail {
            return "They proved this address by mail, so Pantopus then reviews their proof and decides. They have no access until then."
        }
        if isMember(review) { return "This declines the request. It doesn’t change the access they have now." }
        return "\(model.firstName ?? "They") still won’t see anything in this home."
    }

    private var them: String {
        model.firstName ?? "them"
    }

    private func words(_ value: JSONValue?) -> String {
        (value?.stringValue ?? "Not given").replacingOccurrences(of: "_", with: " ")
    }

    private func claimStatus(_ value: JSONValue?) -> String {
        switch value?.stringValue {
        case "pending": "Waiting for your decision"
        case "verified": "Approved"
        case "rejected": "Rejected"
        default: words(value)
        }
    }

    private func roleLabel(_ value: JSONValue?) -> String {
        value?.stringValue.flatMap(HomeResidencyReviewRole.init(rawValue:))?.label ?? words(value)
    }

    private func verification(_ review: HomeResidencyCurrentReview) -> String {
        if review.onProbation { return "On probation (nobody answered their request in 7 days)" }
        let value = review.occupancy?["verification_status"]
        return switch value?.stringValue {
        case "verified": "Verified"
        case "pending_approval": "Waiting for approval"
        case "pending_postcard": "Waiting for a postcard"
        case "provisional_bootstrap", "provisional": "Provisional"
        case "moved_out": "Left this home"
        case "inactive": "Removed"
        case "suspended_challenged": "Suspended after a household no"
        default: words(value)
        }
    }

    private func dateTitle(_ key: String) -> String {
        [
            "start_at": "Membership starts",
            "end_at": "Membership ends",
            "access_start_at": "Access starts",
            "access_end_at": "Access ends",
            "verification_expires_at": "Verification expires"
        ][key] ?? key
    }

    private func dateLabel(_ value: JSONValue?) -> String {
        guard let value = value?.stringValue else { return "Not set" }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var date = formatter.date(from: value)
        if date == nil { formatter.formatOptions = [.withInternetDateTime]
            date = formatter.date(from: value)
        }
        return date?.formatted(date: .abbreviated, time: .shortened) ?? "Unavailable"
    }
}
