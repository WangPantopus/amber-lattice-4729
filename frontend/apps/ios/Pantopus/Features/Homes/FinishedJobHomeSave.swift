//
//  FinishedJobHomeSave.swift
//  Pantopus
//
//  "Save to my home" on a finished task and a finished request: the receipt stays private, and the job goes into a home's
//  record only when its person has read what is saved and who can read it, and presses Save. Drawn as on a Crew Day's
//  visit (`CrewDayHomeSave`).
//

import SwiftUI

/// What was finished, and where its `home-save` answers.
enum FinishedJob: Hashable {
    /// A task. Its person says which home it was for.
    case task(id: String)
    /// A request. Its home is its own.
    case request(id: String, home: FinishedJobHomeDTO)

    var noun: String {
        switch self {
        case .task: "task"
        case .request: "job"
        }
    }

    func preview(in home: FinishedJobHomeDTO) -> Endpoint {
        switch self {
        case let .task(id): GigsEndpoints.homeSave(gigId: id, homeId: home.id)
        case let .request(id, _): DispatchEndpoints.homeSave(id: id)
        }
    }

    func save(in home: FinishedJobHomeDTO, review: String, showsPrice: Bool) -> Endpoint {
        switch self {
        case let .task(id):
            GigsEndpoints.saveToHome(gigId: id, body: .init(review: review, homeId: home.id, showPrice: showsPrice))
        case let .request(id, _):
            DispatchEndpoints.saveToHome(id: id, body: .init(review: review))
        }
    }
}

/// On a finished job, for the person who asked for it. With no home to save to, nothing stands here.
struct FinishedJobHomeSave: View {
    let job: FinishedJob
    /// The page already knows that it is in the record.
    var isSaved = false
    /// Around the card, and only when there is one.
    var margins = EdgeInsets()
    var onSaved: @MainActor () async -> Void = {}

    @State private var homes: [FinishedJobHomeDTO] = []
    /// Where it is saved.
    @State private var savedIn: String?
    @State private var isOpen = false

    private var showsSaved: Bool {
        isSaved || savedIn != nil
    }

    private var showsCard: Bool {
        showsSaved || !homes.isEmpty
    }

    var body: some View {
        // Always there, so what it reads can arrive later.
        VStack(spacing: Spacing.s0) {
            if showsSaved {
                CrewDayPanel(identifier: "homeSave.saved") {
                    CrewDayQuietLine(icon: .checkCircle, text: "Saved in the record of \(savedIn ?? "your home").")
                }
            } else if !homes.isEmpty {
                CrewDayPanel(title: "Save to my home?", identifier: "homeSave") {
                    CrewDayWords(text: "Keep what was done and when with your home. Nothing is saved until you read it and press Save.")
                    CrewDayIconButton(title: "See what would be saved", icon: .home) { isOpen = true }
                        .accessibilityIdentifier("homeSave.open")
                }
            }
        }
        .padding(showsCard ? margins : EdgeInsets())
        .task(id: job) { await read() }
        .sheet(isPresented: $isOpen) {
            FinishedJobHomeSaveSheet(job: job, homes: homes, onClose: { isOpen = false }, onSaved: { home in
                savedIn = home.name
                isOpen = false
                Task { await onSaved() }
            })
        }
    }

    private func read() async {
        switch job {
        case let .request(_, home):
            homes = [home]
        case let .task(id):
            // An older server has nothing to save to: the card stays away.
            guard let now: FinishedJobSaveDTO = try? await APIClient.shared.request(GigsEndpoints.homeSave(gigId: id)) else { return }
            homes = now.homes
            savedIn = now.saved ? now.home?.name ?? "your home" : nil
        }
    }
}

private struct FinishedJobHomeSaveSheet: View {
    let job: FinishedJob
    let homes: [FinishedJobHomeDTO]
    let onClose: @MainActor () -> Void
    let onSaved: @MainActor (FinishedJobHomeDTO) -> Void

    /// What is read from the server: one home, once more after each turn.
    private struct Reading: Equatable {
        var home: FinishedJobHomeDTO?
        var turn = 0
    }

    @State private var reading = Reading()
    @State private var preview: FinishedJobSaveDTO?
    @State private var showsPrice = false
    @State private var isReading = false
    @State private var isSaving = false
    @State private var problem: String?
    @State private var needsAge = false
    @State private var editsProfile = false

    var body: some View {
        CrewDaySheet(title: "Save to my home", isBusy: isSaving, detents: [.large], hasDock: hasDock, onClose: onClose) {
            if homes.count > 1 { choices }
            if let preview {
                details(preview)
            } else if isReading {
                ProgressView().frame(maxWidth: .infinity, minHeight: 88).accessibilityLabel("Loading")
            }
            if needsAge {
                CrewDayIconButton(title: "Add my date of birth", icon: .user) { editsProfile = true }
                    .accessibilityIdentifier("homeSave.addAge")
            }
        } dock: {
            CrewDayProblemNote(text: problem)
            if preview != nil {
                PrimaryButton(title: "Save to my home", isLoading: isSaving) { await save() }
                    .accessibilityIdentifier("homeSave.save")
            } else if problem != nil, !isReading {
                PrimaryButton(title: "Try again") { again() }
                    .accessibilityIdentifier("homeSave.again")
            }
        }
        .task(id: reading) { await read() }
        .sheet(isPresented: $editsProfile, onDismiss: { again() }, content: {
            EditProfileView().presentationSizingPageOnIPad()
        })
        // With one home there is nothing to choose. With more, nothing is chosen for them.
        .onAppear { if homes.count == 1 { reading.home = homes.first } }
    }

    private var hasDock: Bool {
        preview != nil || problem != nil
    }

    private var choices: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "Which home was it for?")
            ForEach(homes) { home in
                CrewDayChoice(
                    title: home.name,
                    detail: home.address == home.name ? nil : home.address,
                    isOn: reading.home?.id == home.id
                ) {
                    guard reading.home?.id != home.id else { return }
                    forget()
                    reading.home = home
                }
                .accessibilityIdentifier("homeSave.home.\(home.id)")
            }
        }
        .disabled(isSaving)
    }

    @ViewBuilder
    private func details(_ preview: FinishedJobSaveDTO) -> some View {
        CrewDayPanel(title: "What is saved") { CrewDayRows(rows: rows(preview)) }
        if let price = preview.priceCents, price > 0 {
            CrewDayChoice(
                title: "Also save the price, \(CrewDayMoney.text(price))",
                detail: "Left out unless you tick this.",
                isBox: true,
                isOn: showsPrice
            ) { showsPrice.toggle() }
                .disabled(isSaving)
                .accessibilityIdentifier("homeSave.price")
        }
        CrewDayPanel(title: "Who can read it", identifier: "homeSave.readers") {
            CrewDayWords(text: readers(preview.otherReaders ?? 0))
            CrewDayQuietLine(icon: .lock, text: "Nothing else is saved. Photos, notes and messages stay with the \(job.noun).")
        }
    }

    private func rows(_ preview: FinishedJobSaveDTO) -> [CrewDayRows.Row] {
        let day = StorefrontTime.date(preview.doneAt)?.formatted(date: .long, time: .omitted)
        let place = reading.home.map { $0.address ?? $0.name }
        let all: [(label: String, value: String?)] = [
            ("Home", place), ("Work", preview.service), ("Date", day), ("Done by", preview.doneBy)
        ]
        return all.compactMap { row in row.value.map { CrewDayRows.Row(label: row.label, value: $0) } }
    }

    private func readers(_ others: Int) -> String {
        let now = others == 0
            ? "Only you can read it now."
            : "You and \(others) other \(others == 1 ? "person" : "people") can read it now."
        return "\(now) People who can see this home’s record later can read it too."
    }

    /// What was read no longer holds: it goes, and so does the yes to it.
    private func forget() {
        (preview, showsPrice, problem, needsAge) = (nil, false, nil, false)
    }

    private func again() {
        forget()
        reading.turn += 1
    }

    private func read() async {
        guard let home = reading.home else { return }
        isReading = true
        do {
            let now: FinishedJobSaveDTO = try await APIClient.shared.request(job.preview(in: home))
            guard !Task.isCancelled else { return }
            isReading = false
            if now.saved {
                onSaved(home)
            } else if now.review == nil || now.service == nil || now.otherReaders == nil || (now.homeId ?? home.id) != home.id {
                problem = "This home changed. Close this page and open it again."
            } else {
                preview = now
            }
        } catch {
            // Another home was chosen, or the page closed: its own reading says what comes of it.
            guard !Task.isCancelled else { return }
            isReading = false
            show(error)
        }
    }

    private func save() async {
        guard !isSaving, let home = reading.home, let review = preview?.review else { return }
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            let answer: FinishedJobSaveDTO = try await APIClient.shared.request(job.save(in: home, review: review, showsPrice: showsPrice))
            if answer.saved { onSaved(home) } else { problem = "We couldn’t save it. Please try again." }
        } catch {
            show(error)
            // Somebody else can read it now, or something in it changed: it stands here anew, and the price is ticked anew.
            if CrewDayErrors.code(error) == "HOME_REVIEW_CHANGED" { reading.turn += 1 }
        }
    }

    /// A no takes away what was read. After a lost answer it stays: the same press again saves it once.
    private func show(_ error: any Error) {
        let code = CrewDayErrors.code(error)
        if code?.hasPrefix("HOME_") == true || CrewDayErrors.deniesAccess(error) { (preview, showsPrice) = (nil, false) }
        needsAge = code == "HOME_RECORD_AGE"
        problem = CrewDayErrors.message(error)
    }
}
