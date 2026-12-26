@file:OptIn(ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.place

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homes.HomeTaskDto
import app.pantopus.android.data.api.models.place.AirQualityCategory
import app.pantopus.android.data.api.models.place.BallotGovernments
import app.pantopus.android.data.api.models.place.BenchmarkComparison
import app.pantopus.android.data.api.models.place.ExemptionFilingStatus
import app.pantopus.android.data.api.models.place.PlaceGroup
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionAccess
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.plans.PlanFormat
import app.pantopus.android.ui.guidance.GuidanceFlags
import app.pantopus.android.ui.guidance.LocalGuidance
import app.pantopus.android.ui.screens.ballot.BallotPlacement
import app.pantopus.android.ui.screens.ballot.BallotSeasonBlock
import app.pantopus.android.ui.screens.place.components.PlaceEvidenceLine
import app.pantopus.android.ui.screens.place.components.PlaceGlanceGroupRow
import app.pantopus.android.ui.screens.place.components.PlaceGlanceHeading
import app.pantopus.android.ui.screens.place.components.PlaceGlanceOpen
import app.pantopus.android.ui.screens.place.components.PlaceGlanceOpenLink
import app.pantopus.android.ui.screens.place.components.PlaceHairline
import app.pantopus.android.ui.screens.place.components.PlaceHeroCard
import app.pantopus.android.ui.screens.place.components.PlaceLockedCard
import app.pantopus.android.ui.screens.place.components.PlaceNextStepLine
import app.pantopus.android.ui.screens.place.components.PlaceSystemsTimeline
import app.pantopus.android.ui.screens.place.components.WorthItem
import app.pantopus.android.ui.screens.place.components.placeGuidanceStep
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.isLive
import app.pantopus.android.ui.screens.place.detail.section
import app.pantopus.android.ui.screens.place.messaging.PlaceMessagesActionRow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

/** "Worth a look" shows at most three items (TPR brief 6.5). */
private const val WORTH_MAX = 3

/** A group's summary names its first two topics, then how many more there are. */
private const val SUMMARY_TOPICS = 2

/** Above this many unavailable sections the glance says once that some information isn't available yet. */
private const val UNAVAILABLE_NOTE_FROM = 3

/** "2026-11-03": the day part of a server date. */
private const val ISO_DAY_LENGTH = 10

/** The seven groups of "Your home at a glance" (TPR brief 6.6), in order, with the existing page each opens. */
internal enum class GlanceGroup(
    val key: String,
    val title: String,
    val icon: PantopusIcon,
    val page: PlaceDetailGroup,
) {
    TODAY("today", "Today at this address", PantopusIcon.CloudSun, PlaceDetailGroup.TODAY),
    HOME("home", "Home and systems", PantopusIcon.Home, PlaceDetailGroup.YOUR_HOME),
    RISK("risk", "Risk and environment", PantopusIcon.ShieldAlert, PlaceDetailGroup.RISK),
    BLOCK("block", "Your block", PantopusIcon.Users, PlaceDetailGroup.BLOCK),
    COSTS("costs", "Home costs", PantopusIcon.Receipt, PlaceDetailGroup.MONEY),
    CIVIC("civic", "Civic", PantopusIcon.Landmark, PlaceDetailGroup.CIVIC),
    IDENTITY("identity", "Identity and access", PantopusIcon.IdCard, PlaceDetailGroup.IDENTITY),
    ;

    companion object {
        fun of(group: PlaceGroup): GlanceGroup? =
            when (group) {
                PlaceGroup.TODAY -> TODAY
                PlaceGroup.YOUR_HOME -> HOME
                PlaceGroup.RISK_READINESS, PlaceGroup.HEALTH_ENVIRONMENT -> RISK
                PlaceGroup.YOUR_BLOCK -> BLOCK
                PlaceGroup.MONEY_SIGNALS -> COSTS
                PlaceGroup.CIVIC -> CIVIC
                PlaceGroup.IDENTITY -> IDENTITY
                PlaceGroup.UNKNOWN -> null
            }
    }
}

/** "Set your pickup day": this Home's Today with the pickup editor open; null where the screen has no way there. */
internal val LocalSetPickupDay = staticCompositionLocalOf<(() -> Unit)?> { null }

/** What the glance needs beyond the Place itself: who is looking, the dashboard's actions, and the ballot. */
@Suppress("LongParameterList")
internal class GlanceActions(
    val claimInReview: Boolean,
    val showsVerify: Boolean,
    val onOpenDetail: (PlaceDetailGroup) -> Unit,
    val onOpenPulse: () -> Unit,
    val onVerify: (() -> Unit)?,
    val onRetry: (() -> Unit)?,
    val onOpenPrivacyMirror: () -> Unit,
    val onOpenGovernments: (BallotGovernments) -> Unit,
    val ballotRequester: BringIntoViewRequester,
    /** Today's radon question, when it is this person's next step here (Lead & radon); null shows none. */
    val onOpenRadon: (() -> Unit)? = null,
)

/**
 * "Your home at a glance" (TPR brief 6.6): the seven folded groups on one light surface, each with a one-line summary
 * from real values; open, a group shows its existing rows (each still opening its page, locked rows with their reason
 * and button) and "Open <page>". Unknown groups from a newer server keep their own row with the server's label.
 */
@Composable
@Suppress("LongMethod", "CyclomaticComplexMethod")
internal fun PlaceGlanceSection(
    intel: PlaceIntelligence,
    open: PlaceGlanceOpen,
    actions: GlanceActions,
    modifier: Modifier = Modifier,
) {
    val zone = intel.homeZone
    val serverGroups = BallotPlacement.groups(intel)
    val sectionsByGlance = GlanceGroup.entries.associateWith { g -> serverGroups.filter { GlanceGroup.of(it.groupId) == g } }
    val unknown = serverGroups.filter { GlanceGroup.of(it.groupId) == null && it.sections.isNotEmpty() }
    val ballot = BallotPlacement.ballot(intel)
    val unavailable =
        serverGroups.flatMap { it.sections }.count { it.status == PlaceSectionStatus.UNAVAILABLE || it.status == PlaceSectionStatus.ERROR }
    val shown =
        GlanceGroup.entries.filter { g ->
            when (g) {
                GlanceGroup.TODAY -> true
                GlanceGroup.CIVIC -> ballot != null || sectionsByGlance.getValue(g).any { it.sections.isNotEmpty() }
                GlanceGroup.IDENTITY -> !actions.claimInReview || sectionsByGlance.getValue(g).any { it.sections.isNotEmpty() }
                else -> sectionsByGlance.getValue(g).any { it.sections.isNotEmpty() }
            }
        }
    val guidance = LocalGuidance.current
    Column(modifier = modifier.fillMaxWidth().testTag("place.glance")) {
        PlaceGlanceHeading(Modifier.padding(bottom = 8.dp))
        if (unavailable >= UNAVAILABLE_NOTE_FROM) {
            Text(
                "Some information isn't available for this address yet.",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(start = 2.dp, bottom = 8.dp).testTag("place.glance.coverage"),
            )
        }
        Column(modifier = Modifier.fillMaxWidth().placeSurface()) {
            shown.forEachIndexed { index, group ->
                if (index > 0) PlaceHairline()
                val sections = sectionsByGlance.getValue(group).flatMap { it.sections }
                PlaceGlanceGroupRow(
                    icon = group.icon,
                    title = group.title,
                    summary =
                        remember(intel, group, actions.claimInReview, actions.showsVerify, actions.onVerify != null) {
                            glanceSummary(group, intel, sections, zone, actions)
                        },
                    open = group.key in open.groups,
                    onToggle = {
                        // Opening a row: the guidance pointer "See more" (card 12) has nothing left to show.
                        if (group.key !in open.groups) guidance?.note(GuidanceFlags.PLACE_ROW_OPENED)
                        open.toggle(group.key)
                    },
                    testTag = "place.glance.${group.key}",
                    guidancePlus = index == 0,
                ) {
                    GlanceGroupBody(group, intel, sections, zone, actions)
                }
            }
            unknown.forEach { block ->
                PlaceHairline()
                val key = "server.${block.group}"
                PlaceGlanceGroupRow(
                    icon = PantopusIcon.LayoutGrid,
                    title = block.label,
                    summary = remember(intel, key) { topicsSummary(block.sections, zone) },
                    open = key in open.groups,
                    onToggle = { open.toggle(key) },
                    testTag = "place.glance.$key",
                ) {
                    SectionRows(block.sections, onOpen = null, actions = actions, intel = intel, zone = zone, evidence = false)
                }
            }
        }
    }
}

@Composable
@Suppress("LongMethod")
private fun GlanceGroupBody(
    group: GlanceGroup,
    intel: PlaceIntelligence,
    sections: List<PlaceSectionEnvelope>,
    zone: ZoneId?,
    actions: GlanceActions,
) {
    val openPage = { actions.onOpenDetail(group.page) }
    if (group == GlanceGroup.TODAY) {
        // Today's Pulse, as on the dashboard before: chip, headline and nudge; a claim's opens this address's Today.
        val pulse = PlacePresentation.derivePulse(intel)
        PlaceHeroCard(
            variant = pulse.variant,
            chip = pulse.chip,
            heroIcon = pulse.heroIcon,
            headline = pulse.title,
            nudgeIcon = pulse.nudgeIcon,
            nudgeText = pulse.nudgeText.orEmpty(),
            onTap = if (actions.claimInReview) openPage else actions.onOpenPulse,
        )
        if (!actions.claimInReview) {
            PlaceGlanceOpenLink("See everything today", actions.onOpenPulse, Modifier.testTag("place.glance.openPulse"))
        }
        PlaceHairline()
    }
    SectionRows(sections, onOpen = openPage, actions = actions, intel = intel, zone = zone, evidence = group == GlanceGroup.RISK)
    if (group == GlanceGroup.HOME) {
        intel.section(PlaceSectionId.HOME_SYSTEMS)?.takeIf { it.isLive() }?.homeSystems?.systems?.takeIf { it.isNotEmpty() }?.let {
            PlaceHairline()
            PlaceSystemsTimeline(it, compact = true, modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp))
        }
    }
    if (group == GlanceGroup.CIVIC) {
        BallotPlacement.ballot(intel)?.let { placed ->
            if (sections.isNotEmpty()) PlaceHairline()
            Column(modifier = Modifier.bringIntoViewRequester(actions.ballotRequester).padding(16.dp).testTag("place.glance.ballot")) {
                BallotSeasonBlock(
                    placed = placed,
                    onOpenGovernments = placed.card.governments?.let { governments -> { actions.onOpenGovernments(governments) } },
                )
            }
        }
    }
    if (group == GlanceGroup.IDENTITY) IdentityRows(intel, sections.isNotEmpty(), actions)
    PlaceHairline()
    PlaceGlanceOpenLink("Open ${group.page.title}", openPage, Modifier.testTag("place.glance.${group.key}.open"))
}

/** A group's section rows, flat on its surface; Risk and environment adds each reading's area and evidence. */
@Composable
private fun SectionRows(
    sections: List<PlaceSectionEnvelope>,
    onOpen: (() -> Unit)?,
    actions: GlanceActions,
    intel: PlaceIntelligence,
    zone: ZoneId?,
    evidence: Boolean,
) {
    // The same verify handler the rows had before (none for a claim in review or a claimed home that can't verify).
    val onVerify = actions.onVerify
    val setPickupDay = LocalSetPickupDay.current.takeUnless { actions.claimInReview }
    sections.forEachIndexed { index, env ->
        if (index > 0) PlaceHairline()
        Column {
            PlaceSectionView(
                env = env,
                // The row that says "Set your pickup day" opens the place to set it, not the top of Today.
                onOpen = setPickupDay?.takeIf { env.addressCalendar?.let { it.needsPickupDay && it.next == null } == true } ?: onOpen,
                onVerify = onVerify,
                onClaim = onVerify,
                onRetry = actions.onRetry,
                verifiesFirst = intel.verifiesFirst,
            )
            if (evidence) {
                val next = nextStep(env, actions)
                PlaceEvidenceLine(env, zone, Modifier.padding(start = 66.dp, end = 16.dp, bottom = if (next == null) 12.dp else 4.dp))
                next?.let { (text, onClick) ->
                    PlaceNextStepLine(
                        text = text,
                        onClick = onClick,
                        tag = "place.evidence.${env.id}.next",
                        modifier = Modifier.padding(start = 66.dp, end = 16.dp, bottom = if (onClick == null) 12.dp else 4.dp),
                    )
                }
            }
        }
    }
}

/**
 * A risk topic's next step, where the app already has one (as on iPhone): heat and cold's own guidance, and Today's
 * radon question when [GlanceActions.onOpenRadon] offers it. Every other topic has none.
 */
private fun nextStep(
    env: PlaceSectionEnvelope,
    actions: GlanceActions,
): Pair<String, (() -> Unit)?>? =
    when (env.sectionId) {
        PlaceSectionId.HEAT_COLD -> placeGuidanceStep(env)?.let { it to null }
        PlaceSectionId.LEAD_RADON ->
            actions.onOpenRadon
                ?.takeIf { env.isGlanceLive() && env.leadRadon?.radonZone in 1..3 }
                ?.let { "Add radon test information" to it }
        else -> null
    }

/** Letters and passes prove where someone lives: the server gives a guest or service provider none. */
private fun offersLetters(
    intel: PlaceIntelligence,
    actions: GlanceActions,
): Boolean = !actions.claimInReview && intel.viewer?.role != "nonresident"

/** Residency letters and passes, the locked-until-verified items, and what neighbors see (not for a claim). */
@Composable
private fun IdentityRows(
    intel: PlaceIntelligence,
    afterSections: Boolean,
    actions: GlanceActions,
) {
    if (actions.claimInReview) return
    val letters = offersLetters(intel, actions)
    if (letters) {
        if (afterSections) PlaceHairline()
        PlaceMessagesActionRow(
            icon = PantopusIcon.IdCard,
            title = "Residency letters & passes",
            subtitle = "Prove where you live, on your terms.",
            onTap = { actions.onOpenDetail(PlaceDetailGroup.IDENTITY) },
            modifier = Modifier.testTag("place.identityEntry"),
        )
    }
    val verify = actions.onVerify.takeIf { actions.showsVerify }
    if (verify != null) PlaceVerifyLockedItems(verify)
    if (afterSections || letters || verify != null) PlaceHairline()
    PlaceMessagesActionRow(
        icon = PantopusIcon.Eye,
        title = "What others see",
        subtitle = "Preview this address as others see it.",
        onTap = actions.onOpenPrivacyMirror,
        modifier = Modifier.testTag("place.glance.privacyMirror"),
    )
}

/** "Locked until you verify": each item with its reason and "Verify address". */
@Composable
private fun PlaceVerifyLockedItems(onVerify: () -> Unit) {
    PlaceHairline()
    Text(
        "Locked until you verify",
        fontSize = 12.5.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(start = 16.dp, top = 12.dp),
    )
    PlacePresentation.verifyLockedItems.forEach { item ->
        PlaceLockedCard(title = item.title, reason = item.reason, cta = "Verify address", icon = item.icon, onTap = onVerify)
    }
}

/**
 * One line from real values for each group: the same rules and words as iPhone's `PlaceGlanceSummary`. A group with
 * nothing to read says why: a lock's own reason, else that it isn't available yet.
 */
private fun glanceSummary(
    group: GlanceGroup,
    intel: PlaceIntelligence,
    sections: List<PlaceSectionEnvelope>,
    zone: ZoneId?,
    actions: GlanceActions,
): String? {
    val read =
        when (group) {
            GlanceGroup.TODAY -> todaySummary(sections)
            GlanceGroup.HOME -> homeSummary(sections)
            GlanceGroup.RISK -> topicsSummary(sections, zone, chipsFirst = true)
            // From every section: the election row leaves Civic's list while the ballot card shows.
            GlanceGroup.CIVIC -> civicSummary(intel.groups.flatMap { it.sections })
            // What the group holds for this viewer (`IdentityRows`).
            GlanceGroup.IDENTITY ->
                listOfNotNull(
                    topicsSummary(sections, zone),
                    "Residency letters & passes".takeIf { offersLetters(intel, actions) },
                    "locked until you verify".takeIf { !actions.claimInReview && actions.showsVerify && actions.onVerify != null },
                    "what others see".takeUnless { actions.claimInReview },
                ).joinToString(" · ").ifEmpty { null }
            GlanceGroup.BLOCK, GlanceGroup.COSTS -> topicsSummary(sections, zone)
        }
    return read?.replaceFirstChar { it.uppercase(Locale.US) }
        ?: sections.firstOrNull { it.access == PlaceSectionAccess.LOCKED }?.let { PlacePresentation.lockReason(it).removeSuffix(".") }
        ?: "Not available for this address yet".takeIf { sections.isNotEmpty() }
}

/** "37° fog · air 60 moderate · no active weather alerts" (or "1 weather alert", "weather alerts unavailable"). */
private fun todaySummary(sections: List<PlaceSectionEnvelope>): String? {
    val weather =
        sections.live(PlaceSectionId.WEATHER)?.weather?.let { "${it.currentTempF.roundToInt()}° ${it.conditionLabel.lowercase(Locale.US)}" }
    val air =
        sections.live(PlaceSectionId.AIR_QUALITY)?.airQuality
            ?.takeIf { it.category != AirQualityCategory.UNKNOWN }
            ?.let { "air ${it.index} ${it.categoryLabel.lowercase(Locale.US)}" }
    val alerts =
        sections.firstOrNull { it.sectionId == PlaceSectionId.ALERTS && it.access != PlaceSectionAccess.LOCKED }?.let {
            val active = sections.live(PlaceSectionId.ALERTS)?.alerts?.active
            when (active?.size) {
                null -> "weather alerts unavailable"
                0 -> "no active weather alerts"
                1 -> "1 weather alert"
                else -> "${active.size} weather alerts"
            }
        }
    return listOfNotNull(weather, air, alerts).joinToString(" · ").ifEmpty { null }
}

/** "Built 2011 · 2,858 sq ft · 2 beyond typical range" (or nearing it, install years unknown, or all within). */
private fun homeSummary(sections: List<PlaceSectionEnvelope>): String? {
    val home = sections.live(PlaceSectionId.YOUR_HOME)?.yourHome
    val systems = sections.live(PlaceSectionId.HOME_SYSTEMS)?.homeSystems?.systems.orEmpty()
    val beyond = systems.count { it.status == "past_expected" }
    val nearing = systems.count { it.status == "aging" }
    val unknown = systems.count { it.installedYear == null }
    val systemsLine =
        when {
            systems.isEmpty() -> null
            beyond > 0 -> "$beyond beyond typical range"
            nearing > 0 -> "$nearing nearing typical range"
            unknown > 0 -> if (unknown == 1) "1 install year unknown" else "$unknown install years unknown"
            else -> "systems within typical ranges"
        }
    return listOfNotNull(
        home?.yearBuilt?.let { "Built $it" },
        home?.sqft?.let { "${PlacePresentation.grouped(it)} sq ft" },
        systemsLine,
    ).joinToString(" · ").ifEmpty { null }
}

/**
 * "Flood: Minimal risk · Earthquake: Design category D · 5 more topics": the first two topics with a reading and how
 * many more there are. With [chipsFirst] (Risk and environment) a short classification leads; otherwise the rows' order.
 */
private fun topicsSummary(
    sections: List<PlaceSectionEnvelope>,
    zone: ZoneId?,
    chipsFirst: Boolean = false,
): String? {
    val read =
        sections.mapNotNull { env ->
            glanceShortResult(env, zone)?.let { (text, chip) -> chip to "${PlacePresentation.config(env.sectionId).title}: $text" }
        }
    val ordered = if (chipsFirst) read.filter { it.first } + read.filterNot { it.first } else read
    val named = ordered.take(SUMMARY_TOPICS).map { it.second }
    if (named.isEmpty()) return null
    val more = sections.size - named.size
    return (named + listOfNotNull(more.takeIf { it > 0 }?.let { if (it == 1) "1 more topic" else "$it more topics" })).joinToString(" · ")
}

/** "6 voting districts · election Nov 3". */
private fun civicSummary(sections: List<PlaceSectionEnvelope>): String? {
    val districts = sections.live(PlaceSectionId.CIVIC_DISTRICTS)?.civicDistricts?.districts.orEmpty()
    val election =
        sections.firstOrNull { it.sectionId == PlaceSectionId.CIVIC_ELECTION && it.status == PlaceSectionStatus.READY }?.civicElection
            ?.takeIf { it.daysUntil >= 0 }
            ?.let { runCatching { LocalDate.parse(it.date.take(ISO_DAY_LENGTH)) }.getOrNull() }
    return listOfNotNull(
        districts.takeIf { it.isNotEmpty() }?.let { if (it.size == 1) "1 voting district" else "${it.size} voting districts" },
        election?.let { "election ${it.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))}" },
    ).joinToString(" · ").ifEmpty { null }
}

/** A reading this viewer can see now: not locked, and ready, stale or partial. */
internal fun PlaceSectionEnvelope.isGlanceLive(): Boolean =
    access != PlaceSectionAccess.LOCKED &&
        (status == PlaceSectionStatus.READY || status == PlaceSectionStatus.STALE || status == PlaceSectionStatus.PARTIAL)

private fun List<PlaceSectionEnvelope>.live(id: PlaceSectionId): PlaceSectionEnvelope? =
    firstOrNull { it.sectionId == id && it.isGlanceLive() }

/** A topic's own result, short: the block's activity, the chip (true), else the value's first clause. */
private fun glanceShortResult(
    env: PlaceSectionEnvelope,
    zone: ZoneId?,
): Pair<String, Boolean>? {
    if (!env.isGlanceLive()) return null
    val reading = PlacePresentation.reading(env, zone)
    val chip = reading.chip?.text?.takeIf { it.isNotEmpty() }
    return when {
        env.blockDensity != null -> env.blockDensity?.label?.let { it to false }
        chip != null -> chip to true
        else -> reading.value?.let(::firstClause)?.takeIf { it.isNotEmpty() }?.let { it.removeSuffix(".") to false }
    }
}

/** A long server sentence cut at its first full stop or dash. */
private fun firstClause(text: String): String {
    val cut = listOf(". ", " — ", "; ").mapNotNull { stop -> text.indexOf(stop).takeIf { it >= 0 } }.minOrNull()
    return cut?.let { text.substring(0, it) } ?: text
}

/**
 * "Worth a look" (TPR brief 6.5), most consequential first: [changes] (since the last visit), systems beyond or nearing a
 * typical range, household tasks overdue or due today that this viewer can read, a homestead exemption the county
 * record doesn't show, a bill above similar homes. At most three; empty when nothing applies.
 */
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
internal fun placeWorthItems(
    intel: PlaceIntelligence,
    tasks: List<HomeTaskDto>,
    changes: List<WorthItem>,
    onOpenDetail: (PlaceDetailGroup) -> Unit,
    onOpenTask: ((String) -> Unit)?,
    onOpenTasks: (() -> Unit)?,
): List<WorthItem> {
    val zone = intel.homeZone ?: ZoneId.systemDefault()
    val items = changes.toMutableList()
    intel.section(PlaceSectionId.HOME_SYSTEMS)?.takeIf { it.isLive() }?.homeSystems?.systems?.let { systems ->
        val beyond = systems.filter { it.status == "past_expected" }
        val nearing = systems.filter { it.status == "aging" }
        val title =
            when {
                beyond.size > 1 -> "${beyond.size} systems beyond their typical range"
                beyond.size == 1 -> "${beyond.first().label} is beyond its typical range"
                nearing.size > 1 -> "${nearing.size} systems nearing their typical range"
                nearing.size == 1 -> "${nearing.first().label} is nearing its typical range"
                else -> null
            }
        title?.let {
            items +=
                WorthItem(
                    key = "systems",
                    title = it,
                    detail = "Age isn't condition. See install years, how each is known and service dates.",
                    icon = PantopusIcon.Wrench,
                    onOpen = { onOpenDetail(PlaceDetailGroup.YOUR_HOME) },
                )
        }
    }
    val today = LocalDate.now(zone)
    val open = tasks.filter { it.status.lowercase(Locale.US) in setOf("open", "in_progress") }
    val dated = open.mapNotNull { task -> PlanFormat.instant(task.dueAt)?.atZone(zone)?.let { task to it } }
    val overdue = dated.filter { (_, due) -> due.toLocalDate() < today }.sortedBy { it.second }
    val dueToday = dated.filter { (_, due) -> due.toLocalDate() == today }.sortedBy { it.second }
    // One task opens itself; several open Tasks, as on iPhone ("Overdue: Smoke alarms", "3 overdue household tasks").
    when {
        overdue.size > 1 ->
            items +=
                WorthItem(
                    key = "tasks.overdue",
                    title = "${overdue.size} overdue household tasks",
                    detail = taskTitles(overdue.map { it.first }),
                    icon = PantopusIcon.ListChecks,
                    onOpen = onOpenTasks,
                )
        overdue.size == 1 -> {
            val (task, due) = overdue.first()
            items +=
                WorthItem(
                    key = "task.${task.id}",
                    title = prefixedTitle("Overdue: ", task.title),
                    detail = "Was due ${due.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US))} · household task",
                    icon = PantopusIcon.ListChecks,
                    onOpen = onOpenTask?.let { open -> { open(task.id) } },
                )
        }
    }
    when {
        dueToday.size > 1 ->
            items +=
                WorthItem(
                    key = "tasks.today",
                    title = "${dueToday.size} household tasks due today",
                    detail = taskTitles(dueToday.map { it.first }),
                    icon = PantopusIcon.ListChecks,
                    onOpen = onOpenTasks,
                )
        dueToday.size == 1 -> {
            val (task, due) = dueToday.first()
            val clock = due.format(DateTimeFormatter.ofPattern(if (due.minute == 0) "h a" else "h:mm a", Locale.US))
            items +=
                WorthItem(
                    key = "task.${task.id}",
                    title = prefixedTitle("Due today: ", task.title),
                    detail = "Due $clock · household task",
                    icon = PantopusIcon.ListChecks,
                    onOpen = onOpenTask?.let { open -> { open(task.id) } },
                )
        }
    }
    intel.section(PlaceSectionId.EXEMPTION_CHECK)?.takeIf { it.isLive() }?.exemptionCheck
        ?.takeIf { it.filingStatus == ExemptionFilingStatus.NONE_ON_FILE }
        ?.let {
            items +=
                WorthItem(
                    key = "exemption",
                    title = "No homestead exemption on file",
                    detail = "The county record shows none. Worth checking whether this home qualifies.",
                    icon = PantopusIcon.Receipt,
                    onOpen = { onOpenDetail(PlaceDetailGroup.MONEY) },
                )
        }
    intel.section(PlaceSectionId.BILL_BENCHMARK)?.takeIf { it.isLive() }
        ?.takeIf { it.billBenchmark?.comparison == BenchmarkComparison.HIGHER }
        ?.let { env ->
            val reading = PlacePresentation.reading(env, intel.homeZone)
            items +=
                WorthItem(
                    key = "bill",
                    title = reading.value ?: "Your bill is above similar homes",
                    detail = "Worth a look: see how it compares.",
                    icon = PantopusIcon.Receipt,
                    onOpen = { onOpenDetail(PlaceDetailGroup.MONEY) },
                )
        }
    return items.distinctBy { it.key }.take(WORTH_MAX)
}

/** A title that already says it ("Overdue: …") isn't prefixed twice. */
private fun prefixedTitle(
    prefix: String,
    title: String,
): String = if (title.startsWith(prefix, ignoreCase = true)) title else prefix + title

/** "Smoke alarms, Furnace filter and more": the first two titles. */
private fun taskTitles(tasks: List<HomeTaskDto>): String {
    val titles = tasks.take(2).joinToString(", ") { it.title }
    return if (tasks.size > 2) "$titles and more" else titles
}
