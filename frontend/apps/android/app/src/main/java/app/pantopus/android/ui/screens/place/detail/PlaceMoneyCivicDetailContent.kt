package app.pantopus.android.ui.screens.place.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.place.AssessmentStance
import app.pantopus.android.data.api.models.place.BallotGovernments
import app.pantopus.android.data.api.models.place.BallotPhase
import app.pantopus.android.data.api.models.place.BenchmarkComparison
import app.pantopus.android.data.api.models.place.CivicLevel
import app.pantopus.android.data.api.models.place.ExemptionFilingStatus
import app.pantopus.android.data.api.models.place.PlaceAssessmentSignal
import app.pantopus.android.data.api.models.place.PlaceBillBenchmarkData
import app.pantopus.android.data.api.models.place.PlaceCivicDistrict
import app.pantopus.android.data.api.models.place.PlaceCivicElectionData
import app.pantopus.android.data.api.models.place.PlaceCivicRepresentative
import app.pantopus.android.data.api.models.place.PlaceExemptionCheckData
import app.pantopus.android.data.api.models.place.PlaceIncentive
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceRentBandData
import app.pantopus.android.data.api.models.place.PlaceSectionAccess
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.data.api.models.place.RecordWatch
import app.pantopus.android.data.api.models.place.RecordWatchEvaluation
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.ballot.BallotGovernmentsSheet
import app.pantopus.android.ui.screens.ballot.BallotLinksWell
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.place.components.PlaceChevron
import app.pantopus.android.ui.screens.place.components.PlaceChip
import app.pantopus.android.ui.screens.place.components.PlaceChipModel
import app.pantopus.android.ui.screens.place.components.PlaceChipTone
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceLockedCard
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.screens.place.otherMoneyCards
import app.pantopus.android.ui.screens.place.ownerTools
import app.pantopus.android.ui.screens.place.propertyTaxCheck
import app.pantopus.android.ui.screens.place.taxappeal.TaxAppealButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// ─── Money signals (C7) ──────────────────────────────────────

@Composable
fun PlaceMoneyDetailContent(
    intel: PlaceIntelligence,
    viewModel: PlaceDetailViewModel,
) {
    intel.section(PlaceSectionId.BILL_BENCHMARK)?.let { env ->
        PlaceDetailSectionLabel("Bill benchmark")
        val data = env.billBenchmark
        if (data != null && env.isLive()) BillBenchmarkCard(data) else PlaceDetailFallbackCard(env)
        SourceNoteUnlessLocked(env, "Your utility · peer comparison")
    }
    intel.section(PlaceSectionId.INCENTIVES)?.let { env ->
        PlaceDetailSectionLabel("Incentives")
        val data = env.incentives
        if (data != null && data.programs.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { data.programs.forEach { IncentiveRow(it) } }
            Text(
                "Eligibility is an estimate — verify with each provider.",
                fontSize = 12.sp,
                color = PantopusColors.appTextMuted,
                modifier = Modifier.padding(top = 8.dp),
            )
        } else {
            PlaceDetailFallbackCard(env)
        }
        PlaceSourceNote("DSIRE database")
    }
    intel.section(PlaceSectionId.RENT_BAND)?.let { env ->
        PlaceDetailSectionLabel("Rent band")
        val data = env.rentBand
        if (data != null && env.isLive()) RentBandCard(data) else PlaceDetailFallbackCard(env)
        // The "county-wide estimate" qualifier is part of the SOURCE the
        // serializer emits, not a client-side flourish — render the
        // server's value verbatim so the two never drift apart.
        PlaceSourceNote(env.source.orEmpty().ifEmpty { "HUD Fair Market Rents · county-wide estimate" })
    }
    // Real Rent sits directly under the HUD band on purpose: the county
    // estimate first, then what neighbors who proved they live here
    // actually pay. The two must read as different claims, never one.
    intel.section(PlaceSectionId.REAL_RENT)?.let { env ->
        PlaceDetailSectionLabel("Real rent on your block")
        PlaceRealRentSection(env, viewModel)
        PlaceSourceNote(env.source.orEmpty().ifEmpty { "Pantopus · verified residents on your block" })
    }
    intel.section(PlaceSectionId.EXEMPTION_CHECK)?.let { env ->
        PlaceDetailSectionLabel("Property-tax exemption")
        val data = env.exemptionCheck?.takeIf { env.isLive() || env.exemptionNotChecked }
        if (data != null) ExemptionCheckCard(data, reason = env.unavailableReason) else PlaceDetailFallbackCard(env)
        // not_checked links its state's page inside the card instead.
        if (!env.exemptionNotChecked) SourceNoteUnlessLocked(env, env.countyRecordSource)
    }
    // Rate watch, deed alerts and the property-tax check are the owner's, like the exemption check.
    if (intel.ownerTools) OwnerTools(intel, viewModel)
    PlaceOtherMoneyCards(intel.otherMoneyCards)
}

/** A provider note under a section, left off a locked card (as on the web). */
@Composable
private fun SourceNoteUnlessLocked(
    env: PlaceSectionEnvelope,
    name: String,
) {
    if (env.access != PlaceSectionAccess.LOCKED) PlaceSourceNote(name)
}

@Composable
private fun OwnerTools(
    intel: PlaceIntelligence,
    viewModel: PlaceDetailViewModel,
) {
    PlaceDetailSectionLabel("Rate watch")
    // Verified by a fast check: only a proven resident can watch a home, so the page offers the way to that proof.
    val neededProof = LocalPlaceDetailNeededProof.current
    if (intel.tier == PlaceTier.T4 && neededProof != null) {
        PlaceNeededProofCard("Rate watch", PantopusIcon.TrendingDown, neededProof)
    } else if (intel.tier == PlaceTier.T4) {
        LaunchedEffect(Unit) { viewModel.loadRateWatch() }
        RateWatchSection(viewModel)
    } else {
        PlaceLockedCard(
            title = "Rate watch",
            reason =
                if (intel.nonResidentViewer) {
                    "Only this home's verified resident can watch its market against the month the loan was recorded."
                } else {
                    "Verify your address to watch the market against the month your loan was " +
                        "recorded — only the proven resident can watch a home."
                },
            cta = "Verify address",
            icon = PantopusIcon.TrendingDown,
            onTap = LocalPlaceDetailVerify.current,
        )
    }
    PlaceSourceNote("Freddie Mac Primary Mortgage Market Survey", "weekly")
    Spacer(modifier = Modifier.height(Spacing.s3))
    PlaceComingSoonRow(PantopusIcon.Landmark, "Deed & lien alerts", "Know within days if anyone records against your home")

    PlaceDetailSectionLabel("Property tax")
    val taxCheck = intel.propertyTaxCheck
    if (taxCheck != null) {
        PlaceMoneyCheckCard(taxCheck)
        taxCheck.source?.let { PlaceSourceNote(it) }
    } else {
        PlaceHowAppealsWork()
    }
    LocalPlaceDetailTaxAppeal.current?.let { open ->
        TaxAppealButton(onClick = open, modifier = Modifier.padding(top = Spacing.s3))
    }
}

// ── Rate watch (Wave 2b) — Home Record Watch's free half ─────
// One user-entered fact (the loan-recorded month) held against
// Freddie Mac's weekly PMMS average. Averages and deltas only — the
// copy never says "refinance". Parity: iOS RateWatchSection.

@Composable
private fun RateWatchSection(viewModel: PlaceDetailViewModel) {
    val state by viewModel.rateWatch.collectAsStateWithLifecycle()
    when (val current = state) {
        is RateWatchUiState.Loading ->
            PlaceDetailCard { Text("Loading your watch…", fontSize = 13.5.sp, color = PantopusColors.appTextMuted) }
        is RateWatchUiState.Error ->
            PlaceDetailCard {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(current.message, fontSize = 13.5.sp, color = PantopusColors.appTextMuted)
                    Text(
                        "Try again",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.primary600,
                        modifier = Modifier.clickable { viewModel.loadRateWatch() },
                    )
                }
            }
        is RateWatchUiState.None -> RateWatchForm(viewModel)
        is RateWatchUiState.Loaded -> RateWatchCard(current.watch, viewModel)
    }
}

@Composable
private fun RateWatchForm(viewModel: PlaceDetailViewModel) {
    val drafts = viewModel.drafts
    val isSaving by viewModel.isSavingWatch.collectAsStateWithLifecycle()
    // A rejected save (typo month, out-of-range) keeps the form — with
    // the typed month — and reports here, instead of collapsing the
    // whole section into a dead-end error card.
    val saveError by viewModel.watchSaveError.collectAsStateWithLifecycle()
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                "Watch rates against your loan",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            Text(
                "Hear it from your dashboard before the refi mailers find you. " +
                    "Enter the month your loan was recorded (YYYY-MM).",
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextSecondary,
            )
            OutlinedTextField(
                value = drafts.loanMonth,
                onValueChange = { drafts.loanMonth = it },
                placeholder = { Text("2023-03") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            saveError?.let {
                Text(it, fontSize = 12.5.sp, color = PantopusColors.error)
            }
            PrimaryButton(
                title = if (isSaving) "Saving…" else "Start watching",
                isLoading = isSaving,
                isEnabled = drafts.loanMonth.isNotBlank(),
                onClick = { viewModel.setRateWatch(drafts.loanMonth) },
            )
            Text(
                "We compare Freddie Mac's weekly 30-year survey average with the average for your " +
                    "month — facts about the market, not refinancing advice. Only you can see this.",
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                color = PantopusColors.appTextMuted,
            )
        }
    }
}

@Composable
private fun RateWatchCard(
    watch: RecordWatch,
    viewModel: PlaceDetailViewModel,
) {
    val monthLabel = PlacePresentation.fmtYearMonth(watch.loanRecordedMonth) ?: watch.loanRecordedMonth
    val ev = watch.evaluation
    val isSaving by viewModel.isSavingWatch.collectAsStateWithLifecycle()
    val saveError by viewModel.watchSaveError.collectAsStateWithLifecycle()
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Rate watch",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
                ev?.let { PlaceChip(rateWatchChip(it)) }
            }
            Text(
                "Watching against $monthLabel, when your loan was recorded",
                fontSize = 12.5.sp,
                color = PantopusColors.appTextMuted,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                RateColumn("$monthLabel average", watch.baselineRate)
                RateColumn("This week", ev?.currentRate)
            }
            Text(
                if (ev?.refiWindow == true) {
                    "The market average is meaningfully below your loan month's average — the comparison " +
                        "lenders start from. We'll nudge you when it moves further."
                } else {
                    "We check the weekly market average against your month and nudge you if it falls " +
                        "meaningfully below — before the mail offers do."
                },
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextMuted,
            )
            saveError?.let { Text(it, fontSize = 12.5.sp, color = PantopusColors.error) }
            Text(
                "Remove watch",
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (isSaving) PantopusColors.appTextMuted else PantopusColors.error,
                modifier = Modifier.clickable(enabled = !isSaving) { viewModel.removeRateWatch() },
            )
        }
    }
}

private fun rateWatchChip(ev: RecordWatchEvaluation): PlaceChipModel =
    if (ev.refiWindow) {
        PlaceChipModel(
            PlaceChipTone.SUCCESS,
            String.format(java.util.Locale.US, "%.2fpp below your month", abs(ev.deltaPp)),
            PantopusIcon.TrendingDown,
        )
    } else {
        val sign = if (ev.deltaPp > 0) "+" else ""
        PlaceChipModel(
            PlaceChipTone.NEUTRAL,
            String.format(java.util.Locale.US, "%s%.2fpp vs your month", sign, ev.deltaPp),
        )
    }

@Composable
private fun RateColumn(
    label: String,
    rate: Double?,
) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            label.uppercase(java.util.Locale.US),
            fontSize = 10.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextMuted,
        )
        Text(
            rate?.let { String.format(java.util.Locale.US, "%.2f%%", it) } ?: "—",
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
    }
}

/** A partial exemption section is the not_checked card: the state's program without a parcel reading. */
private val PlaceSectionEnvelope.exemptionNotChecked: Boolean
    get() = status == PlaceSectionStatus.PARTIAL && exemptionCheck?.filingStatus == ExemptionFilingStatus.NOT_CHECKED

// Wave 2 — the honesty ladder as a card: ON_FILE (green, nothing to
// chase) · NONE_ON_FILE (amber — the "exemptions aren't automatic"
// hook) · UNKNOWN (neutral — the county feed doesn't report it; never
// dressed as either) · NOT_CHECKED (neutral — no parcel line was read;
// the reason, then the state's program). Plus the Over-Assessment Radar
// line when the county reports both of its own totals.
@Composable
private fun ExemptionCheckCard(
    data: PlaceExemptionCheckData,
    reason: String? = null,
) {
    val chip =
        when (data.filingStatus) {
            ExemptionFilingStatus.ON_FILE ->
                PlaceChipModel(PlaceChipTone.SUCCESS, "On file", PantopusIcon.BadgeCheck)
            ExemptionFilingStatus.NONE_ON_FILE ->
                PlaceChipModel(PlaceChipTone.WARNING, "Nothing on file", PantopusIcon.AlertCircle)
            ExemptionFilingStatus.UNKNOWN -> PlaceChipModel(PlaceChipTone.NEUTRAL, "Not reported")
            ExemptionFilingStatus.NOT_CHECKED -> PlaceChipModel(PlaceChipTone.NEUTRAL, "Not checked")
        }
    val lead =
        when (data.filingStatus) {
            ExemptionFilingStatus.ON_FILE ->
                "The county's record shows ${data.exemptions.joinToString(", ")} on this parcel — nothing to chase."
            ExemptionFilingStatus.NONE_ON_FILE ->
                "No exemption appears on the county's record for this parcel. Exemptions usually aren't " +
                    "automatic — if this is your primary residence, it's worth checking whether one applies."
            ExemptionFilingStatus.UNKNOWN ->
                "This county's assessor feed doesn't report exemption status to our data provider. " +
                    "Your tax bill or the assessor's site will say."
            ExemptionFilingStatus.NOT_CHECKED ->
                reason ?: (
                    "We couldn't check the county record for this parcel, so we can't tell what's on file. " +
                        "Your tax bill or the assessor's site will say."
                )
        }
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Homestead exemption",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
                PlaceChip(chip)
            }
            Text(lead, fontSize = 13.5.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
            Column(
                verticalArrangement = Arrangement.spacedBy(3.dp),
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(PantopusColors.appSurfaceSunken)
                        .padding(12.dp),
            ) {
                Text(
                    data.stateProgram.label,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(
                    data.stateProgram.note,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    color = PantopusColors.appTextSecondary,
                )
                data.stateProgram.sourceUrl?.let { url ->
                    PlaceExternalLink(
                        data.stateProgram.sourceName?.let { "Official page: $it" } ?: "Official page",
                        url,
                        testTag = "place.money.exemption.stateProgramLink",
                    )
                }
            }
            data.assessmentSignal?.let { AssessmentSignalBlock(it) }
        }
    }
}

// The Over-Assessment Radar line: the county's own two totals compared,
// with the one legal-safe fact — never advice, never savings math.
@Composable
private fun AssessmentSignalBlock(signal: PlaceAssessmentSignal) {
    val stanceChip =
        when (signal.stance) {
            AssessmentStance.ABOVE ->
                PlaceChipModel(PlaceChipTone.WARNING, "${signal.ratioPct.roundToInt()}% above")
            AssessmentStance.BELOW ->
                PlaceChipModel(PlaceChipTone.SUCCESS, "${abs(signal.ratioPct).roundToInt()}% below")
            else -> PlaceChipModel(PlaceChipTone.NEUTRAL, "Within 5%")
        }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            "Assessment vs county market value",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextMuted,
            modifier = Modifier.weight(1f),
        )
        PlaceChip(stanceChip)
    }
    val assessed = PlacePresentation.money(signal.assessedValue) ?: "—"
    val market = PlacePresentation.money(signal.marketValue) ?: "—"
    val tail =
        if (signal.stance == AssessmentStance.ABOVE) {
            " An assessment meaningfully above the county's market value is the usual basis " +
                "for an appeal, filed with your county."
        } else {
            " Nothing here suggests the usual basis for an appeal."
        }
    Text(
        "Assessed at $assessed against the county's own $market market value.$tail",
        fontSize = 13.sp,
        lineHeight = 18.sp,
        color = PantopusColors.appTextSecondary,
    )
}

@Composable
private fun BillBenchmarkCard(data: PlaceBillBenchmarkData) {
    val pct = abs(data.comparisonPct).roundToInt()
    val chip =
        when (data.comparison) {
            BenchmarkComparison.HIGHER -> PlaceChipModel(PlaceChipTone.WARNING, "$pct% above", PantopusIcon.TrendingUp)
            BenchmarkComparison.LOWER -> PlaceChipModel(PlaceChipTone.SUCCESS, "$pct% below", PantopusIcon.TrendingDown)
            else -> PlaceChipModel(PlaceChipTone.NEUTRAL, "Typical")
        }
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (data.yourAmount != null) {
                    Text(
                        "${PlacePresentation.money(data.yourAmount)} / mo",
                        fontSize = 26.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f),
                    )
                } else {
                    Text(
                        "Typical ${PlacePresentation.money(data.bandLow)}–${PlacePresentation.money(data.bandHigh)}",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f),
                    )
                }
                PlaceChip(chip)
            }
            androidx.compose.foundation.layout.BoxWithConstraints(modifier = Modifier.fillMaxWidth().height(14.dp)) {
                Box(
                    modifier =
                        Modifier.fillMaxWidth().height(
                            8.dp,
                        ).align(Alignment.CenterStart).clip(CircleShape).background(PantopusColors.appSurfaceSunken),
                )
                Box(
                    modifier =
                        Modifier.offset(
                            x = maxWidth * 0.3f,
                        ).width(
                            maxWidth * 0.4f,
                        ).height(8.dp).align(Alignment.CenterStart).clip(CircleShape).background(PantopusColors.homeBg),
                )
                data.yourAmount?.let { amount ->
                    val span = max(data.bandHigh - data.bandLow, 1.0)
                    val lo = data.bandLow - span * 0.75
                    val hi = data.bandHigh + span * 0.75
                    val pos = ((amount - lo) / (hi - lo)).coerceIn(0.04, 0.96)
                    Box(
                        modifier =
                            Modifier.offset(
                                x = maxWidth * pos.toFloat() - 7.dp,
                            ).size(
                                14.dp,
                            ).align(
                                Alignment.CenterStart,
                            ).clip(CircleShape).background(PantopusColors.primary600).border(2.dp, PantopusColors.appSurface, CircleShape),
                    )
                }
            }
            Row(modifier = Modifier.fillMaxWidth()) {
                Text(
                    "Lower",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.weight(1f),
                )
                Text("Typical", fontSize = 11.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextMuted)
                Text(
                    "Higher",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.weight(1f),
                    textAlign = androidx.compose.ui.text.style.TextAlign.End,
                )
            }
            Text(data.summary, fontSize = 13.5.sp, lineHeight = 18.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun IncentiveRow(program: PlaceIncentive) {
    PlaceDetailCard(padding = 14.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            PlaceIconTile(PantopusIcon.BadgePercent, PlaceTileTone.HOME, 32.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        program.name,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f),
                    )
                    PlaceChip(PlaceChipModel(PlaceChipTone.SUCCESS, "You may be eligible"))
                }
                Text(program.summary, fontSize = 12.5.sp, lineHeight = 17.sp, color = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun RentBandCard(data: PlaceRentBandData) {
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                "${data.bedrooms}BR fair-market band",
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextMuted,
            )
            Text(
                "${PlacePresentation.money(data.bandLow)}–${PlacePresentation.money(data.bandHigh)}",
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            androidx.compose.foundation.layout.BoxWithConstraints(modifier = Modifier.fillMaxWidth().height(8.dp)) {
                val span = max(data.marketHigh - data.marketLow, 1.0)
                val start = ((data.bandLow - data.marketLow) / span).toFloat()
                val w = ((data.bandHigh - data.bandLow) / span).toFloat()
                Box(modifier = Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken))
                Box(
                    modifier =
                        Modifier.offset(
                            x = maxWidth * start,
                        ).width(maxWidth * w).height(8.dp).clip(CircleShape).background(PantopusColors.homeBg),
                )
            }
            if (data.summary.isNotEmpty()) Text(data.summary, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

// ─── Civic (C8) ──────────────────────────────────────────────

@Composable
fun PlaceCivicDetailContent(intel: PlaceIntelligence) {
    var governmentsOpen by rememberSaveable { mutableStateOf(false) }
    intel.section(PlaceSectionId.CIVIC_DISTRICTS)?.let { env ->
        val data = env.civicDistricts
        PlaceDetailSectionLabel("Your districts")
        if (data != null && data.districts.isNotEmpty()) {
            DistrictsCard(data.districts)
            PlaceSourceNote("District boundaries · public GIS records", "current")
            data.governments?.let { governments ->
                GovernmentsRow(governments, onOpen = { governmentsOpen = true }, modifier = Modifier.padding(top = Spacing.s3))
            }
            if (data.representatives.isNotEmpty()) {
                PlaceDetailSectionLabel("Your representatives")
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { data.representatives.forEach { RepRow(it) } }
                PlaceSourceNote("unitedstates/congress-legislators · OpenStates")
            }
            PlaceDetailSectionLabel("Local government")
            LocalGovernmentCard(data.localGovernments)
        } else {
            PlaceDetailFallbackCard(env)
        }
    }
    intel.section(PlaceSectionId.CIVIC_ELECTION)?.let { env ->
        PlaceDetailSectionLabel("Election")
        // With Ballot on, the section keeps a past election for the week
        // after it (for the Place card's results link); it is not upcoming.
        val data = env.civicElection?.takeIf { it.ballotCard?.phase != BallotPhase.AFTER }
        if (data != null && env.isLive()) {
            ElectionCard(data)
            // With Ballot on, the section is state reference data and names its source; the legacy county label is the fallback.
            PlaceSourceNote(env.source.orEmpty().ifEmpty { "Official county elections" })
        } else {
            // No date on Pantopus's calendar is not "no election": local, special
            // and runoff elections can be on the way. Point at the office that runs them.
            val office = intel.section(PlaceSectionId.CIVIC_DISTRICTS)?.civicDistricts?.electionOffice
            val until = office?.note ?: "Until then, your state and local election offices have upcoming election dates."
            PlaceDetailCard {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "No election on our calendar yet",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                    )
                    Text(
                        "We'll show your next election here once we have its date. $until",
                        fontSize = 13.5.sp,
                        lineHeight = 18.sp,
                        color = PantopusColors.appTextSecondary,
                    )
                    if (office != null) BallotLinksWell(office.links, modifier = Modifier.padding(top = Spacing.s2))
                }
            }
        }
    }
    val governments = intel.section(PlaceSectionId.CIVIC_DISTRICTS)?.civicDistricts?.governments
    if (governmentsOpen && governments != null) {
        BallotGovernmentsSheet(governments = governments, address = intel.place.line1, onDismiss = { governmentsOpen = false })
    }
}

/**
 * "Your governments" (Board: P0 Civic page): opens the governments view all
 * year, not only while the election card is up. Present only when Ballot
 * sends the governments for this address.
 */
@Composable
private fun GovernmentsRow(
    governments: BallotGovernments,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val count = if (governments.countIsMinimum) "at least ${governments.count}" else "${governments.count}"
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .placeCard()
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(Spacing.s4)
                .testTag("place.civic.governments"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlaceIconTile(PantopusIcon.Layers, PlaceTileTone.HOME, 40.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Your governments", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text("This address sits inside $count governments.", fontSize = 12.5.sp, color = PantopusColors.appTextMuted)
        }
        PlaceChevron()
    }
}

@Composable
private fun DistrictsCard(districts: List<PlaceCivicDistrict>) {
    val order = listOf(CivicLevel.FEDERAL, CivicLevel.STATE, CivicLevel.COUNTY, CivicLevel.CITY, CivicLevel.SCHOOL)
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            order.forEach { level ->
                val items = districts.filter { it.level == level }
                if (items.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            levelLabel(level).uppercase(),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.6.sp,
                            color = PantopusColors.appTextMuted,
                        )
                        items.forEach { d ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Box(modifier = Modifier.padding(top = 6.dp)) { PlaceDot(PantopusColors.home, 6.dp) }
                                Column {
                                    Text(
                                        d.officeLabel,
                                        fontSize = 12.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = PantopusColors.appTextMuted,
                                    )
                                    Text(d.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RepRow(rep: PlaceCivicRepresentative) {
    val context = LocalContext.current
    PlaceDetailCard(padding = 14.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier.size(40.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken),
                contentAlignment = Alignment.Center,
            ) {
                Text(initials(rep.name), fontSize = 14.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextSecondary)
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    rep.party?.let {
                        "${rep.name} (${it.take(1)})"
                    } ?: rep.name,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(rep.office, fontSize = 12.5.sp, color = PantopusColors.appTextMuted)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                rep.phone?.let {
                    contactButton(PantopusIcon.Phone, "Call ${rep.name}") { ExternalLinks.dial(context, it.filter(Char::isDigit)) }
                }
                rep.email?.let {
                    contactButton(PantopusIcon.Mail, "Email ${rep.name}") { ExternalLinks.email(context, it) }
                }
                rep.website?.takeIf(ExternalLinks::isWeb)?.let {
                    contactButton(PantopusIcon.Globe, "Visit ${rep.name}'s website") { ExternalLinks.open(context, it) }
                }
            }
        }
    }
}

@Composable
private fun contactButton(
    icon: PantopusIcon,
    label: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(30.dp)
                .clip(CircleShape)
                .background(PantopusColors.primary100)
                .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon, label, size = 15.dp, strokeWidth = 2f, tint = PantopusColors.primary600)
    }
}

@Composable
private fun ElectionCard(data: PlaceCivicElectionData) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PlaceDetailCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                // The date tile grows with the text, so a two-digit day stays on one line.
                Column(
                    modifier =
                        Modifier
                            .width(with(LocalDensity.current) { 54.sp.toDp() })
                            .clip(RoundedCornerShape(12.dp))
                            .background(PantopusColors.homeBg)
                            .padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(monthAbbrev(data.date), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = PantopusColors.home)
                    Text(dayNumber(data.date), fontSize = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(data.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                    PlaceChip(PlaceChipModel(PlaceChipTone.SKY, daysAway(data.daysUntil)))
                }
            }
        }
        data.pollingPlace?.let { polling ->
            PlaceDetailCard(padding = 14.dp) {
                Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
                    PlaceIconTile(PantopusIcon.Landmark, PlaceTileTone.HOME, 32.dp)
                    Column {
                        Text(polling.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                        Text(polling.detail, fontSize = 12.5.sp, color = PantopusColors.appTextMuted)
                    }
                }
            }
        }
    }
}

private fun initials(name: String): String {
    val parts = name.split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }
    return if (parts.isEmpty()) "?" else parts.joinToString("").uppercase()
}

private fun levelLabel(level: CivicLevel): String =
    when (level) {
        CivicLevel.FEDERAL -> "Federal"
        CivicLevel.STATE -> "State"
        CivicLevel.COUNTY -> "County"
        CivicLevel.CITY -> "City"
        CivicLevel.SCHOOL -> "School"
        CivicLevel.UNKNOWN -> "Other"
    }

private fun monthAbbrev(iso: String): String = runCatching { java.time.LocalDate.parse(iso.take(10)).month.name.take(3) }.getOrDefault("")

private fun dayNumber(iso: String): String = runCatching { java.time.LocalDate.parse(iso.take(10)).dayOfMonth.toString() }.getOrDefault("")

/** "Today" on Election Day and "1 day away" the day before, not "0 days". */
private fun daysAway(daysUntil: Int): String =
    when {
        daysUntil <= 0 -> "Today"
        daysUntil == 1 -> "1 day away"
        else -> "$daysUntil days away"
    }
