@file:Suppress("MagicNumber", "PackageNaming", "TooManyFunctions", "ReturnCount", "LongMethod")

package app.pantopus.android.ui.screens.business_profile

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.businesses.BusinessCatalogBookingDto
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemDto
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.api.models.businesses.BusinessProfileDetailDto
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessUserDetailDto
import app.pantopus.android.data.api.models.profile.GigReviewDto
import app.pantopus.android.data.api.models.profile.GigReviewsResponse
import app.pantopus.android.data.api.models.profile.PublicProfileDto
import app.pantopus.android.data.api.models.profile.PublicProfileReview
import app.pantopus.android.data.api.models.rewards.GiftCardOfferDto
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontContent
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontItem
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlaces
import app.pantopus.android.ui.screens.business_profile.storefront.asPlace
import app.pantopus.android.ui.screens.business_profile.storefront.onlyAtWords
import app.pantopus.android.ui.screens.business_profile.storefront.soldAtSome
import app.pantopus.android.ui.screens.businesses.MyBusinessesViewModel
import app.pantopus.android.ui.screens.businesses.create_business.BusinessCategory
import app.pantopus.android.ui.screens.businesses.ways.serviceWays
import app.pantopus.android.ui.screens.saved_places.PendingSavePlace
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

/**
 * Pure projection from the business detail / public / public-profile DTOs onto
 * the single-scroll [BusinessProfileContent] the screen renders (A10.6).
 *
 * Extracted from `BusinessProfileViewModel` so the owner dashboard (A10.7) can
 * build the exact same public render for its "preview as neighbor" frame and
 * its owner-frame shared sections, without duplicating the projection. The
 * view-model keeps a thin `computeOpenState` wrapper for its unit tests.
 */
object BusinessProfileMapper {
    private const val MINUTES_PER_DAY = 24 * 60
    private const val LAST_MINUTE_OF_DAY = MINUTES_PER_DAY - 1
    private const val DAY_LETTERS = 3

    /** [booksHere] says which services this app can book; left out (the owner's own frame), none is offered. */
    fun build(
        detail: BusinessDetailResponse,
        publicResponse: BusinessPublicResponse?,
        reviewsResponse: PublicProfileDto?,
        now: LocalDateTime? = null,
        booksHere: (BusinessCatalogBookingDto) -> Boolean = { false },
    ): BusinessProfileContent {
        val business = detail.business
        val profile = detail.profile
        val primaryLocation = primaryLocation(detail)

        val businessNow = now ?: businessTime(primaryLocation)

        // Newly claimed = no track record yet (no reviews, no jobs).
        val reviewCount = business.reviewCount ?: reviewsResponse?.reviewCount ?: 0
        val jobs = business.gigsCompleted ?: reviewsResponse?.gigsCompleted ?: 0
        val isNewlyClaimed = reviewCount == 0 && jobs == 0

        val header =
            BusinessProfileHeader(
                displayName =
                    business.name?.takeIf { it.isNotEmpty() }
                        ?: business.username?.let { "@$it" }
                        ?: "Business",
                handle = business.username,
                locality = locality(business, primaryLocation),
                // The business's own verification, as on My businesses and the
                // owner header. `business.verified` is the account row's flag, not
                // the business's verification, so it never earns the mark on its own.
                isVerified = MyBusinessesViewModel.isVerified(profile?.verificationStatus, profile?.identityVerificationTier),
                logoIcon = null,
                logoUrl = business.profilePictureUrl,
                bannerUrl = business.coverPhotoUrl,
            )

        val scoped = scopedHours(publicResponse?.hours.orEmpty(), primaryLocation?.id)
        val openNow = publicResponse?.locations?.firstOrNull { it.id == primaryLocation?.id }?.isOpenNow
        val opening = openingOf(scoped, publicResponse?.specialHours.orEmpty(), primaryLocation?.id, openNow, businessNow)
        val status = opening.status

        val about =
            profile?.description?.takeIf { it.isNotEmpty() }
                ?: business.bio?.takeIf { it.isNotEmpty() }
                ?: business.tagline?.takeIf { it.isNotEmpty() }

        val serviceArea = buildServiceArea(primaryLocation, profile)
        val phoneNumber = profile?.publicPhone ?: primaryLocation?.phone
        val walkInPlaces = walkInPlaces(publicResponse, now)
        val walkInIds = walkInPlaces.map { it.id }.toSet()
        val services = (publicResponse?.catalog ?: emptyList()).map { buildService(it, detail, walkInIds, booksHere) }

        return BusinessProfileContent(
            businessId = business.id,
            header = header,
            stats = buildStats(business, reviewsResponse, isNewlyClaimed),
            categories = buildCategories(profile?.categories ?: emptyList()),
            allCategories = profile?.categories.orEmpty().filter { it.isNotBlank() }.distinct(),
            about = about,
            aboutChips = buildAboutChips(profile),
            status = status,
            hours = opening.hours,
            holidayHours = opening.holidays,
            serviceArea = serviceArea,
            otherLocations = otherLocations(publicResponse, primaryLocation?.id, now),
            walkInPlaces = walkInPlaces,
            services = services,
            gallery = emptyList(),
            reviewSummary = buildReviewSummary(business, reviewsResponse),
            reviews = (reviewsResponse?.reviews ?: emptyList()).map { buildReview(it) },
            dock = buildDock(status, phoneNumber),
            savedPlace = savedPlace(business, header.displayName, primaryLocation, serviceArea, detail.access?.isOwner == true),
            isNewlyClaimed = isNewlyClaimed,
            phoneNumber = phoneNumber,
            websiteUrl = normalizedWebsite(profile?.website),
            viewerIsOwner = detail.access?.isOwner == true,
            canAskForQuote = canAskForQuote(detail),
            bookingPageSlug = services.firstNotNullOfOrNull { it.booking?.pageSlug },
            hasPublicPage = publicResponse != null,
            trust = trustCard(publicResponse),
            viewerOnTeam = !isCustomer(detail),
            liveMoments = publicResponse?.activeMoments.orEmpty(),
            bookingPage = publicResponse?.booking?.takeIf { it.enabled && isCustomer(detail) },
            storefront = storefront(publicResponse, services),
            punchCard = publicResponse?.loyaltySummary,
            giftCards = giftCards(detail, publicResponse),
        )
    }

    /** Wave 1: that it sells gift cards, to a customer only. */
    private fun giftCards(
        detail: BusinessDetailResponse,
        response: BusinessPublicResponse?,
    ): GiftCardOfferDto? = response?.giftCards?.takeIf { it.available && isCustomer(detail) }

    /** Wave D: the page as a place to order from, once the business takes orders and has something to order, or that couldn't be read. */
    private fun storefront(
        response: BusinessPublicResponse?,
        services: List<BusinessServiceRow>,
    ): StorefrontContent? {
        val commerce = response?.commerce?.takeIf { it.orderingEnabled || it.catalogUnread == true } ?: return null
        if (commerce.catalogUnread != true && response.catalog.none { it.isOrderable == true }) return null
        val everywhere = response.locations.map { it.asPlace() }
        return StorefrontContent(
            commerce = commerce,
            places = StorefrontPlaces.of(response.locations, response.catalog.soldAtSome()),
            items =
                response.catalog.zip(services) { item, row ->
                    StorefrontItem.from(
                        dto = item,
                        priceLabel = row.priceLabel,
                        booking = row.booking,
                        quotable = row.quotable,
                        onlyAt = onlyAtWords(item.soldAt, everywhere),
                    ).copy(ways = row.ways)
                },
        )
    }

    /**
     * Whether this app books a service here: while paying to book is off ([paidEnabled]), a service that takes money
     * isn't booked here, so nobody holds a time they can't pay for. The business page and the business map's card ask this.
     */
    fun booksHere(
        booking: BusinessCatalogBookingDto,
        paidEnabled: Boolean,
    ): Boolean = LaunchFeatures.publicScheduling && (paidEnabled || (booking.payNowCents ?: 0) == 0)

    /** P1: the official lines the public answer carries (only while `business_claim` is on); none draws nothing. */
    private fun trustCard(response: BusinessPublicResponse?): BusinessTrustCard? {
        val lines = response?.trustLines?.takeIf { it.isNotEmpty() } ?: return null
        return BusinessTrustCard(lines = lines, source = response.trustSource, checkedOn = response.trustCheckedOn)
    }

    private fun primaryLocation(detail: BusinessDetailResponse): BusinessLocationDto? =
        detail.profile?.primaryLocation
            ?: detail.locations.firstOrNull { it.isPrimary == true }
            ?: detail.locations.firstOrNull()

    private fun businessTime(location: BusinessLocationDto?): LocalDateTime {
        val zone = location?.timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
        return LocalDateTime.now(zone)
    }

    private fun locality(
        business: BusinessUserDetailDto,
        location: BusinessLocationDto?,
    ): String? {
        val locCity = location?.city
        val locState = location?.state
        if (!locCity.isNullOrEmpty() && !locState.isNullOrEmpty()) return "$locCity, $locState"
        val bizCity = business.city
        val bizState = business.state
        if (!bizCity.isNullOrEmpty() && !bizState.isNullOrEmpty()) return "$bizCity, $bizState"
        return bizCity ?: bizState
    }

    // MARK: Stats

    private fun buildStats(
        business: BusinessUserDetailDto,
        reviewsResponse: PublicProfileDto?,
        isNewlyClaimed: Boolean,
    ): List<BusinessStatCell> {
        val rating = business.averageRating ?: reviewsResponse?.averageRating
        val reviewCount = business.reviewCount ?: reviewsResponse?.reviewCount ?: 0
        val jobs = business.gigsCompleted ?: reviewsResponse?.gigsCompleted ?: 0
        val followers = business.followersCount ?: reviewsResponse?.followersCount ?: 0

        val ratingCell =
            if (rating != null && reviewCount > 0) {
                BusinessStatCell(
                    id = "rating",
                    value = String.format(Locale.US, "%.1f", rating),
                    label = if (reviewCount == 1) "1 review" else "$reviewCount reviews",
                    leadingStar = true,
                    tint = BusinessStatTint.Star,
                )
            } else {
                BusinessStatCell(
                    id = "rating",
                    value = "—",
                    label = "No reviews yet",
                    leadingStar = true,
                    tint = BusinessStatTint.Muted,
                )
            }

        // Most businesses sell or book rather than do posted jobs: "0 Jobs done" on a café says nothing.
        val jobsCell = if (jobs > 0) BusinessStatCell(id = "jobs", value = "$jobs", label = "Jobs done") else null

        val thirdCell =
            if (isNewlyClaimed) {
                BusinessStatCell(id = "new", value = "New", label = "On Pantopus", tint = BusinessStatTint.Business)
            } else {
                BusinessStatCell(id = "followers", value = formatStat(followers), label = "Followers")
            }

        return listOfNotNull(ratingCell, jobsCell, thirdCell)
    }

    /** The followers stat with the count its own read gives: the profile's number doesn't count business follows. */
    fun withFollowers(
        stats: List<BusinessStatCell>,
        followers: Int?,
    ): List<BusinessStatCell> =
        if (followers == null) stats else stats.map { if (it.id == "followers") it.copy(value = formatStat(followers)) else it }

    private fun formatStat(value: Int): String {
        if (value < 1_000) return value.toString()
        val truncated = value / 100.0 / 10.0
        return if (truncated == truncated.toInt().toDouble()) {
            "${truncated.toInt()}K"
        } else {
            String.format(Locale.US, "%.1fK", truncated)
        }
    }

    // MARK: Categories

    private fun buildCategories(categories: List<String>): List<BusinessCategoryChip> =
        categories.take(4).mapIndexed { index, name ->
            BusinessCategoryChip(
                id = name,
                // Businesses created before the wizard saved names carry its old slugs ("home_services").
                label = BusinessCategory.labelForLegacySlug(name) ?: name,
                icon = categoryIcon(name),
                accent = if (index == 0) categoryAccent(name) else BusinessCategoryAccent.Neutral,
            )
        }

    private fun categoryIcon(name: String): PantopusIcon {
        val lower = name.lowercase(Locale.US)
        return when {
            lower.contains("clean") -> PantopusIcon.Sparkles
            lower.contains("handy") || lower.contains("repair") || lower.contains("fix") -> PantopusIcon.Wrench
            lower.contains("dog") -> PantopusIcon.Dog
            lower.contains("pet") || lower.contains("cat") -> PantopusIcon.PawPrint
            lower.contains("move") -> PantopusIcon.Package
            lower.contains("eco") || lower.contains("green") -> PantopusIcon.Leaf
            lower.contains("home") || lower.contains("apartment") || lower.contains("house") -> PantopusIcon.Home
            else -> PantopusIcon.Tag
        }
    }

    private fun categoryAccent(name: String): BusinessCategoryAccent {
        val lower = name.lowercase(Locale.US)
        return when {
            lower.contains("clean") -> BusinessCategoryAccent.Cleaning
            lower.contains("handy") || lower.contains("repair") || lower.contains("fix") ->
                BusinessCategoryAccent.Handyman
            lower.contains("pet") || lower.contains("dog") || lower.contains("cat") -> BusinessCategoryAccent.Pet
            else -> BusinessCategoryAccent.Business
        }
    }

    // MARK: About chips

    private fun buildAboutChips(profile: BusinessProfileDetailDto?): List<BusinessAboutChip> {
        val chips = mutableListOf<BusinessAboutChip>()
        profile?.employeeCount?.takeIf { it.isNotEmpty() }?.let {
            chips += BusinessAboutChip("team", "$it team members", PantopusIcon.Users)
        }
        profile?.foundedYear?.let {
            chips += BusinessAboutChip("since", "Since $it", PantopusIcon.CalendarCheck)
        }
        return chips
    }

    // MARK: Hours + open/closed

    /** The main location's hours: never another location's in their place. */
    private fun scopedHours(
        rows: List<BusinessHoursDto>,
        primaryLocationId: String?,
    ): List<BusinessHoursDto> = rows.filter { primaryLocationId == null || it.locationId == null || it.locationId == primaryLocationId }

    private class Opening(
        val status: BusinessOpenState?,
        val hours: List<BusinessHoursRow>,
        val holidays: List<BusinessHolidayRow>,
    )

    /** One place's week, its coming holidays, and whether it is open at [now], its own clock. */
    private fun openingOf(
        week: List<BusinessHoursDto>,
        special: List<BusinessSpecialHoursDto>,
        locationId: String?,
        openNow: Boolean?,
        now: LocalDateTime,
    ): Opening {
        val today = now.toLocalDate()
        val holidays = BusinessHolidayHours.upcoming(special, locationId, today)
        val state = computeOpenState(BusinessHolidayHours.inWeek(week, holidays, today), now)
        return Opening(
            status = BusinessHolidayHours.asServerSays(state, openNow),
            hours = buildHours(week, now.dayOfWeek.value % 7),
            holidays = BusinessHolidayHours.rows(holidays, today, ::formatTime),
        )
    }

    /** Where else the business is: each place as the public page gives it, with its own hours, holidays and clock. */
    private fun otherLocations(
        answer: BusinessPublicResponse?,
        mainId: String?,
        now: LocalDateTime?,
    ): List<BusinessOtherLocation> {
        if (answer == null || mainId == null) return emptyList()
        return places(answer.locations.filter { it.id != mainId }, answer.hours, answer.specialHours, now)
    }

    /** Where its services can be had by walking in, its main place too. */
    private fun walkInPlaces(
        answer: BusinessPublicResponse?,
        now: LocalDateTime?,
    ): List<BusinessOtherLocation> {
        val named = answer?.catalog.orEmpty().flatMap { it.ways.orEmpty() }.flatMap { it.locationIds.orEmpty() }.toSet()
        if (answer == null || named.isEmpty()) return emptyList()
        return places(answer.locations.filter { it.id in named }, answer.hours, answer.specialHours, now)
    }

    /** Each place as the public page gives it, with its own hours, holidays and clock. */
    fun places(
        locations: List<BusinessLocationDto>,
        hours: List<BusinessHoursDto>,
        specialHours: List<BusinessSpecialHoursDto>,
        now: LocalDateTime?,
    ): List<BusinessOtherLocation> =
        locations.mapNotNull { location ->
            val place = buildServiceArea(location, profile = null) ?: return@mapNotNull null
            val opening =
                openingOf(
                    week = hours.filter { it.locationId == location.id },
                    special = specialHours.filter { it.locationId == location.id },
                    locationId = location.id,
                    openNow = location.isOpenNow,
                    now = now ?: businessTime(location),
                )
            BusinessOtherLocation(
                id = location.id,
                name = location.label?.takeIf { it.isNotBlank() } ?: place.title,
                place = place,
                phoneNumber = location.phone?.takeIf { it.isNotBlank() },
                status = opening.status,
                hours = opening.hours,
                holidayHours = opening.holidays,
            )
        }

    /** One row a day, its hours in the order they open: lunch and dinner go under each other. */
    private fun buildHours(
        rows: List<BusinessHoursDto>,
        weekday: Int,
    ): List<BusinessHoursRow> =
        rows.groupBy { it.dayOfWeek.coerceIn(0, 6) }.toSortedMap().map { (day, stretches) ->
            val open = stretches.filter { it.isClosed != true }.sortedBy { minutes(it.openTime) ?: -1 }
            BusinessHoursRow(
                id = stretches.first().id ?: "${stretches.first().locationId.orEmpty()}-$day",
                dayLabel = fullDayName(day),
                timeLabel = if (open.isEmpty()) "Closed" else open.joinToString("\n", transform = ::stretchLabel),
                isClosed = open.isEmpty(),
                isToday = day == weekday,
            )
        }

    private fun stretchLabel(row: BusinessHoursDto): String {
        if (isAllDay(row)) return "Open 24 hours"
        val opens = minutes(row.openTime)
        val closes = minutes(row.closeTime)
        if (row.openTime == null || row.closeTime == null) return "—"
        val overnight = opens != null && closes != null && closes < opens
        return "${formatTime(row.openTime)} – ${formatTime(row.closeTime)}" + if (overnight) " (next day)" else ""
    }

    /** Pure, testable open/closed projection — `now` is injected. */
    fun computeOpenState(
        rows: List<BusinessHoursDto>,
        now: LocalDateTime,
    ): BusinessOpenState? {
        if (rows.isEmpty()) return null
        val weekday = now.dayOfWeek.value % 7
        val minutesNow = now.hour * 60 + now.minute
        val byDay = rows.groupBy { it.dayOfWeek.coerceIn(0, 6) }
        val today = byDay[weekday].orEmpty()

        if (today.any { isAllDay(it) }) {
            return BusinessOpenState(isOpen = true, statusLabel = "Open now", statusDetail = "Open 24 hours", chipLabel = "Open now")
        }
        // Overnight hours belong to the day the business opened, even when the
        // following day's own schedule is closed.
        val intervals = openIntervals(byDay[(weekday + 6) % 7].orEmpty(), dayOffset = -1) + openIntervals(today, dayOffset = 0)
        val closing = closingInterval(intervals, minutesNow)
        if (closing != null) {
            return BusinessOpenState(
                isOpen = true,
                statusLabel = "Open now",
                statusDetail = "Closes ${formatTime(closing.closeTime)}" + if (closing.end >= MINUTES_PER_DAY) " tomorrow" else "",
                chipLabel = "Open now",
            )
        }
        val laterToday = intervals.filter { it.start > minutesNow }.minByOrNull { it.start }
        if (laterToday != null) return closedState("today", laterToday.openTime, chipDay = "")

        return nextOpening(byDay, weekday) ?: BusinessOpenState(false, "Closed", "Hours vary", "Closed")
    }

    /**
     * One saved interval, in minutes from today's midnight: yesterday's start
     * below zero, and an overnight interval ends past 24 hours.
     */
    private data class OpenInterval(
        val start: Int,
        val end: Int,
        val openTime: String,
        val closeTime: String,
    )

    private fun openIntervals(
        rows: List<BusinessHoursDto>,
        dayOffset: Int,
    ): List<OpenInterval> =
        rows.filter { it.isClosed != true }.mapNotNull { row ->
            val openTime = row.openTime ?: return@mapNotNull null
            val closeTime = row.closeTime ?: return@mapNotNull null
            val open = minutes(openTime) ?: return@mapNotNull null
            val close = minutes(closeTime) ?: return@mapNotNull null
            OpenInterval(
                start = open + dayOffset * MINUTES_PER_DAY,
                end = (if (close < open) close + MINUTES_PER_DAY else close) + dayOffset * MINUTES_PER_DAY,
                openTime = openTime,
                closeTime = closeTime,
            )
        }

    /**
     * The interval the business next closes at, or null when none covers
     * [minute]. Intervals that overlap or touch count as one: 9–2 and 12–5
     * close at 5.
     */
    private fun closingInterval(
        intervals: List<OpenInterval>,
        minute: Int,
    ): OpenInterval? {
        var last = intervals.filter { it.start <= minute && minute < it.end }.maxByOrNull { it.end } ?: return null
        for (interval in intervals.sortedBy { it.start }) {
            if (interval.start <= last.end && interval.end > last.end) last = interval
        }
        return last
    }

    /** [chipDay]: the day in the short chip, with a space after it; nothing for today. */
    private fun closedState(
        whenLabel: String,
        time: String,
        chipDay: String = "$whenLabel ",
    ): BusinessOpenState =
        BusinessOpenState(
            isOpen = false,
            statusLabel = "Closed now",
            statusDetail = "Opens $whenLabel at ${formatTime(time)}",
            chipLabel = "Closed · opens $chipDay${formatTime(time)}",
        )

    private fun nextOpening(
        byDay: Map<Int, List<BusinessHoursDto>>,
        weekday: Int,
    ): BusinessOpenState? {
        for (offset in 1..7) {
            val day = (weekday + offset) % 7
            val open = earliestOpening(byDay[day].orEmpty())
            if (open != null) {
                val name = fullDayName(day)
                return if (offset == 1) closedState("tomorrow", open) else closedState(name, open, chipDay = "${name.take(DAY_LETTERS)} ")
            }
        }
        return null
    }

    private fun earliestOpening(rows: List<BusinessHoursDto>): String? =
        rows
            .filter { it.isClosed != true && minutes(it.openTime) != null }
            .minByOrNull { minutes(it.openTime) ?: Int.MAX_VALUE }
            ?.openTime

    /** 00:00–23:59, or a `24:00` close: "Open 24 hours", as on iOS. */
    private fun isAllDay(row: BusinessHoursDto): Boolean =
        row.isClosed != true && minutes(row.openTime) == 0 && (minutes(row.closeTime) ?: 0) >= LAST_MINUTE_OF_DAY

    private fun minutes(raw: String?): Int? {
        if (raw == null) return null
        val parts = raw.split(":")
        if (parts.size < 2) return null
        val hour = parts[0].toIntOrNull() ?: return null
        val minute = parts[1].toIntOrNull() ?: return null
        return hour * 60 + minute
    }

    /** "17:00" as people read it: "5 PM". */
    internal fun formatTime(raw: String): String {
        val parts = raw.split(":")
        if (parts.size < 2) return raw
        val hour = parts[0].toIntOrNull() ?: return raw
        val minute = parts[1].toIntOrNull() ?: return raw
        val suffix = if (hour in 12..23) "PM" else "AM"
        val normalised = if (hour % 12 == 0) 12 else hour % 12
        return if (minute == 0) "$normalised $suffix" else String.format(Locale.US, "%d:%02d %s", normalised, minute, suffix)
    }

    private fun fullDayName(index: Int): String {
        val names = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
        return names[index.coerceIn(0, 6)]
    }

    // MARK: Service area

    private fun buildServiceArea(
        location: BusinessLocationDto?,
        profile: BusinessProfileDetailDto?,
    ): BusinessServiceArea? {
        val serviceAreaText = profile?.serviceArea?.formattedLabel()
        if (location == null) {
            return serviceAreaText?.let {
                BusinessServiceArea("Service area", null, it, null, null)
            }
        }
        val cityState =
            listOfNotNull(
                location.city?.takeIf { it.isNotEmpty() },
                location.state?.takeIf { it.isNotEmpty() },
            ).joinToString(", ")
        val street = location.streetLine
        val title = cityState.ifEmpty { street ?: "Service area" }
        val detail = street.takeIf { cityState.isNotEmpty() }
        return BusinessServiceArea(
            title = title,
            detail = detail,
            serviceArea = serviceAreaText,
            latitude = location.location?.lat,
            longitude = location.location?.lng,
            isApproximate = location.isApproximateHome || street == null,
        )
    }

    private fun savedPlace(
        business: BusinessUserDetailDto,
        label: String,
        location: BusinessLocationDto?,
        serviceArea: BusinessServiceArea?,
        viewerIsOwner: Boolean,
    ): PendingSavePlace? {
        val latitude = serviceArea?.latitude ?: return null
        val longitude = serviceArea.longitude ?: return null
        if (viewerIsOwner) return null
        return PendingSavePlace(
            label = label,
            latitude = latitude,
            longitude = longitude,
            city = location?.city ?: business.city,
            state = location?.state ?: business.state,
            sourceId = business.id,
        )
    }

    // MARK: Services

    private fun buildService(
        item: BusinessCatalogItemDto,
        business: BusinessDetailResponse,
        walkInAt: Set<String>,
        booksHere: (BusinessCatalogBookingDto) -> Boolean,
    ): BusinessServiceRow {
        val booking = if (isCustomer(business)) booking(item, booksHere) else null
        return BusinessServiceRow(
            id = item.id,
            name = item.name,
            detail = item.description,
            priceLabel = priceLabel(item),
            unit = null,
            icon = PantopusIcon.Tag,
            quotable = canAskForQuote(business) && item.canAskQuote == true,
            booking = booking,
            ways = serviceWays(item.ways, booking, walkInAt),
            imageUrl = item.imageUrl,
        )
    }

    /** Nobody books or asks for a quote from a business they work for. */
    private fun isCustomer(business: BusinessDetailResponse): Boolean = business.access?.hasAccess != true

    private fun canAskForQuote(business: BusinessDetailResponse): Boolean = isCustomer(business) && business.canAskQuote == true

    /** Only a service the server says can be booked (`book_url`), and this app can book. */
    private fun booking(
        item: BusinessCatalogItemDto,
        booksHere: (BusinessCatalogBookingDto) -> Boolean,
    ): BusinessServiceBooking? {
        val booking = item.booking?.takeIf { !item.bookUrl.isNullOrBlank() && booksHere(it) } ?: return null
        val pageSlug = booking.pageSlug?.takeIf(String::isNotBlank) ?: return null
        val eventTypeSlug = booking.eventTypeSlug?.takeIf(String::isNotBlank) ?: return null
        return BusinessServiceBooking(pageSlug, eventTypeSlug, payText = booking.payText?.takeIf(String::isNotBlank))
    }

    private fun priceLabel(item: BusinessCatalogItemDto): String {
        val currency = item.currency?.uppercase(Locale.US) ?: "USD"
        val symbol = if (currency == "USD") "$" else ""
        val formatDollars: (Int) -> String = { cents ->
            val value = cents / 100.0
            if (value == value.toInt().toDouble()) {
                String.format(Locale.US, "%s%d", symbol, value.toInt())
            } else {
                String.format(Locale.US, "%s%.2f", symbol, value)
            }
        }
        val min = item.priceCents
        val max = item.priceMaxCents
        val unit = item.priceUnit?.takeIf(String::isNotBlank)?.let { "/$it" }.orEmpty()
        return when {
            min != null && max != null && max > min -> "${formatDollars(min)} – ${formatDollars(max)}$unit"
            min != null -> "${formatDollars(min)}$unit"
            item.kind == "donation" -> "Suggested"
            else -> "Contact"
        }
    }

    // MARK: Reviews

    private fun buildReviewSummary(
        business: BusinessUserDetailDto,
        reviewsResponse: PublicProfileDto?,
    ): BusinessReviewSummary? {
        val count = business.reviewCount ?: reviewsResponse?.reviewCount ?: 0
        if (count <= 0) return null
        val average = business.averageRating ?: reviewsResponse?.averageRating ?: 0.0
        // None of this page's reads carries per-star counts, and web's business page shows no bars, so neither do we.
        return BusinessReviewSummary(average = average, count = count, distribution = null)
    }

    /** A review as the reviews list's own read sends it ("See all"), drawn as the page draws its own. */
    fun buildReview(review: GigReviewDto): BusinessReviewCard =
        BusinessReviewCard(
            id = review.id,
            reviewerName = review.reviewerName?.takeIf { it.isNotBlank() } ?: "Anonymous",
            reviewerAvatarUrl = review.reviewerAvatar,
            rating = review.rating.coerceIn(0, 5),
            body = review.comment.orEmpty(),
            timestamp = relativeTimestamp(review.createdAt),
            ownerReply = review.ownerResponse?.takeIf { it.isNotBlank() },
            paidCustomer = review.paidCustomer == true,
            reportId = review.id,
            photos = photosOf(review.mediaUrls),
        )

    private fun buildReview(review: PublicProfileReview): BusinessReviewCard =
        BusinessReviewCard(
            id = review.id ?: UUID.randomUUID().toString(),
            reviewerName = review.reviewerName ?: "Anonymous",
            reviewerAvatarUrl = review.reviewerAvatar,
            rating = review.rating.coerceIn(0, 5),
            body = (review.comment ?: review.content).orEmpty(),
            timestamp = relativeTimestamp(review.createdAt),
            verified = false,
            ownerReply = review.ownerResponse?.takeIf { it.isNotBlank() },
            paidCustomer = review.paidCustomer == true,
            reportId = review.id,
            photos = photosOf(review.mediaUrls),
        )

    fun photosOf(mediaUrls: List<String>?): List<String> = mediaUrls.orEmpty().filter(::isPhoto)

    /**
     * A review can carry a video or a document as well (a PDF, a Word, Excel or text file); only its pictures are shown.
     * The server keeps each file's own ending in its address.
     */
    private fun isPhoto(url: String): Boolean {
        val ending = url.substringBefore('?').substringBefore('#').substringAfterLast('.')
        return ending.lowercase() in PHOTOS
    }

    /** The summary with each star's share and the paid customers, once their own read has them (Wave C). */
    fun withNumbers(
        summary: BusinessReviewSummary?,
        numbers: GigReviewsResponse?,
    ): BusinessReviewSummary? {
        if (summary == null || numbers == null) return summary
        val counts = STARS_DOWN.map { numbers.distribution?.get(it.toString()) ?: 0 }
        val total = counts.sum()
        return summary.copy(
            distribution = if (total > 0) counts.map { it.toDouble() / total } else summary.distribution,
            paidCustomers = numbers.paidCustomerCount ?: 0,
        )
    }

    /** The endings of the pictures the server takes (`ALLOWED_IMAGE_TYPES`, `backend/services/s3Service.js`). */
    private val PHOTOS = setOf("jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif")
    private val STARS_DOWN = 5 downTo 1

    private fun relativeTimestamp(iso: String?): String {
        if (iso.isNullOrEmpty()) return ""
        val instant =
            try {
                Instant.parse(iso)
            } catch (_: Throwable) {
                return ""
            }
        val seconds = Duration.between(instant, Instant.now()).seconds
        return when {
            seconds < 60 -> "Just now"
            seconds < 3_600 -> "${seconds / 60}m ago"
            seconds < 86_400 -> "${seconds / 3_600}h ago"
            seconds < 604_800 -> "${seconds / 86_400}d ago"
            else ->
                instant.atZone(ZoneId.systemDefault()).toLocalDate()
                    .format(DateTimeFormatter.ofPattern("MMM d, yyyy"))
        }
    }

    // MARK: Dock

    private fun buildDock(
        status: BusinessOpenState?,
        phoneNumber: String?,
    ): BusinessActionDock {
        val isClosed = status?.isOpen == false
        // The ghost "Book" isn't offered: a business that is booked online has Book as its main
        // button (`bookingPageSlug`). "Call" only when there is a number.
        val secondary = if (phoneNumber.isNullOrBlank()) null else BusinessActionDock.Secondary.Call
        val note = if (isClosed) "Closed now — messages answered when they reopen" else null
        return BusinessActionDock(secondary = secondary, note = note)
    }

    // MARK: Misc

    private fun normalizedWebsite(raw: String?): String? {
        if (raw.isNullOrEmpty()) return null
        return if (raw.startsWith("http://", true) || raw.startsWith("https://", true)) raw else "https://$raw"
    }
}
