package app.pantopus.android.ui.screens.businesses

/**
 * The legal kind of business (`BusinessProfile.business_type`). The server accepts only these keys
 * (`ENTITY_TYPES`, `backend/utils/businessConstants.js:17`); the names and one-line descriptions are the web
 * wizard's (`BUSINESS_TYPE_CHOICES`, `frontend/apps/web/src/components/business/businessCategories.ts`), the words
 * all three apps use.
 *
 * A reduced fee for a type applies only once Pantopus has verified the business as that type, so picking one
 * changes nothing until then.
 */
enum class BusinessEntityType(
    val wire: String,
    val label: String,
    val detail: String,
) {
    ForProfit("for_profit", "For-profit business", "Shop, restaurant, salon, contractor or other business"),
    HomeService("home_service", "Home service", "You go to your customers: lawn care, cleaning, repairs"),
    Nonprofit("nonprofit_501c3", "Nonprofit (501(c)(3))", "Food bank, shelter, arts group or other tax-exempt nonprofit"),
    Religious("religious_org", "Religious organization", "Church, mosque, temple, synagogue or other place of worship"),
    Community("community_group", "Community group", "HOA, residents' association, club or community organization"),
    SoleProprietor("sole_proprietor", "Sole proprietor", "Freelancer, independent contractor or one-person business"),
    PopUp("pop_up_temporary", "Pop-up or temporary", "Market stall, seasonal pop-up or other short-term business"),
    Franchise("franchise_location", "Franchise location", "One location of a chain or franchise"),
    ;

    companion object {
        /** The type for a saved key, or null for a blank or unknown one. */
        fun from(wire: String?): BusinessEntityType? = entries.firstOrNull { it.wire == wire }
    }
}
