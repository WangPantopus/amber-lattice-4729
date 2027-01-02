package app.pantopus.android.ui.components

import app.pantopus.android.core.LaunchFeature
import app.pantopus.android.core.LaunchFeatures
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * §1C-b — Navigation drawer (LAUNCHER / Option A). Asserts the projection:
 * the kebab-cased slug contract (shared verbatim with iOS), the section
 * structure per context, and the `BackToHub` visibility rule.
 */
class NavigationDrawerProjectionTest {
    // The launch cut hides several rows; these tests pin the full design.
    @Before
    fun setUp() {
        LaunchFeatures.overrideForTesting = LaunchFeature.entries.toSet()
    }

    @After
    fun tearDown() {
        LaunchFeatures.overrideForTesting = null
    }

    // Slug contract (drives `navDrawer.item.<slug>`)

    @Test
    fun slugKebabCasesLabels() {
        assertEquals("my-bids", navDrawerSlug("My Bids"))
        assertEquals("profile-and-privacy", navDrawerSlug("Profile & Privacy"))
        assertEquals("offers-and-bids", navDrawerSlug("Offers & Bids"))
        assertEquals("wallet-and-payments", navDrawerSlug("Wallet & Payments"))
        assertEquals("help-and-support", navDrawerSlug("Help & Support"))
        assertEquals("locations-and-hours", navDrawerSlug("Locations & Hours"))
        assertEquals("property-details", navDrawerSlug("Property Details"))
    }

    // Personal context

    @Test
    fun personalSectionsMatchDesign() {
        val context = NavigationDrawerContext.Personal(name = "Maria Lopez")
        assertEquals(NavigationDrawerPillar.Personal, context.pillar())
        assertFalse(context.showsBackToHub())
        assertEquals("Personal", context.headerTitle())
        assertEquals("Maria Lopez", context.headerSubtitle())
        // Nav simplification (spec 2.2): DO, ACTIVITY, MY PLACES, then every other row folded into More (BRIEF R3);
        // Settings | Help is the footer, drawn apart from the sections.
        assertEquals(
            listOf("Do", "Activity", "My places", "Discover", "Your Stuff"),
            context.sections().map { it.overline },
        )
        assertEquals(listOf(false, false, false, true, true), context.sections().map { it.folded })
        val slugs = context.sections().flatMap { section -> section.items.map { it.slug } }
        assertEquals(
            listOf(
                "order-book-and-shop", "marketplace", "tasks", "post-or-ask", "ask-pantopus", "pay-and-wallet", "tax-appeal",
                "orders-bookings-and-rewards",
                "crew-days",
                "my-homes", "my-businesses", "connections",
                "beacon-updates", "search", "discover-people",
                "my-beacon", "my-listings", "scheduling", "my-pulse", "support-trains", "my-tasks",
                "my-bids", "offers-and-bids", "post-task",
            ),
            slugs,
        )
    }

    // Home context

    private fun slugs(sections: List<NavigationDrawerSection>): List<String> = sections.flatMap { section -> section.items.map { it.slug } }

    @Test
    fun homeSectionsAndBackToHub() {
        val context = NavigationDrawerContext.Home(id = "h1", title = "Maple Street", subtitle = "123 Maple St")
        assertEquals(NavigationDrawerPillar.Home, context.pillar())
        assertTrue(context.showsBackToHub())
        assertEquals("Maple Street", context.headerTitle())
        assertEquals("123 Maple St", context.headerSubtitle())
        // Until the person's access is read only the rows every member may open show.
        assertEquals(listOf(null, "Settings"), context.sections().map { it.overline })
        assertEquals(listOf("overview", "home-settings"), slugs(context.sections()))
        val active = context.sections().first().items.first { it.isActive }
        assertEquals("overview", active.slug)

        // A verified owner: a row for every screen of the Home.
        val owner = NavigationDrawerAccess(hasAccess = true, isOwner = true, permissions = homeOwnerPermissions, isVerified = true)
        assertEquals(listOf(null, "More", "Settings"), context.sections(access = owner).map { it.overline })
        assertEquals(
            listOf(
                "property-details", "overview", "home-record", "tasks", "issues", "maintenance", "bills", "members",
                "owners", "mailbox",
                "packages", "documents", "emergency", "access-codes", "guest-passes", "pets", "calendar", "polls",
                "home-settings",
            ),
            slugs(context.sections(access = owner)),
        )
    }

    @Test
    fun homeRowsFollowTheMembersPermissions() {
        val context = NavigationDrawerContext.Home(id = "h1", title = "Maple Street", subtitle = "")
        // A member who may see tasks and documents only.
        val member =
            NavigationDrawerAccess(hasAccess = true, permissions = setOf("home.view", "tasks.view", "docs.view"), isVerified = true)
        assertEquals(
            listOf("property-details", "overview", "home-record", "tasks", "documents", "pets", "polls", "home-settings"),
            slugs(context.sections(access = member)),
        )
        // The web shows a Home's sections only to a verified member.
        val unverified = NavigationDrawerAccess(hasAccess = true, permissions = homeOwnerPermissions, isVerified = false)
        assertEquals(listOf("overview", "home-record", "home-settings"), slugs(context.sections(access = unverified)))
        // Launch cut #7 (Household extras) hides bills, packages, pets, calendar and polls.
        LaunchFeatures.overrideForTesting = LaunchFeature.entries.toSet() - LaunchFeature.HOUSEHOLD_EXTRAS
        val owner = NavigationDrawerAccess(hasAccess = true, isOwner = true, permissions = homeOwnerPermissions, isVerified = true)
        assertEquals(
            listOf(
                "property-details", "overview", "home-record", "tasks", "issues", "maintenance", "members", "owners",
                "mailbox", "documents", "emergency", "access-codes", "guest-passes", "home-settings",
            ),
            slugs(context.sections(access = owner)),
        )
    }

    // Business context

    @Test
    fun businessSections() {
        val context =
            NavigationDrawerContext.Business(id = "b1", title = "Cortado Coffee", subtitle = "Coffee shop · Downtown")
        assertEquals(NavigationDrawerPillar.Business, context.pillar())
        assertTrue(context.showsBackToHub())
        // Business Mode (nav simplification spec 3.3, R7): the menu is the setup; the daily work is in the five tabs.
        // Until the person's access is read: the rows every member may open.
        assertEquals(listOf("Business setup"), context.sections().map { it.overline })
        assertEquals(listOf("public-page-and-profile", "locations-and-hours"), slugs(context.sections()))

        // The owner, with the business file on: every setup row; the two that hold two screens open them.
        val owner = NavigationDrawerAccess(hasAccess = true, isOwner = true, businessFileOn = true, insightsOn = true)
        assertEquals(
            listOf(
                "public-page-and-profile",
                "locations-and-hours",
                "licenses-and-business-file",
                "team-and-permissions",
                "activity-and-legal",
                "business-settings",
                "post-a-task",
            ),
            slugs(context.sections(access = owner)),
        )
        val activity = context.sections(access = owner).flatMap { it.items }.first { it.slug == "activity-and-legal" }
        assertEquals(listOf("activity-log", "legal-and-verification"), activity.children.map { it.slug })
    }

    @Test
    fun businessRowsFollowTheRole() {
        val context = NavigationDrawerContext.Business(id = "b1", title = "Cortado Coffee", subtitle = "")
        // Staff: the team, no business file, legal or settings.
        val staff =
            NavigationDrawerAccess(
                hasAccess = true,
                permissions = setOf("team.view", "gigs.manage", "inbox.reply", "profile.view"),
                businessFileOn = true,
            )
        assertEquals(
            listOf("public-page-and-profile", "locations-and-hours", "team-and-permissions"),
            slugs(context.sections(access = staff)),
        )
        // One screen left of two: the row opens it directly.
        val legalOnly = staff.copy(permissions = setOf("sensitive.view"))
        val row = context.sections(access = legalOnly).flatMap { it.items }.first { it.slug == "activity-and-legal" }
        assertEquals(NavigationDrawerDestination.BusinessLegal, row.destination)
        assertTrue(row.children.isEmpty())
    }

    private companion object {
        /** Every permission a Home's sections read, for a verified owner. */
        val homeOwnerPermissions =
            setOf(
                "home.view", "tasks.view", "maintenance.view", "finance.view", "members.view", "members.manage",
                "ownership.view", "mailbox.view", "packages.view", "docs.view", "sensitive.view", "access.view_codes",
                "calendar.view",
            )
    }
}
