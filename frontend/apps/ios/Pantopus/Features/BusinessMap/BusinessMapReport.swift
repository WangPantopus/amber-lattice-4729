//
//  BusinessMapReport.swift
//  Pantopus
//
//  Report a listing (build contract §8): closed, wrong place, not a business, a duplicate, the owner's "remove my
//  listing", or something else with a note. `POST /api/businesses/listings/:id/reports` keeps one open report per
//  person, listing and kind (201, or 200 when it already exists); either way the person is thanked, and nothing on the
//  map changes until an admin accepts it.
//

import CoreLocation
import SwiftUI

struct BusinessMapReportDialog: ViewModifier {
    let listing: BusinessMapListingRef
    let name: String
    @Binding var isPresented: Bool
    /// On the card on a phone, at its "Report a problem" on a big screen.
    let place: DialogPlace
    @State private var askingNote = false
    @State private var note = ""
    @State private var said: String?

    /// The kinds, in the contract's order, as the person reads them.
    private static let kinds: [(key: String, title: String)] = [
        ("closed", "It\u{2019}s closed"),
        ("wrong_place", "It\u{2019}s in the wrong place"),
        ("not_a_business", "It isn\u{2019}t a business"),
        ("duplicate", "It\u{2019}s on the map twice"),
        ("remove_my_listing", "It\u{2019}s my business: remove it")
    ]

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                "What\u{2019}s wrong with \(name)?",
                isPresented: place.isPresented(isPresented ? listing.id : nil) { isPresented = false },
                titleVisibility: .visible
            ) {
                ForEach(Self.kinds, id: \.key) { kind in
                    Button(kind.title) { send(kind.key, note: nil) }
                }
                Button("Something else") { askingNote = true }
                Button("Cancel", role: .cancel) {}
            }
            .alert("What\u{2019}s wrong?", isPresented: $askingNote) {
                TextField("Tell us in a few words", text: $note)
                Button("Send") { send("other", note: note) }
                Button("Cancel", role: .cancel) { note = "" }
            }
            .alert(said ?? "", isPresented: Binding(get: { said != nil }, set: { if !$0 { said = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }

    private func send(_ kind: String, note: String?) {
        let words = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpoint = BusinessMapEndpoints.report(
            id: listing.id,
            kind: kind,
            note: words?.isEmpty == false ? words : nil,
            at: listing.point
        )
        Task { @MainActor in
            do {
                _ = try await APIClient.shared.request(endpoint, as: EmptyResponse.self)
                said = "Thanks. We\u{2019}ll check it."
            } catch {
                said = "Your report didn\u{2019}t send. Try again."
            }
            self.note = ""
        }
    }
}

/// Lightweight sheet for suggesting a missing physical commercial storefront (`POST /api/businesses/listings/submissions`,
/// business-catalog-v2 Step 6a). Server blocks residential addresses and duplicates within 100 m before admin review.
/// The street field suggests addresses, the ones near the map first; picking one fills the city, state and ZIP.
struct BusinessMapSuggestSheet: View {
    @Environment(\.dismiss) private var dismiss
    /// The middle of the map while it shows a region; nil on the whole country, where your own home's area is used.
    private let near: CLLocationCoordinate2D?
    @State private var suggestions = AddressSuggestions()
    @State private var name: String
    @State private var group: BusinessMapGroup = .foodDrink
    @State private var street = ""
    @State private var city = ""
    @State private var stateCode = ""
    @State private var zipcode = ""
    @State private var phone = ""
    @State private var website = ""
    @State private var note = ""
    @State private var sending = false
    @State private var errorMessage: String?
    @State private var submittedName: String?
    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 680

    /// The name it opened with: what was searched for.
    private let firstName: String

    init(initialName: String? = nil, near: CLLocationCoordinate2D? = nil) {
        self.near = near
        firstName = initialName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        _name = State(initialValue: firstName)
    }

    private var cleanState: String {
        stateCode.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    }

    private var cleanZip: String {
        zipcode.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isReady: Bool {
        name.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2
            && street.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3
            && city.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2
            && cleanState.count == 2 && cleanState.allSatisfy(\.isLetter)
            && cleanZip.count == 5 && cleanZip.allSatisfy(\.isNumber)
    }

    var body: some View {
        NavigationStack {
            if let submittedName {
                VStack(spacing: Spacing.s4) {
                    Spacer()
                    Icon(.store, size: 36, strokeWidth: 2, color: Theme.Color.primaryTint)
                    Text("Thanks for suggesting \(submittedName)")
                        .pulseFont(sized: 18, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                    Text("We review each suggestion to confirm it\u{2019}s a public commercial storefront before adding it to the map.")
                        .pulseFont(sized: 14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, Spacing.s5)
                    Button("Done") { dismiss() }
                        .buttonStyle(.borderedProminent)
                        .padding(.top, Spacing.s2)
                    Spacer()
                }
                .padding(Spacing.s5)
                .navigationTitle("Suggest a business")
                .navigationBarTitleDisplayMode(.inline)
            } else {
                Form {
                    Section {
                        TextField("Business name", text: $name)
                            .textInputAutocapitalization(.words)
                        Picker("Category", selection: $group) {
                            ForEach(BusinessMapGroup.allCases) { item in
                                Text(item == .other ? "Other business" : item.label).tag(item)
                            }
                        }
                    } footer: {
                        Text("Only public commercial storefronts can be suggested. Residential addresses are not listed.")
                    }

                    Section("Storefront address") {
                        TextField("Street address (e.g. 1700 Main St)", text: $street)
                            .textContentType(.streetAddressLine1)
                            .autocorrectionDisabled()
                            .onChange(of: street) { _, typed in suggestions.textChanged(typed) }
                            .accessibilityIdentifier("businessMap.suggest.street")
                        if !suggestions.suggestions.isEmpty || suggestions.problem != nil {
                            AddressSuggestionList(suggestions: suggestions, identifier: "businessMap.suggest.addressSuggestion") { picked in
                                Task { await fill(from: picked) }
                            }
                            .listRowSeparator(.hidden)
                        }
                        TextField("City", text: $city)
                            .textContentType(.addressCity)
                        HStack(spacing: Spacing.s3) {
                            TextField("State (WA)", text: $stateCode)
                                .textInputAutocapitalization(.characters)
                                .autocorrectionDisabled()
                                .onChange(of: stateCode) { _, next in
                                    let letters = String(next.uppercased().filter(\.isLetter).prefix(2))
                                    if letters != next { stateCode = letters }
                                }
                            TextField("ZIP (98671)", text: $zipcode)
                                .keyboardType(.numberPad)
                                .onChange(of: zipcode) { _, next in
                                    let digits = String(next.filter(\.isNumber).prefix(5))
                                    if digits != next { zipcode = digits }
                                }
                        }
                    }

                    Section("Optional details") {
                        TextField("Phone", text: $phone)
                            .keyboardType(.phonePad)
                        TextField("Website (https://…)", text: $website)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        TextField("Note (optional)", text: $note, axis: .vertical)
                            .lineLimit(2...4)
                    }

                    if let errorMessage {
                        Section {
                            Text(errorMessage)
                                .pulseFont(sized: 13, weight: .medium)
                                .foregroundStyle(Theme.Color.errorSolid)
                        }
                    }
                }
                .task {
                    guard suggestions.near == nil else { return }
                    if let near {
                        suggestions.near = (near.latitude, near.longitude)
                    } else {
                        suggestions.near = await AddressSuggestions.anyHomePoint()
                    }
                }
                .navigationTitle("Suggest a business")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                            .disabled(sending)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(sending ? "Sending…" : "Submit") { submit() }
                            .disabled(!isReady || sending)
                    }
                }
            }
        }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        // The system's own colour under a form. On the open Duo, shorter than the screen, it was glass: the map shone
        // through the fields.
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .accessibilityIdentifier("businessMap.suggestSheet")
        // Cancel drops what was typed without asking, so Esc is Cancel only while nothing was.
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(submittedName == nil && !hasNothingTyped, isBusy: sending)
        .closesOnEscape(submittedName == nil ? "Cancel" : "Done", enabled: submittedName != nil || (!sending && hasNothingTyped)) {
            dismiss()
        }
        .sendsOnCommandReturn("Submit", enabled: isReady && submittedName == nil, isSending: sending, perform: submit)
    }

    private var hasNothingTyped: Bool {
        name == firstName && [street, city, stateCode, zipcode, phone, website, note].allSatisfy(\.isEmpty)
    }

    private func fill(from suggestion: GeoSuggestion) async {
        guard let picked = await suggestions.choose(suggestion) else { return }
        if let line = picked.address, !line.isEmpty { street = line }
        if let town = picked.city, !town.isEmpty { city = town }
        if let code = picked.state, !code.isEmpty { stateCode = code }
        if let zip = picked.zipcode, !zip.isEmpty { zipcode = zip }
        Keyboard.close()
    }

    private func submit() {
        guard isReady, !sending else { return }
        sending = true
        errorMessage = nil
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimOrNil: (String) -> String? = { value in
            let t = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty ? nil : t
        }
        let body = BusinessListingSubmissionBody(
            name: trimmedName,
            categoryGroup: group.rawValue,
            street: street.trimmingCharacters(in: .whitespacesAndNewlines),
            city: city.trimmingCharacters(in: .whitespacesAndNewlines),
            state: cleanState,
            zipcode: cleanZip,
            phone: trimOrNil(phone),
            website: trimOrNil(website),
            note: trimOrNil(note)
        )
        Task { @MainActor in
            defer { sending = false }
            do {
                _ = try await APIClient.shared.request(
                    BusinessMapEndpoints.submitMissingBusiness(body),
                    as: BusinessListingSubmissionResponse.self
                )
                submittedName = trimmedName
            } catch let apiError as APIError {
                if case let .clientError(_, body) = apiError, let said = APIError.friendlyClientMessage(body) {
                    errorMessage = said
                } else {
                    errorMessage = "Could not send your suggestion. Check the address and try again."
                }
            } catch {
                errorMessage = "Could not send your suggestion. Try again."
            }
        }
    }
}
