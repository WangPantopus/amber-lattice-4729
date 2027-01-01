package app.pantopus.android.ui.screens.businesses.claim

import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewResponse
import app.pantopus.android.data.api.models.businesses.BusinessFindResult
import app.pantopus.android.data.api.models.businesses.BusinessPrefillField
import app.pantopus.android.data.api.models.businesses.BusinessPrefillLocation
import app.pantopus.android.data.api.models.businesses.BusinessSuggestedHour
import app.pantopus.android.data.api.models.businesses.CreateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursDayRequest
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessRequest
import app.pantopus.android.data.api.models.businesses.displayValue
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.screens.businesses.BusinessEntityType
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemDraft
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogKind
import app.pantopus.android.ui.screens.businesses.create_business.BusinessHoursDay
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import java.util.Locale
import javax.inject.Inject

/**
 * K4, "We filled in your page": builds the page from the prefill (the record, the listing, the website) over what the
 * business already holds, and saves the owner's confirmed or fixed version through the routes the page editor uses.
 * Nothing from a source is saved until the owner taps Publish or Save as draft (plan rule 4).
 */
open class BusinessClaimPublisher
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        private val catalog: BusinessCatalogRepository,
    ) {
        private var detail: BusinessDetailResponse? = null

        /** Starter items already created in this flow (by their client key), so a retry doesn't send them again. */
        private val createdItems = mutableSetOf<String>()

        open suspend fun isPublished(businessId: String): Boolean = loadDetail(businessId)?.profile?.isPublished == true

        private suspend fun loadDetail(businessId: String): BusinessDetailResponse? {
            detail?.takeIf { it.business.id == businessId }?.let { return it }
            return (businesses.business(businessId) as? NetworkResult.Success)?.data?.also { detail = it }
        }

        /**
         * The page as the sources and the business now say it; the first source per field is pre-selected. In claim mode
         * (an existing business) the owner's own values stay and lines hidden in the business file stay hidden, with the
         * record's or listing's values offered beside them (as on the web).
         */
        open suspend fun formFor(
            businessId: String,
            picked: BusinessFindResult?,
            enrich: BusinessEnrichPreviewResponse?,
            claimMode: Boolean = false,
        ): ClaimForm {
            val profile = loadDetail(businessId)?.profile
            val fields = enrich?.fields.orEmpty().groupBy { it.key }
            val hidden = if (claimMode) hiddenLines(profile?.attributes) else emptySet()

            fun field(
                key: String,
                own: String?,
                fallback: String?,
                sources: List<BusinessPrefillField>? = fields[key],
            ) = prefill(sources, fallback = own ?: fallback, ownFirst = claimMode, hidden = key in hidden)
            val options = categoryOptions(profile?.categories.orEmpty(), picked, fields, enrich)
            val listingPhone = picked?.takeIf { !it.phoneMasked }?.phoneDisplay
            return ClaimForm(
                name = field("name", detail?.business?.name, picked?.name),
                description = field("description", profile?.description, null, fields["description"] ?: fields["tagline"]),
                phone = field("public_phone", profile?.publicPhone, listingPhone),
                email = field("public_email", profile?.publicEmail, null),
                website = field("website", profile?.website, picked?.websiteDomain),
                categoryOptions = options,
                categories = profile?.categories?.takeIf { it.isNotEmpty() } ?: options.take(1),
                categoriesSource = fields["categories"]?.firstOrNull()?.sourceLabel ?: picked?.sourceLabel,
                entityType =
                    BusinessEntityType.from(profile?.businessType)
                        ?: BusinessEntityType.from(enrich?.suggestedEntityType)
                        ?: BusinessEntityType.ForProfit,
                items = starterItems(enrich),
                official = enrich?.official.orEmpty(),
                sourceSummary =
                    enrich?.fields.orEmpty().mapNotNull { it.sourceLabel }.distinct().joinToString(", ").ifEmpty { null }
                        ?: if (picked?.source == "map_place") "the map" else picked?.sourceLabel,
                websiteNote = websiteNote(enrich),
            ).withWhere(picked, enrich?.location).withHours(enrich?.suggestedHours.orEmpty())
        }

        private fun categoryOptions(
            saved: List<String>,
            picked: BusinessFindResult?,
            fields: Map<String, List<BusinessPrefillField>>,
            enrich: BusinessEnrichPreviewResponse?,
        ): List<String> =
            (
                saved + listOfNotNull(picked?.category) + fields["categories"].orEmpty().flatMap { listValues(it.value) } +
                    enrich?.suggestedCategories.orEmpty()
            )
                .map { it.trim().take(MAX_CATEGORY) }
                .filter { it.isNotEmpty() }
                .distinctBy { it.lowercase(Locale.US) }

        /** Where: a home-based business keeps only its city and never a street. */
        private fun ClaimForm.withWhere(
            picked: BusinessFindResult?,
            location: BusinessPrefillLocation?,
        ): ClaimForm {
            val homeLike = location?.homeLike ?: (picked != null && picked.street.isNullOrBlank())
            val street = if (homeLike) "" else (location?.street ?: picked?.street).orEmpty()
            val city = (location?.city ?: picked?.city).orEmpty()
            val found = city.isNotBlank() || street.isNotBlank()
            return copy(
                serviceArea = homeLike || location?.serviceAreaSuggested == true || street.isBlank(),
                homeLike = homeLike,
                street = street,
                city = city,
                state = (location?.state ?: picked?.state).orEmpty(),
                zipcode = (location?.zipcode ?: picked?.zipcode).orEmpty(),
                lat = location?.lat?.takeIf { !homeLike },
                lng = location?.lng?.takeIf { !homeLike },
                // Nothing found, nothing to credit.
                whereSource = picked?.sourceLabel?.takeIf { found },
                whereCheckedOn = picked?.checkedOn?.takeIf { found },
            )
        }

        private fun ClaimForm.withHours(hours: List<BusinessSuggestedHour>): ClaimForm =
            if (hours.isEmpty()) {
                this
            } else {
                intervalsFrom(hours).let { intervals ->
                    // Every opening is kept; how they fit the week's 7 rows is decided when saving (hoursPlan).
                    copy(
                        hours = weekFrom(intervals),
                        extraHours = extrasFrom(intervals),
                        hoursSource = hours.first().sourceLabel,
                        addHours = true,
                    )
                }
            }

        private fun starterItems(enrich: BusinessEnrichPreviewResponse?): List<ClaimStarterItem> =
            enrich?.suggestedCatalogItems.orEmpty().take(MAX_ITEMS).map { item ->
                ClaimStarterItem(
                    name = item.name.take(MAX_ITEM_NAME),
                    kind = BusinessCatalogKind.entries.firstOrNull { it.wire == item.kind }?.wire ?: BusinessCatalogKind.Service.wire,
                    price = item.priceCents?.let(MoneyAndFlag::editText).orEmpty(),
                    description = item.description,
                    sourceLabel = item.sourceLabel,
                )
            }

        private fun websiteNote(enrich: BusinessEnrichPreviewResponse?): String? {
            val website = enrich?.website ?: return null
            if (website.fetched || website.url.isNullOrBlank()) return null
            return when (website.reason) {
                "robots_disallowed" -> "Your website asks not to be read by apps, so nothing came from it."
                "no_website" -> null
                else -> "We couldn't read your website just now, so nothing came from it."
            }
        }

        private fun prefill(
            fields: List<BusinessPrefillField>?,
            fallback: String?,
            ownFirst: Boolean = false,
            hidden: Boolean = false,
        ): ClaimPrefill {
            val values =
                fields.orEmpty()
                    .mapNotNull { field -> displayValue(field.value)?.let { it to field } }
                    .distinctBy { it.first.lowercase(Locale.US) }
            val own = fallback?.trim().orEmpty()
            if (hidden || (ownFirst && own.isNotEmpty())) {
                // The owner's word (or a line they hid) stands; the sources are offered, not filled in.
                val kept = if (hidden) "" else own
                return ClaimPrefill(
                    value = kept,
                    alternatives =
                        values.filter { !it.first.equals(kept, ignoreCase = true) }
                            .map { ClaimPrefillAlternative(it.first, it.second.sourceLabel) },
                    filled = kept,
                )
            }
            val first = values.firstOrNull()
            if (first == null) {
                val text = fallback?.trim().orEmpty()
                return ClaimPrefill(value = text, filled = text)
            }
            return ClaimPrefill(
                value = first.first,
                sourceLabel = first.second.sourceLabel,
                checkedOn = first.second.checkedOn,
                alternatives = values.drop(1).map { ClaimPrefillAlternative(it.first, it.second.sourceLabel) },
                filled = first.first,
            )
        }

        /** The business file's lines the owner hid (`attributes.file_overrides[key].state == "hidden"`). */
        private fun hiddenLines(attributes: Map<String, Any?>?): Set<String> =
            (attributes?.get("file_overrides") as? Map<*, *>)
                ?.filter { (_, v) -> (v as? Map<*, *>)?.get("state") == "hidden" }
                ?.keys
                ?.mapNotNull { it as? String }
                ?.toSet()
                .orEmpty()

        private fun listValues(value: Any?): List<String> =
            when (value) {
                is List<*> -> value.mapNotNull { it as? String }
                is String -> listOf(value)
                else -> emptyList()
            }

        /**
         * Saves the page; publishes it too when [publish]. Null on success, else the sentence to show. Each step stops at
         * its first refusal and says it (an address the checks refuse, say), as on the web: nothing is published over a
         * page the owner believes is saved.
         */
        open suspend fun save(
            businessId: String,
            form: ClaimForm,
            publish: Boolean,
        ): String? {
            val items = form.items.filter { it.picked && it.name.isNotBlank() }
            if (items.any { it.price.isNotBlank() && BusinessCatalogItemDraft.centsOf(it.price) == null }) return PRICE_ERROR
            val error = savePage(businessId, form) ?: saveWhereAndHours(businessId, form) ?: saveItems(businessId, items)
            detail = null
            return error ?: if (publish) publishPage(businessId) else null
        }

        private suspend fun savePage(
            businessId: String,
            form: ClaimForm,
        ): String? {
            val patch =
                UpdateBusinessRequest(
                    name = form.name.value.trim().takeIf { it.isNotEmpty() }?.take(MAX_NAME),
                    categories = form.categories.takeIf { it.isNotEmpty() },
                    businessType = form.entityType.wire,
                    description = form.description.value.trim().takeIf { it.isNotEmpty() },
                    publicPhone = form.phone.value.trim().takeIf { it.isNotEmpty() }?.take(MAX_PHONE),
                    publicEmail = form.email.value.trim().takeIf { it.contains('@') },
                    website = form.website.value.trim().takeIf { it.isNotEmpty() }?.let(::normalizeWebsite),
                    serviceArea =
                        if (form.serviceArea) {
                            mapOf("city" to form.city.trim(), "state" to form.state.trim(), "zipcode" to form.zipcode.trim())
                                .filterValues { it.isNotEmpty() }
                                .takeIf { it.isNotEmpty() }
                        } else {
                            null
                        },
                )
            return (businesses.updateBusiness(businessId, patch) as? NetworkResult.Failure)
                ?.error
                ?.displayMessage("We couldn't save your page. Please try again.")
        }

        private suspend fun saveWhereAndHours(
            businessId: String,
            form: ClaimForm,
        ): String? {
            val location = saveLocation(businessId, form)
            if (location.error != null || !form.addHours || location.id == null) return location.error
            return (
                businesses.setLocationHours(
                    businessId,
                    location.id,
                    SetBusinessHoursRequest(hoursRows(form)),
                ) as? NetworkResult.Failure
            )
                ?.error
                ?.displayMessage("We couldn't save your hours. Please try again.")
        }

        /** The starter items not yet created in this flow; a retry after a refusal sends only the rest. */
        private suspend fun saveItems(
            businessId: String,
            items: List<ClaimStarterItem>,
        ): String? {
            for (item in items.filter { it.requestId !in createdItems }) {
                val failure = createItem(businessId, item) as? NetworkResult.Failure
                if (failure != null) return failure.error.displayMessage("We couldn't add ${item.name.trim()}. Please try again.")
                createdItems += item.requestId
            }
            return null
        }

        private suspend fun publishPage(businessId: String): String? =
            when (val result = businesses.publishBusiness(businessId)) {
                is NetworkResult.Success -> null
                is NetworkResult.Failure ->
                    "Your page is saved as a draft. " + result.error.displayMessage("Publishing didn't work. Please try again.")
            }

        private suspend fun createItem(
            businessId: String,
            item: ClaimStarterItem,
        ) = catalog.createItem(
            businessId,
            BusinessCatalogItemRequest(
                name = item.name.trim(),
                description = item.description,
                kind = item.kind,
                status = "active",
                priceCents = BusinessCatalogItemDraft.centsOf(item.price),
                priceMaxCents = null,
                priceUnit = null,
                durationMinutes = null,
                isFeatured = false,
                categoryId = null,
                clientRequestId = item.requestId,
            ),
        )

        /** The primary location's id (or none), or the sentence of the refusal that stopped it. */
        private data class SavedLocation(val id: String? = null, val error: String? = null)

        /** "Customers come to us": the street goes on the primary location. A service area keeps none. */
        private suspend fun saveLocation(
            businessId: String,
            form: ClaimForm,
        ): SavedLocation {
            val existing =
                (businesses.locations(businessId) as? NetworkResult.Success)?.data?.locations?.let { rows ->
                    rows.firstOrNull { it.isPrimary == true } ?: rows.firstOrNull()
                }
            if (form.serviceArea || !form.canShowStreet || form.city.isBlank()) return SavedLocation(existing?.id)
            val result =
                if (existing != null) {
                    businesses.updateLocation(
                        businessId,
                        existing.id,
                        UpdateBusinessLocationRequest(
                            address = form.street.trim(),
                            city = form.city.trim(),
                            state = form.state.trim(),
                            zipcode = form.zipcode.trim(),
                        ),
                    )
                } else {
                    businesses.createLocation(
                        businessId,
                        CreateBusinessLocationRequest(
                            address = form.street.trim(),
                            city = form.city.trim(),
                            state = form.state.trim().ifEmpty { null },
                            zipcode = form.zipcode.trim().ifEmpty { null },
                            label = "Main",
                            latitude = form.lat,
                            longitude = form.lng,
                        ),
                    )
                }
            return when (result) {
                is NetworkResult.Success -> SavedLocation(existing?.id ?: result.data.location?.id)
                is NetworkResult.Failure -> SavedLocation(error = result.error.displayMessage(ADDRESS_ERROR))
            }
        }

        companion object {
            private const val PRICE_ERROR = "Enter the price in dollars, like 15 or 15.50."
            private const val ADDRESS_ERROR = "We couldn't save your address. Check it, or choose \"We go to customers\"."
            private const val MAX_NAME = 100
            private const val MAX_CATEGORY = 50
            private const val MAX_PHONE = 20
            private const val MAX_ITEMS = 6
            private const val MAX_ITEM_NAME = 120

            fun normalizeWebsite(raw: String): String {
                val trimmed = raw.trim()
                val lower = trimmed.lowercase(Locale.US)
                return if (lower.startsWith("http://") || lower.startsWith("https://")) trimmed else "https://$trimmed"
            }

            /** The sources' open intervals ("HH:MM"), in day and time order. */
            fun intervalsFrom(hours: List<BusinessSuggestedHour>): List<BusinessHoursDay> =
                hours.filter { !it.isClosed }
                    .mapNotNull { row ->
                        val from = row.openTime?.take(HH_MM).orEmpty()
                        val to = row.closeTime?.take(HH_MM).orEmpty()
                        BusinessHoursDay(row.dayOfWeek, from, to, false).takeIf { from.isNotEmpty() && to.isNotEmpty() }
                    }
                    .sortedWith(compareBy({ it.dayOfWeek }, { it.openTime }))

            /** Seven days, each with its first opening; a day no source names is closed. */
            fun weekFrom(intervals: List<BusinessHoursDay>): List<BusinessHoursDay> =
                (0..6).map { day ->
                    intervals.firstOrNull { it.dayOfWeek == day }
                        ?: BusinessHoursDay(dayOfWeek = day, openTime = "", closeTime = "", isClosed = true)
                }

            /** A day's second and later openings (lunch and dinner). */
            fun extrasFrom(intervals: List<BusinessHoursDay>): List<BusinessHoursDay> =
                intervals.groupBy { it.dayOfWeek }.values.flatMap { it.drop(1) }

            /** What `PUT …/hours` saves, and what K4 says about it. */
            data class HoursPlan(
                val rows: List<SetBusinessHoursDayRequest>,
                /** Over 7 rows even without closed days: each split day is one span, its ranges in the row's note. */
                val folded: Boolean,
                /** Closed days are left unset so the open times fit the week's 7 rows. */
                val closedLeftOut: Boolean,
            )

            /**
             * One row per range (lunch and dinner are two rows), at most 7 a week, as on the web: over 7, closed days are
             * left unset; still over, each day with several ranges is saved as one span from its first opening to its
             * last closing with both ranges in the row's `notes`.
             */
            fun hoursPlan(form: ClaimForm): HoursPlan {
                val days =
                    (0..6).map { day ->
                        val first = form.hours.firstOrNull { it.dayOfWeek == day }?.takeIf { it.isOpen() }
                        val open =
                            first?.let { listOf(it) + form.extraHours.filter { e -> e.dayOfWeek == day && e.isOpen() } }.orEmpty()
                        day to open.sortedBy { it.openTime }
                    }
                val full = days.flatMap { (day, open) -> if (open.isEmpty()) listOf(closedRow(day)) else open.map(::openRow) }
                if (full.size <= MAX_HOURS_ROWS) return HoursPlan(full, folded = false, closedLeftOut = false)
                val openOnly = full.filter { !it.isClosed }
                if (openOnly.size <= MAX_HOURS_ROWS) return HoursPlan(openOnly, folded = false, closedLeftOut = true)
                val spans = days.filter { it.second.isNotEmpty() }.map { (day, open) -> spanRow(day, open) }
                return HoursPlan(spans, folded = true, closedLeftOut = true)
            }

            fun hoursRows(form: ClaimForm): List<SetBusinessHoursDayRequest> = hoursPlan(form).rows

            private fun BusinessHoursDay.isOpen(): Boolean = !isClosed && openTime.isNotEmpty() && closeTime.isNotEmpty()

            private fun openRow(day: BusinessHoursDay) =
                SetBusinessHoursDayRequest(dayOfWeek = day.dayOfWeek, openTime = day.openTime, closeTime = day.closeTime, isClosed = false)

            private fun closedRow(day: Int) =
                SetBusinessHoursDayRequest(
                    dayOfWeek = day,
                    openTime = null,
                    closeTime = null,
                    isClosed = true,
                )

            private fun spanRow(
                day: Int,
                open: List<BusinessHoursDay>,
            ): SetBusinessHoursDayRequest =
                if (open.size == 1) {
                    openRow(open.single())
                } else {
                    SetBusinessHoursDayRequest(
                        dayOfWeek = day,
                        openTime = open.first().openTime,
                        closeTime = open.last().closeTime,
                        isClosed = false,
                        notes = "Open " + open.joinToString(" and ") { "${it.openTime}–${it.closeTime}" },
                    )
                }

            private const val MAX_HOURS_ROWS = 7
            private const val HH_MM = 5
        }
    }
