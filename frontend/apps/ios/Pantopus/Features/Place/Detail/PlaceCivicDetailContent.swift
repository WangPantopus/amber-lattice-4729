//
//  PlaceCivicDetailContent.swift
//  Pantopus
//
//  C8 — Civic. The elected ladder (districts grouped by level), your
//  representatives with contact actions, and the next election (banner +
//  polling + ballot) or a calm off-season state.
//

import SwiftUI

struct PlaceCivicDetailContent: View {
    let intel: PlaceIntelligence
    let vm: PlaceDetailViewModel
    @State private var showGovernments = false

    /// Ballot P0 sends the governments all year (plan §11 item 7).
    private var governments: BallotGovernments? {
        vm.section(.civicDistricts, in: intel)?.civicDistricts?.governments
    }

    /// The election section's own source (with Ballot on, the state's office or
    /// the federal-law date), else the county elections label it always carried.
    private func electionSource(_ election: PlaceSectionEnvelope) -> String {
        guard let source = election.source, !source.isEmpty else { return "Official county elections" }
        return source
    }

    /// One column on a phone; on a big screen the districts, representatives, local government and the election
    /// side by side (`PlaceColumns(balanced:)`), each section whole.
    var body: some View {
        PlaceColumns(balanced: true) {
            if let districts = vm.section(.civicDistricts, in: intel) {
                if let data = districts.civicDistricts, !data.districts.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        PlaceDetailSectionLabel(text: "Your districts")
                        DistrictsCard(districts: data.districts)
                        PlaceSourceNote(name: "District boundaries · public GIS records", asOf: "current")
                        if let governments = data.governments {
                            GovernmentsRow(governments: governments) { showGovernments = true }
                                .padding(.top, Spacing.s3)
                        }
                    }
                    .placeColumn(.leading, order: 0)
                    if !data.representatives.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            PlaceDetailSectionLabel(text: "Your representatives")
                            VStack(spacing: 8) {
                                ForEach(Array(data.representatives.enumerated()), id: \.offset) { _, rep in
                                    RepRow(rep: rep)
                                }
                            }
                            PlaceSourceNote(name: "unitedstates/congress-legislators · OpenStates", asOf: nil)
                        }
                        .placeColumn(.leading, order: 1)
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        PlaceDetailSectionLabel(text: "Local government")
                        LocalGovernmentCard(governments: data.localGovernments)
                    }
                    .placeColumn(.leading, order: 2)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        PlaceDetailSectionLabel(text: "Your districts")
                        vm.fallbackCard(districts)
                    }
                    .placeColumn(.leading, order: 0)
                }
            }

            if let election = vm.section(.civicElection, in: intel) {
                VStack(alignment: .leading, spacing: 0) {
                    PlaceDetailSectionLabel(text: "Election")
                    // With Ballot on, the section keeps a past election for the
                    // week after it (for the Place card's results link); it is
                    // not an upcoming one.
                    if let data = election.civicElection, data.ballotCard?.phase != .after,
                       election.status == .ready || election.status == .stale {
                        ElectionCard(data: data)
                        PlaceSourceNote(name: electionSource(election), asOf: nil)
                    } else if election.status == .error {
                        // A read that failed isn't "no election".
                        vm.fallbackCard(election)
                    } else {
                        NoElectionCard(office: vm.section(.civicDistricts, in: intel)?.civicDistricts?.electionOffice)
                    }
                }
                .placeColumn(.leading, order: 3)
            }
        }
        .sheet(isPresented: $showGovernments) {
            if let governments {
                BallotGovernmentsView(governments: governments, address: intel.place.line1) { showGovernments = false }
                    .presentationDragIndicator(.hidden)
                    .presentationSizingPageFittedOnIPad()
            }
        }
    }
}

/// "Your governments" (Board: P0 Civic page): opens the governments view
/// all year, not only while the election card is up. Present only when
/// Ballot sends the governments for this address.
private struct GovernmentsRow: View {
    let governments: BallotGovernments
    let onOpen: () -> Void

    private var count: String {
        governments.countIsMinimum ? "at least \(governments.count)" : "\(governments.count)"
    }

    var body: some View {
        Button(action: onOpen) {
            PlaceDetailCard(padding: 16) {
                HStack(spacing: Spacing.s3) {
                    PlaceIconTile(icon: .layers, tone: .home, size: 40)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Your governments")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Text("This address sits inside \(count) governments.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    Spacer(minLength: Spacing.s0)
                    PlaceChevron()
                }
            }
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("place.civic.governments")
    }
}

private struct DistrictsCard: View {
    let districts: [PlaceCivicDistrict]

    private var grouped: [(CivicLevel, [PlaceCivicDistrict])] {
        let order: [CivicLevel] = [.federal, .state, .county, .city, .school]
        return order.compactMap { level in
            let items = districts.filter { $0.level == level }
            return items.isEmpty ? nil : (level, items)
        }
    }

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(grouped, id: \.0) { level, items in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(levelLabel(level).uppercased())
                            .font(.system(size: 11, weight: .bold))
                            .kerning(0.6)
                            .foregroundStyle(Theme.Color.appTextMuted)
                        ForEach(Array(items.enumerated()), id: \.offset) { _, d in
                            HStack(alignment: .top, spacing: 8) {
                                Circle().fill(Theme.Color.homeSolid).frame(width: 6, height: 6).padding(.top, 6)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(d.officeLabel)
                                        .font(.system(size: 12.5, weight: .medium))
                                        .foregroundStyle(Theme.Color.appTextMuted)
                                    Text(d.name)
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(Theme.Color.appText)
                                }
                                Spacer(minLength: 0)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct RepRow: View {
    let rep: PlaceCivicRepresentative

    var body: some View {
        PlaceDetailCard(padding: 14) {
            HStack(spacing: 11) {
                ZStack {
                    Circle().fill(Theme.Color.appSurfaceSunken)
                    Text(initials)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(width: 40, height: 40)
                VStack(alignment: .leading, spacing: 1) {
                    Text(rep.party.map { "\(rep.name) (\($0.prefix(1)))" } ?? rep.name)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(rep.office)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                Spacer(minLength: 0)
                HStack(spacing: 8) {
                    if let phone = rep.phone, let url = URL(string: "tel:\(phone.filter(\.isNumber))") {
                        contactButton(.phone, url: url, label: "Call \(rep.name)")
                    }
                    if let email = rep.email, let url = URL(string: "mailto:\(email)") {
                        contactButton(.mail, url: url, label: "Email \(rep.name)")
                    }
                    if let url = ExternalLink.webURL(rep.website) {
                        contactButton(.globe, url: url, label: "Visit \(rep.name)'s website")
                    }
                }
            }
        }
    }

    private func contactButton(_ icon: PantopusIcon, url: URL, label: String) -> some View {
        Link(destination: url) {
            Icon(icon, size: 15, strokeWidth: 2, color: Theme.Color.primaryInk)
                .frame(width: 30, height: 30)
                .background(Theme.Color.primary100)
                .clipShape(Circle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .accessibilityLabel(label)
    }

    private var initials: String {
        let parts = rep.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init)
        return parts.isEmpty ? "?" : parts.joined().uppercased()
    }
}

private struct ElectionCard: View {
    let data: PlaceCivicElectionData

    var body: some View {
        VStack(spacing: 8) {
            PlaceDetailCard {
                HStack(spacing: 14) {
                    VStack(spacing: 0) {
                        Text(monthAbbrev).font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.Color.home)
                        Text(dayNumber).font(.system(size: 24, weight: .bold)).foregroundStyle(Theme.Color.appText)
                    }
                    .frame(width: 54)
                    .padding(.vertical, 8)
                    .background(Theme.Color.homeBg)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(data.name)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        PlaceChip(model: PlaceChipModel(tone: .sky, text: daysAway))
                    }
                    Spacer(minLength: 0)
                }
            }
            if let polling = data.pollingPlace {
                PlaceDetailCard(padding: 14) {
                    HStack(spacing: 11) {
                        PlaceIconTile(icon: .landmark, tone: .home, size: 32)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(polling.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                            Text(polling.detail).font(.system(size: 12.5)).foregroundStyle(Theme.Color.appTextMuted)
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
        }
    }

    /// Election Day arrives date-only ("2026-11-03"): read and show it as that calendar day.
    private var monthAbbrev: String {
        guard let d = PlacePresentation.parseCalendarDay(data.date) else { return "" }
        return PlaceFormatters.date("MMM", timeZone: PlaceFormatters.utc).string(from: d).uppercased()
    }

    private var dayNumber: String {
        guard let d = PlacePresentation.parseCalendarDay(data.date) else { return "" }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC") ?? utc.timeZone
        return "\(utc.component(.day, from: d))"
    }

    /// "Today" on Election Day and "1 day away" the day before, not "0 days".
    private var daysAway: String {
        if data.daysUntil <= 0 { return "Today" }
        return data.daysUntil == 1 ? "1 day away" : "\(data.daysUntil) days away"
    }
}

/// Pantopus has no national source for county, town and city officials, so it says
/// so and links to the local governments' own sites instead of naming people.
private struct LocalGovernmentCard: View {
    let governments: [PlaceLocalGovernment]

    private var message: String {
        let lead = "Pantopus lists your federal and state legislators."
        return governments.isEmpty
            ? "\(lead) Local officials aren't listed yet."
            : "\(lead) For local officials, see your local governments' own sites."
    }

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 6) {
                Text(message)
                    .font(.system(size: 13.5))
                    .lineSpacing(2)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if !governments.isEmpty {
                    BallotLinksWell(links: governments.map {
                        BallotOfficialLink(key: "\($0.level)-\($0.host)", label: $0.name, owner: $0.host, url: $0.url)
                    })
                    .padding(.top, Spacing.s2)
                }
            }
        }
    }
}

/// No date on Pantopus's calendar is not "no election": local, special and
/// runoff elections can be on the way. Points at the office that runs them.
private struct NoElectionCard: View {
    let office: BallotElectionOffice?

    private var message: String {
        let until = office?.note ?? "Until then, your state and local election offices have upcoming election dates."
        return "We'll show your next election here once we have its date. \(until)"
    }

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("No election on our calendar yet")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(message)
                    .font(.system(size: 13.5))
                    .lineSpacing(2)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let office {
                    BallotLinksWell(links: office.links)
                        .padding(.top, Spacing.s2)
                }
            }
        }
    }
}

private func levelLabel(_ level: CivicLevel) -> String {
    switch level {
    case .federal: "Federal"
    case .state: "State"
    case .county: "County"
    case .city: "City"
    case .school: "School"
    case .unknown: "Other"
    }
}
