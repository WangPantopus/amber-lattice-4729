import XCTest
@testable import Pantopus

@MainActor
final class MyHomesListViewModelTests: XCTestCase {
    override func setUp() {
        super.setUp()
        SequencedURLProtocol.reset()
    }

    private func makeAPI() -> APIClient {
        APIClient(
            environment: .current,
            session: SequencedURLProtocol.makeSession(),
            retryPolicy: .none
        )
    }

    func testLoadEmptyTransitionsToEmpty() async {
        SequencedURLProtocol.routeResponses = [
            "/api/homes/my-homes": [.status(200, body: "{\"homes\":[]}")],
            "/api/homes/my-ownership-claims": [.status(200, body: "{\"claims\":[]}")],
            "/api/homes/my-residency": [.status(200, body: "{\"requests\":[],\"next_cursor\":null}")]
        ]
        let vm = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await vm.load()
        guard case let .empty(content) = vm.state else {
            XCTFail("Expected .empty, got \(vm.state)")
            return
        }
        XCTAssertEqual(content.headline, "No saved Homes yet")
        XCTAssertEqual(content.ctaTitle, "Add a home")
        XCTAssertNil(vm.banner, "Banner is suppressed when there are no homes")
    }

    func testLoadPopulatedRendersRichRows() async {
        SequencedURLProtocol.routeResponses = [
            "/api/homes/my-homes": [.status(200, body: """
            {"homes":[
              {"id":"00000000-0000-4000-8000-000000000001","name":"Birch Lane","address":"412 Birch Ln","city":"Elm Park","state":"NY",
               "ownership_status":"verified","is_primary_owner":true,
               "access_kind":"shared","has_home_access":true,"role_base":"owner","can_delete_home":true,
               "occupancy":{"id":"o1","role":"owner","role_base":"owner","is_active":true,
                            "verification_status":"verified"}},
              {"id":"00000000-0000-4000-8000-000000000002","name":null,"address":"88 Greenwood Ave","city":"Sellwood","state":"OR",
               "ownership_status":null,
               "access_kind":"shared","has_home_access":true,"role_base":"lease_resident","can_delete_home":false,
               "occupancy":{"id":"o2","role":"lease_resident","role_base":"lease_resident",
                            "is_active":true,"verification_status":"verified"}}
            ]}
            """)],
            "/api/homes/my-ownership-claims": [.status(200, body: "{\"claims\":[]}")],
            "/api/homes/my-residency": [.status(200, body: "{\"requests\":[],\"next_cursor\":null}")]
        ]
        let vm = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await vm.load()
        guard case let .loaded(sections, _) = vm.state,
              let rows = sections.first?.rows else {
            XCTFail("Expected .loaded, got \(vm.state)")
            return
        }
        XCTAssertEqual(rows.count, 2)
        // Role, independently verified ownership and household access are distinct.
        XCTAssertEqual(rows[0].id, "00000000-0000-4000-8000-000000000001")
        XCTAssertEqual(rows[0].title, "Birch Lane")
        XCTAssertEqual(rows[0].subtitle, "Owner role · Elm Park, NY")
        XCTAssertEqual(rows[0].chips?.map(\.text), ["Ownership verified", "Household access"])
        if case .typeIcon = rows[0].leading {} else { XCTFail("Expected Home icon without fabricated progress") }
        // A lease-resident role and verified occupancy do not invent ownership.
        XCTAssertEqual(rows[1].title, "88 Greenwood Ave")
        XCTAssertEqual(rows[1].subtitle, "Resident · Sellwood, OR")
        XCTAssertEqual(rows[1].chips?.map(\.text), ["Household access"])
        if case .typeIcon = rows[1].leading {} else { XCTFail("Expected Home icon") }
        // Banner shows count + tap hint when populated.
        XCTAssertNotNil(vm.banner)
        XCTAssertEqual(vm.banner?.title, "2 saved Homes")
        let renderedSource: any ListOfRowsDataSource = vm
        XCTAssertEqual(renderedSource.banner?.title, "2 saved Homes")
        XCTAssertEqual(vm.banner?.tint, .home)
    }

    func testVerifiedMemberAdmissionDoesNotInventResidencyOrOwnershipProof() async {
        SequencedURLProtocol.routeResponses = [
            "/api/homes/my-homes": [.status(200, body: """
            {"homes":[
              {"id":"00000000-0000-4000-8000-000000000001","name":"Invited household",
               "access_kind":"shared","has_home_access":true,"role_base":"member","can_delete_home":false,
               "ownership_status":null,"verification_tier":null,
               "occupancy":{"id":"membership","role":"member","role_base":"member","is_active":true,
                            "verification_status":"verified"}},
              {"id":"00000000-0000-4000-8000-000000000002","name":"Independent owner proof",
               "access_kind":"shared","has_home_access":true,"role_base":"owner","can_delete_home":true,
               "ownership_status":"verified","verification_tier":"legal","occupancy":null}
            ]}
            """)],
            "/api/homes/my-ownership-claims": [.status(200, body: "{\"claims\":[]}")],
            "/api/homes/my-residency": [.status(200, body: "{\"requests\":[],\"next_cursor\":null}")]
        ]
        let vm = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await vm.load()
        guard case let .loaded(sections, _) = vm.state, let rows = sections.first?.rows else {
            return XCTFail("Expected current household identities")
        }
        XCTAssertEqual(rows[0].subtitle, "Member")
        XCTAssertEqual(rows[0].chips?.map(\.text), ["Household access"])
        XCTAssertFalse(rows[0].chips?.contains { $0.text.contains("verified") } ?? true)
        XCTAssertEqual(rows[1].subtitle, "Owner role")
        XCTAssertEqual(rows[1].chips?.map(\.text), ["Ownership verified"])
    }

    func testLoadFailureTransitionsToErrorWhenCold() async {
        SequencedURLProtocol.sequence = [.status(500, body: "{\"error\":\"boom\"}")]
        let vm = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await vm.load()
        guard case .error = vm.state else {
            XCTFail("Expected .error, got \(vm.state)")
            return
        }
    }

    func testFabUsesHomeIdentityTintAndSecondaryCreate() async {
        // One add control: an empty list's own button adds a Home, so no FAB.
        SequencedURLProtocol.routeResponses = [
            "/api/homes/my-homes": [.status(200, body: "{\"homes\":[]}")],
            "/api/homes/my-ownership-claims": [.status(200, body: "{\"claims\":[]}")],
            "/api/homes/my-residency": [.status(200, body: "{\"requests\":[],\"next_cursor\":null}")]
        ]
        let empty = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await empty.load()
        XCTAssertNil(empty.fab)

        SequencedURLProtocol.routeResponses = [
            "/api/homes/my-homes": [.status(200, body: """
            {"homes":[{"id":"00000000-0000-4000-8000-000000000001","name":"Birch Lane","address":"412 Birch Ln",
              "access_kind":"shared","has_home_access":true,"role_base":"owner","can_delete_home":true,
              "occupancy":{"id":"o1","role":"owner","role_base":"owner","is_active":true,"verification_status":"verified"}}]}
            """)],
            "/api/homes/my-ownership-claims": [.status(200, body: "{\"claims\":[]}")],
            "/api/homes/my-residency": [.status(200, body: "{\"requests\":[],\"next_cursor\":null}")]
        ]
        let vm = MyHomesListViewModel(api: makeAPI(), identity: { "list-tests" }, onOpenHome: { _ in })
        await vm.load()
        guard let fab = vm.fab else {
            XCTFail("Expected FAB")
            return
        }
        XCTAssertEqual(fab.tint, .home)
        XCTAssertEqual(fab.accessibilityLabel, "Add a home")
        if case .secondaryCreate = fab.variant {} else {
            XCTFail("Expected .secondaryCreate variant, got \(fab.variant)")
        }
    }
}
