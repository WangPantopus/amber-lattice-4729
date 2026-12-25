//
//  PlanChangeScreen.swift
//  Pantopus
//
//  Board H11 "Change the time": the new start and end, what it was, and
//  when people are in and the start moves by more than 30 minutes (or a
//  public plan moves to another place, with the H6 picker), the warning
//  and a preview of the "Still coming?" push they'll get. The server sends
//  it (`PATCH /api/plans/:id`). In two columns on a big screen: the time, the
//  warning and the push on one side, the rest of the plan on the other. Under
//  an open month the warning would be out of sight: it goes with the rest.
//

import SwiftUI

struct PlanChangeScreen: View {
    let planId: String
    /// What a suggestion filled in.
    var ask = PlanChangeAsk()
    let onBack: () -> Void

    @State private var plan: PlanDetailDTO?
    @State private var start = Date()
    @State private var end = Date()
    @State private var monthPlace: PlanMonthPlace = .inRow
    @State private var isSaving = false
    @State private var error: String?
    /// The H6 picker's draft, for moving a public plan.
    @State private var placeDraft: PlanComposerModel?
    @State private var newPlace: PlanPlaceOptionDTO?
    /// A business's plan (Plans with businesses): the business as this person may post for it, and the
    /// location it moves to. A business's plan meets only at its own locations.
    @State private var business: PlanHostAsBusinessDTO?
    @State private var newLocationId: String?
    @State private var choosingLocation = false
    /// How it repeats (Plans step 2), sent only when the host changed it; nil where repeating isn't offered.
    @State private var repeating: PlanRepeatDraft?
    /// An online plan's new link (Plans step 3), nil while it's the same.
    @State private var newLink: String?
    /// Plans for the holidays: a private plan's room and "Kids welcome", sent only when changed.
    @State private var room = PlanRoomChange()
    /// The extras: chip in as the plan has it and as changed here (08-extras section 3).
    @State private var chipIn = PlanChipInEdit()
    /// Find a date: the offered times while the plan is picking (08-extras section 2).
    @State private var times = PlanTimesEdit()
    /// The gift exchange as the plan has it and as changed here (08-extras section 4).
    @State private var gift = PlanGiftEdit()
    /// "Let the table go too?", once the change is saved.
    @State private var tableQuestion: TableQuestionDTO?
    /// Everything as it was read, to tell whether something isn't saved.
    @State private var opened: Fields?

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: "Change the time", plan: plan?.card.title, leading: .back, onLeading: onBack)
            ScrollView {
                PlanPageSections(column: PlanPageWidth.dateColumn) {
                    if let card = plan?.card {
                        Group { if times.isPicking { PlanChangeTimesCard(edit: $times) } else { when(card) } }
                            .planPageSection(.leading, order: 0)
                        details(card)
                        Group {
                            if asksStillComing(card) { warning(card) }
                            if asksStillComing(card) { preview(card) }
                        }
                        .planPageSection(warningColumn(card), order: 2, spacing: Spacing.s5)
                    } else {
                        // An iPad's card has the month open in it.
                        Shimmer(width: nil, height: WideLayout.isPad ? 320 : 120, cornerRadius: Radii.xl)
                            .planPageSection(.leading, order: 0)
                        // What else the plan has comes in beside the time.
                        if WideLayout.isBigScreen, error == nil {
                            Shimmer(width: nil, height: 120, cornerRadius: Radii.xl)
                                .planPageSection(.trailing, order: 1, spacing: Spacing.s5)
                        }
                    }
                    if let error, plan == nil {
                        PlanChangeErrorLine(text: error).planPageSection(.leading, order: 3, spacing: Spacing.s5)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            if let card = plan?.card { footer(card) }
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .tellsPlanPages(unsaved: opened != nil && opened != fields)
        .task { await load() }
        .modifier(AsksAboutTable(question: $tableQuestion) { words in
            PlansNavigator.shared.said = words.map { .init(planId: planId, words: $0) }
            onBack()
        })
        .sheet(item: $placeDraft) { draft in
            PlanPlacePicker(model: draft) {
                newPlace = draft.place ?? newPlace
                placeDraft = nil
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planChange")
    }

    /// Where it is, and what else this plan has: beside the time on a big screen.
    private func details(_ card: PlanCardDTO) -> some View {
        Group {
            if card.isBusiness {
                businessPlace(card)
                PlanChangeMoneyRows(card: card, business: business) // B2's price, B5's pay rows
                PlanChangeDealRow(card: card, business: business)
            } else if card.isOnline {
                PlanChangeOnlineLink(current: plan?.place?.link, newLink: $newLink)
            } else if card.placeKind != .home { place(card) }
            if card.changesRoom { PlanChangeRoomRows(room: $room, seatsTaken: card.goingCount) }
            if card.changesChipIn { PlanChipInFormCard(draft: $chipIn.draft, identifierPrefix: "planChangeChipIn") }
            if card.changesGift {
                PlanGiftFormCard(draft: $gift.draft, start: start, isDrawn: gift.isDrawn, identifierPrefix: "planChangeGift")
            }
        }
        .planPageSection(.trailing, order: 1, spacing: Spacing.s5)
    }

    private func place(_ card: PlanCardDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("Where")
            Button { placeDraft = draft(card) } label: {
                PlanFormCard {
                    HStack(spacing: Spacing.s3) {
                        Text(newPlace?.name ?? plan?.place?.name ?? card.area.label)
                            .planFont(.body)
                            .foregroundStyle(newPlace == nil ? Theme.Color.appText : Theme.Color.primary700)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(.vertical, Spacing.s2)
                    .frame(minHeight: 52)
                }
                .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Where: \(newPlace?.name ?? plan?.place?.name ?? card.area.label)")
            .accessibilityHint("Choose another place")
            .accessibilityIdentifier("planChangePlace")
        }
    }

    /// The H6 picker, for this plan's time and people.
    private func draft(_ card: PlanCardDTO) -> PlanComposerModel {
        let draft = PlanComposerModel(start: PlansHostStart(kind: card.kind))
        // A private plan moves anywhere (Plans step 1): the picker's map has no 3-mile circle.
        draft.privacy.audience = card.privatePart.audience
        draft.place = newPlace
        // H6 reads each place's hours for the plan's time and orders by fit, as when hosting.
        draft.title = card.title
        draft.startsNow = false
        draft.start = start
        draft.end = end
        if let sport = card.details?.sport { draft.sport = sport }
        return draft
    }

    /// Where a business's plan meets: one of its own locations, chosen from "Where?".
    private func businessPlace(_ card: PlanCardDTO) -> some View {
        let locations = business?.locations ?? []
        let chosen = locations.first { $0.id == newLocationId }
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("Where")
            Button { if locations.count > 1 { choosingLocation = true } } label: {
                PlanBusinessLocationRow(
                    name: chosen.map { PlanBusinessLocationRow.name($0, business: business) } ?? card.businessPlace?.name,
                    address: chosen?.address ?? card.businessPlace?.address,
                    avatarUrl: card.business?.avatarUrl,
                    choosable: locations.count > 1
                )
                .placeCardHover(opens: locations.count > 1, isCard: true)
            }
            .buttonStyle(.plain)
            .accessibilityHint(locations.count > 1 ? "Choose another of your business's locations" : "")
            .accessibilityIdentifier("planChangePlace")
            .confirmationDialog("Where?", isPresented: $choosingLocation, titleVisibility: .visible) {
                ForEach(locations) { location in
                    Button(PlanBusinessLocationRow.line(location, business: business)) {
                        // Choosing the place it's already at changes nothing.
                        let here = card.businessPlace?.coordinate.map {
                            abs($0.latitude - location.latitude) < 0.00001 && abs($0.longitude - location.longitude) < 0.00001
                        } ?? false
                        newLocationId = here ? nil : location.id
                    }
                    .accessibilityIdentifier("planBusinessLocation.\(location.id)")
                }
            }
        }
    }

    private func when(_ card: PlanCardDTO) -> some View {
        // A repeating plan's later date may already be further out (a monthly one): the picker keeps it.
        let days = Date()...max(
            Date().addingTimeInterval(TimeInterval(business?.limits.daysAhead ?? (card.isPrivate ? 60 : 14)) * 86400),
            card.startsAtDate ?? Date()
        )
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("When")
            VStack(spacing: 0) {
                PlanMonthBesideTimes(start: $start, range: days, stacks: true, shownAt: $monthPlace) { month in
                    DatePicker(
                        selection: $start,
                        in: days,
                        displayedComponents: month.isOpen ? .hourAndMinute : [.date, .hourAndMinute]
                    ) {
                        PlanDateLabel(text: "Starts", day: month.isOpen ? start : nil)
                    }
                    .id(month.isOpen)
                    .tint(Theme.Color.primary700)
                    .padding(.vertical, 10)
                    .onChange(of: start) { old, new in
                        // Keep the length when the start moves.
                        end = end.addingTimeInterval(new.timeIntervalSince(old))
                    }
                    Divider().overlay(Theme.Color.appBorder)
                    DatePicker(
                        selection: $end,
                        in: start.addingTimeInterval(15 * 60)...start.addingTimeInterval(8 * 3600),
                        displayedComponents: [.hourAndMinute]
                    ) {
                        Text("Ends").planFont(.body)
                    }
                    .padding(.vertical, 10)
                    if let repeating {
                        Divider().overlay(Theme.Color.appBorder)
                        PlanChangeRepeatsRow(draft: repeating, card: card, start: start, end: end, isNarrow: month == .beside)
                    }
                }
            }
            .padding(.horizontal, 14)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            if let original = card.startsAtDate, abs(original.timeIntervalSince(start)) >= 60 {
                Text("Was \(PlanFormat.timeBefore(original, now: start, timezone: card.timezone))")
                    .planFont(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    /// Everyone coming, parties counted in full ("Alex + 1" is two), as the board's "5 people are in".
    private func goingCount(_ card: PlanCardDTO) -> Int {
        let guests = (plan?.people ?? []).filter { !$0.isHost }
        return guests.isEmpty ? card.goingCount : guests.reduce(0) { $0 + max($1.partySize, 1) }
    }

    /// Moving the start by more than 30 minutes, or the place, asks everyone who's in.
    private func asksStillComing(_ card: PlanCardDTO) -> Bool {
        goingCount(card) > 0 && (placeChanged || timeMoved(card))
    }

    /// A new public place, another of the business's locations, or an online plan's new link.
    private var placeChanged: Bool {
        newPlace != nil || newLocationId != nil || newLink != nil
    }

    private func timeMoved(_ card: PlanCardDTO) -> Bool {
        guard let original = card.startsAtDate else { return false }
        return abs(original.timeIntervalSince(start)) > 30 * 60
    }

    private func footer(_ card: PlanCardDTO) -> some View {
        VStack(spacing: Spacing.s2) {
            // A refusal shows over Save: under the warning and the push preview it would be below the fold.
            if let error { PlanChangeErrorLine(text: error) }
            Button(action: save) {
                PlanButtonLabel(title: asksStillComing(card) ? "Save and ask them" : "Save", kind: .primary, isLoading: isSaving)
            }
            .planButton(.primary)
            .disabled(isSaving)
            .accessibilityIdentifier("planChangeSave")
            if let original = card.startsAtDate, !times.isPicking {
                Button("Keep \(PlanFormat.timeBefore(original, now: start, timezone: card.timezone))", action: onBack)
                    .planButton(.text, size: .extraSmall)
            }
        }
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
    }

    private func save() {
        guard !isSaving else { return }
        isSaving = true
        error = nil
        var body = UpdatePlanBody()
        // The times go only when they changed: a change to how it repeats alone moves nothing.
        if !times.isPicking, start != plan?.card.startsAtDate || end != plan?.card.endsAtDate {
            body.startsAt = PlanTime.string(start)
            body.endsAt = PlanTime.string(end)
        }
        body.repeatChange = repeating?.change
        if let newPlace {
            body.place = PlanPlaceBody(
                kind: .publicPlace,
                name: newPlace.name,
                address: newPlace.address,
                latitude: newPlace.latitude,
                longitude: newPlace.longitude,
                homeId: nil,
                placeId: newPlace.placeId
            )
        }
        body.businessLocationId = newLocationId
        if let card = plan?.card { room.apply(to: &body, card: card) }
        if let problem = times.apply(to: &body) {
            isSaving = false
            error = problem
            return
        }
        if plan?.card.changesGift == true, let problem = gift.apply(to: &body) {
            isSaving = false
            error = problem
            return
        }
        if plan?.card.changesChipIn == true, let problem = chipIn.apply(to: &body) {
            isSaving = false
            error = problem
            return
        }
        if let newLink {
            // The server's check first, with its sentence.
            guard let parsed = PlanOnlineLink.parse(newLink) else {
                isSaving = false
                error = PlanOnlineCopy.linkProblem
                return
            }
            body.place = .online(link: parsed.link)
        }
        Task {
            // Moving a public plan needs the same fresh nearby proof as posting one.
            let location = DeviceLocationProvider.shared
            if newPlace != nil, location.canLocateWithoutAsking,
               let fix = await location.requestCurrent(timeoutSeconds: 4) {
                body.gps = PlanGPSBody(latitude: fix.latitude, longitude: fix.longitude, timestamp: Date())
            }
            do {
                let saved: PlanDetailDTO = try await APIClient.shared.request(PlansEndpoints.update(id: planId, body))
                PlansStoreReads.changed(planId: planId)
                isSaving = false
                opened = fields
                if saved.tableQuestion?.letsGo == nil { onBack() } else { tableQuestion = saved.tableQuestion }
            } catch {
                isSaving = false
                self.error = PlanErrors.sentence(for: error)
            }
        }
    }
}

private extension PlanChangeScreen {
    /// Where the warning and the push show the moment the time moves: under the times, or, where a month stands over
    /// them, beside it, under what else the plan has.
    func warningColumn(_ card: PlanCardDTO) -> PlaceColumn {
        let hasMore = card.isBusiness || card.isOnline || card.placeKind != .home
            || card.changesRoom || card.changesChipIn || card.changesGift
        return monthPlace == .over && hasMore ? .trailing : .leading
    }

    /// Board H11: one sentence beside a warning glyph (as on Android).
    func warning(_ card: PlanCardDTO) -> some View {
        let going = goingCount(card)
        let asks = !placeChanged
            ? "Moving the time by more than 30 minutes asks each of them \u{201C}Still coming?\u{201D}"
            : "Changing the \(newLink == nil ? "place" : "link") asks each of them \u{201C}Still coming?\u{201D}"
        return HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.alertTriangle, size: 22, color: Theme.Color.warning)
            Text("\(going) \(going == 1 ? "person is" : "people are") in. \(asks)")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.warningBg))
        .accessibilityElement(children: .combine)
    }

    func preview(_ card: PlanCardDTO) -> some View {
        let push = pushWords(card)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("What they'll get")
            VStack(alignment: .leading, spacing: 3) {
                Text("Pantopus · now").planFont(.footnote).foregroundStyle(Theme.Color.appTextSecondary)
                Text(push.title).planFont(.smallStrong).foregroundStyle(Theme.Color.appText)
                Text(push.body)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.Color.appSurfaceRaised))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            VStack(spacing: 0) {
                Text("Still coming").frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 13)
                Divider().overlay(Theme.Color.appBorder)
                Text("Can't make it").frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 13)
            }
            .planFont(.body)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, Spacing.s4)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurfaceRaised))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        }
        .accessibilityElement(children: .combine)
    }

    /// The push the server sends, word for word (board H11; Android shows the same).
    func pushWords(_ card: PlanCardDTO) -> (title: String, body: String) {
        let calendar = PlanFormat.calendar(for: card.timezone)
        let host = PlanCardLines.hostName(card)
        let noun = PlanCardLines.noun(card)
        let now = "Now \(PlanFormat.dayPhrase(start, calendar: calendar)) at \(PlanFormat.time(start, calendar: calendar))"
        if newLink != nil { return PlanChangeOnlineLink.pushWords(host: host, noun: noun, now: now, timeMoved: timeMoved(card)) }
        if placeChanged, timeMoved(card) { return ("\(host) changed the \(noun)", "\(now), at a new place. Still coming?") }
        if placeChanged { return ("\(host) changed the place", "It's at a new place now. Still coming?") }
        return ("\(host) moved the \(noun)", "\(now). Still coming?")
    }
}

// MARK: - Reading

extension PlanChangeScreen {
    /// Reads the plan once and starts each field from it.
    func load() async {
        // Once: coming back from the Repeats screen runs `.task` again, and the times and the pattern stay as edited.
        guard plan == nil else { return }
        guard let detail = try? await PlansStoreReads.detail(id: planId) else {
            error = "We couldn't load this plan."
            return
        }
        if let owner = detail.card.business { business = await PlanComposerHostAs.business(owner.userId) }
        plan = detail
        start = detail.card.startsAtDate ?? Date()
        end = detail.card.endsAtDate ?? start.addingTimeInterval(7200)
        repeating = PlanRepeatDraft.forChange(card: detail.card, start: start)
        room = PlanRoomChange(card: detail.card)
        chipIn = PlanChipInEdit(card: detail.card)
        times = PlanTimesEdit(card: detail.card)
        gift = PlanGiftEdit(card: detail.card)
        opened = fields
        await fillIn(detail.card)
    }

    /// The better time a suggestion named, still to be saved by the host; or the list of places, where the plan has one.
    private func fillIn(_ card: PlanCardDTO) async {
        if !times.isPicking, let better = ask.start {
            end = better.addingTimeInterval(end.timeIntervalSince(start))
            start = better
            // A weekly plan's day goes along, as when the day is picked by hand.
            repeating?.follow(start: better)
        }
        guard ask.atPlaces, !card.isOnline, card.placeKind != .home else { return }
        // Whatever led here closes first.
        try? await Task.sleep(for: .milliseconds(500))
        guard !Task.isCancelled else { return }
        if card.isBusiness { choosingLocation = (business?.locations.count ?? 0) > 1 } else { placeDraft = draft(card) }
    }

    /// What the host can change here.
    private struct Fields: Equatable {
        let start: Date
        let end: Date
        let place: PlanPlaceOptionDTO?
        let locationId: String?
        let link: String?
        let repeats: PlanRepeatChange?
        let room: PlanRoomChange
        let chipIn: PlanChipInDraft?
        let times: PlanTimesEdit
        let gift: PlanGiftDraft?
    }

    private var fields: Fields {
        Fields(
            start: start,
            end: end,
            place: newPlace,
            locationId: newLocationId,
            link: newLink,
            repeats: repeating?.change,
            room: room,
            chipIn: chipIn.draft,
            times: times,
            gift: gift.draft
        )
    }
}
