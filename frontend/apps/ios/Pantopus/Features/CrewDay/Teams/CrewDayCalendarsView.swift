//
//  CrewDayCalendarsView.swift
//  Pantopus
//
//  Whose busy times the crew uses. The system browser alone asks the provider for permission.
//

import AuthenticationServices
import SwiftUI

struct CrewDayCalendarsView: View {
    let businessId: String
    let onBack: @MainActor () -> Void
    @Environment(\.webAuthenticationSession) private var browser
    @Environment(\.openURL) private var openURL
    @State private var phase = CrewDayPhase<CrewDayCalendarsDTO>.loading
    @State private var removing: CrewDayCalendarsDTO.Connection?
    @State private var busy = false
    @State private var problem: String?
    @State private var selectedTeam: String?
    @State private var request = UUID()
    /// Whoever opened the page. A permission given in the browser never connects a calendar to somebody who signed in meanwhile.
    @State private var session = AuthManager.shared.requestSessionGeneration

    private typealias Endpoints = CrewDayCalendarEndpoints

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Calendars", onBack: onBack, action: nil, scalesType: true)
            if let page = phase.value {
                CrewDayColumns(onRefresh: load) {
                    connections(page).crewDaySection(.leading, 0)
                    connect(page).crewDaySection(.trailing, 1)
                }
                .disabled(busy)
            } else {
                CrewDayPhaseNote(phase: phase, gone: "Calendars aren't available here") { await load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await load() }
        .onDisappear { request = UUID() }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in
            request = UUID()
            phase = .gone
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.calendars")
    }

    private func connections(_ page: CrewDayCalendarsDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayProblemNote(text: problem)
            if page.visible.isEmpty {
                CrewDayPanel { CrewDayWords(text: "No calendars are connected.") }
            }
            ForEach(page.visible) { link in
                CrewDayPanel(title: "\(link.label) · \(link.owner.name)", identifier: "crewDay.calendar") {
                    CrewDayHeading(text: link.title)
                    CrewDayWords(text: link.text)
                    CrewDayQuietLine(icon: .calendar, text: link.readText)
                    actions(link, page)
                }
            }
        }
    }

    @ViewBuilder
    private func actions(_ link: CrewDayCalendarsDTO.Connection, _ page: CrewDayCalendarsDTO) -> some View {
        if removing == link {
            CrewDayWords(text: "Disconnect this calendar? Its busy times will be removed. Reserved visits stay.")
            PrimaryButton(title: "Disconnect calendar") { await change(Endpoints.disconnect(businessId, id: link.id)) }
            GhostButton(title: "Keep connected") { removing = nil }
        } else {
            if link.can.refresh {
                GhostButton(title: link.state == "stale" ? "Try again" : "Read now") {
                    await change(Endpoints.refresh(businessId, id: link.id))
                }
            }
            if link.can.connectAgain, link.mine, page.providers?.contains(where: { $0.key == link.provider && $0.open }) == true {
                GhostButton(title: "Connect again") {
                    await authorize(Endpoints.reconnect(businessId, id: link.id), provider: link.provider)
                }
            }
            if link.can.disconnect, link.mine || page.canEdit == true {
                GhostButton(title: "Disconnect") { removing = link }
            }
        }
    }

    private func connect(_ page: CrewDayCalendarsDTO) -> some View {
        // Without one to connect it only says what happens with those there are.
        CrewDayPanel(title: page.providers?.isEmpty == true ? nil : "Connect a calendar") {
            if let privacy = page.privacyText, !privacy.isEmpty, let choices = page.mayConnect {
                CrewDayWords(text: privacy)
                let teams = page.canEdit == true ? choices.teams : []
                if !teams.isEmpty {
                    CrewDayHeading(text: "Whose time?")
                    if choices.myself {
                        CrewDayChoice(title: "My own", isOn: selectedTeam == nil) { selectedTeam = nil }
                    }
                    ForEach(teams) { team in
                        CrewDayChoice(title: team.name, isOn: selectedTeam == team.id) { selectedTeam = team.id }
                    }
                }
                let mayConnect = selectedTeam.map { selected in teams.contains { $0.id == selected } } ?? choices.myself
                ForEach(page.providers ?? []) { provider in
                    if !provider.open {
                        CrewDayWords(text: provider.text, isQuiet: true)
                    } else if mayConnect {
                        GhostButton(title: provider.text) {
                            let start = Endpoints.begin(businessId, provider: provider.key, teamId: selectedTeam)
                            await authorize(start, provider: provider.key)
                        }
                    }
                }
            } else {
                CrewDayWords(text: "No calendars can be added right now.")
            }
        }
    }
}

extension CrewDayCalendarsView {
    private func show(_ page: CrewDayCalendarsDTO) {
        phase = page.showsCalendars(for: businessId) ? .loaded(page) : .gone
        if page.canEdit != true || page.mayConnect?.teams.contains(where: { $0.id == selectedTeam }) != true { selectedTeam = nil }
        if let removing, !page.visible.contains(removing) { self.removing = nil }
    }

    private func load() async {
        guard !busy else { return }
        let token = UUID()
        request = token
        do {
            let page: CrewDayCalendarsDTO = try await APIClient.shared.request(
                Endpoints.list(businessId), expectedSessionGeneration: session
            )
            guard token == request, !Task.isCancelled else { return }
            show(page)
        } catch {
            guard token == request, !Task.isCancelled else { return }
            phase = .after(error, showing: .loading)
        }
    }

    private func change(_ endpoint: Endpoint) async {
        guard !busy else { return }
        request = UUID()
        busy = true
        problem = nil
        removing = nil
        defer { busy = false }
        do {
            let page: CrewDayCalendarsDTO = try await APIClient.shared.request(endpoint, expectedSessionGeneration: session)
            show(page)
        } catch {
            failure(error, gone: "That calendar isn't connected any more.")
        }
    }

    private func failure(_ error: any Error, gone: String) {
        // Any other refusal says why, like a permission that took too long. The page stays.
        if CrewDayErrors.isGone(error) {
            // One calendar, or the page: its own read decides.
            problem = gone
            Task { await load() }
        } else if CrewDayErrors.deniesAccess(error) {
            phase = .gone
        } else {
            problem = CrewDayErrors.message(error)
        }
    }
}

extension CrewDayCalendarsView {
    /// The browser gets only a link the server supplied for this connection. The return must carry the same state.
    private func authorize(_ endpoint: Endpoint, provider: String) async {
        guard !busy else { return }
        let token = UUID()
        request = token
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let reply: CrewDayCalendarStart = try await APIClient.shared.request(endpoint, expectedSessionGeneration: session)
            guard token == request, !Task.isCancelled else { return }
            guard let start = CalendarPermission(reply.authorizeURL, provider: provider) else {
                problem = "The calendar couldn't be opened. Try again."
                return
            }
            guard #available(iOS 17.4, *), start.origin.scheme == "https", let host = start.origin.host else {
                // Earlier system browsers and the local stand-in finish on the web. The app reads again on return.
                openURL(start.url)
                return
            }
            let callback = ASWebAuthenticationSession.Callback.https(host: host, path: CalendarPermission.path)
            let result = try await browser.authenticate(using: start.url, callback: callback, additionalHeaderFields: [:])
            guard token == request, !Task.isCancelled else { return }
            guard let code = start.code(result) else {
                problem = "Nothing was connected."
                return
            }
            let finish = Endpoints.finish(state: start.state, code: code)
            let page: CrewDayCalendarsDTO = try await APIClient.shared.request(finish, expectedSessionGeneration: session)
            guard token == request, !Task.isCancelled else { return }
            show(page)
        } catch is ASWebAuthenticationSessionError {
            problem = "Nothing was connected."
        } catch {
            failure(error, gone: "Nothing was connected.")
        }
    }
}

private struct CalendarPermission {
    static let path = "/app/calendars/connected"
    let url: URL
    let origin: URL
    let state: String

    init?(_ link: String, provider: String) {
        let allowed = ["google": "accounts.google.com", "outlook": "login.microsoftonline.com"]
        guard let domain = allowed[provider],
              let parts = URLComponents(string: link), let address = parts.url,
              let expected = Bundle.main.object(forInfoDictionaryKey: "PantopusPublicWebURL") as? String,
              let web = URL(string: expected),
              let callback = parts.only("redirect_uri").flatMap(URL.init(string:)),
              callback.path == Self.path, callback.query == nil, callback.fragment == nil,
              callback.user == nil, callback.password == nil,
              callback.scheme == web.scheme, callback.host == web.host, callback.port == web.port,
              let said = parts.only("state"), !said.isEmpty,
              parts.user == nil, parts.password == nil, parts.fragment == nil else { return nil }
        var permitted = parts.scheme == "https" && parts.host == domain && parts.port == nil && web.scheme == "https"
        #if DEBUG
        let local = ["localhost", "127.0.0.1", "[::1]"]
        if parts.scheme == "http", local.contains(parts.host ?? ""), local.contains(web.host ?? "") { permitted = true }
        #endif
        guard permitted else { return nil }
        url = address
        origin = callback
        state = said
    }

    func code(_ result: URL) -> String? {
        guard result.scheme == origin.scheme, result.host == origin.host, result.port == origin.port,
              result.path == Self.path, result.user == nil, result.password == nil, result.fragment == nil,
              let parts = URLComponents(url: result, resolvingAgainstBaseURL: false),
              parts.only("state") == state, parts.queryItems?.contains(where: { $0.name == "error" }) == false,
              let code = parts.only("code"), !code.isEmpty else { return nil }
        return code
    }
}

private extension URLComponents {
    func only(_ name: String) -> String? {
        let items = (queryItems ?? []).filter { $0.name == name }
        return items.count == 1 ? items.first?.value : nil
    }
}

extension CrewDaysTabModel {
    /// Workers can connect their own calendars even though they cannot manage teams.
    func lookForCalendars() async {
        guard let list = phase.value else {
            showsCalendars = false
            return
        }
        let endpoint = CrewDayCalendarEndpoints.list(businessId)
        let seen = CrewDayReports.shared.asked
        do {
            let page: CrewDayCalendarsDTO = try await APIClient.shared.request(endpoint, expectedSessionGeneration: seen.session)
            guard seen == CrewDayReports.shared.asked else { return }
            // Under the pilot's rules none is offered, but whoever connected one finds it and can take it away.
            showsCalendars = page.showsCalendars(for: businessId) && (list.pilot?.isOn != true || !page.visible.isEmpty)
        } catch {
            // A lost answer changes nothing. A refusal, or a server without calendars, takes the button away.
            guard seen == CrewDayReports.shared.asked, (error as? APIError)?.isPlainNo == true else { return }
            showsCalendars = false
        }
    }
}
