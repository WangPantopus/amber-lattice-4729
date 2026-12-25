package app.pantopus.android.ui.screens.place.detail

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homedashboard.HomeValueCardDto
import app.pantopus.android.data.api.models.place.PlaceHomeEstimate
import app.pantopus.android.data.api.models.place.PlaceHomeSystemsData
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceYourHomeData
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.homes.HomeValueCardDetails
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.place.PlaceValueAccess
import app.pantopus.android.ui.screens.place.components.PlaceChevron
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceLockedCard
import app.pantopus.android.ui.screens.place.components.PlaceSystemsTimeline
import app.pantopus.android.ui.screens.place.components.PlaceTextButton
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.valueAccess
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import java.util.Locale
import kotlin.math.max

/**
 * A system at the very end of its life still gets a visible sliver of
 * bar — a zero-width fill reads as "no data" rather than "out of time".
 */

@Composable
fun PlaceHomeDetailContent(
    intel: PlaceIntelligence,
    /** "Add or correct an install year": Ask Pantopus about this page, the existing correction path. */
    onCorrectYear: (() -> Unit)? = null,
    /** The equity calculator's numbers, kept by the page while the phone is turned. */
    mortgage: MortgageDraft = remember { MortgageDraft() },
) {
    val env = intel.section(PlaceSectionId.YOUR_HOME)
    val data = env?.yourHome

    // `your_home` is Band B and needs a county record, so it is unavailable on
    // plenty of installs. The Systems Ledger is Band C — the household's own
    // record — and must render regardless, so this no longer returns early
    // on a missing property record.
    if (env != null) {
        if (data != null && env.isLive()) {
            val asOf = PlacePresentation.fmtMonthYear(env.asOf, intel.homeZone)

            PlaceDetailSectionLabel("Property")
            // A home with only estimates has no facts to show: the empty grid would read as a record.
            val hasFacts = listOf(data.yearBuilt, data.sqft, data.bedrooms, data.bathrooms, data.lotSqft).any { it != null }
            if (data.estimate == null || hasFacts) FactsWithSource(data, env, asOf)
            // The estimate's own last line names where its figures came from.
            data.estimate?.let { EstimateCard(it) }

            ValueSection(intel.valueAccess, data, asOf, mortgage)
        } else {
            PlaceDetailSectionLabel("Your home")
            PlaceDetailFallbackCard(env)
        }
    }

    intel.section(PlaceSectionId.HOME_SYSTEMS)?.let { systemsEnv ->
        PlaceDetailSectionLabel("Systems")
        val systems = systemsEnv.homeSystems
        if (systems != null && systemsEnv.isLive()) {
            SystemsCard(systems, onCorrectYear)
            PlaceSourceNote(systemsEnv.source.orEmpty(), "typical service life")
        } else {
            PlaceDetailFallbackCard(systemsEnv)
        }
    }
}

/**
 * The value, assessment and equity are the confirmed owner's. A pending
 * owner sees them waiting on the ownership review; renters and other
 * household members see the Home's facts only.
 */
@Composable
private fun ValueSection(
    access: PlaceValueAccess,
    data: PlaceYourHomeData,
    asOf: String?,
    mortgage: MortgageDraft,
) {
    when (access) {
        PlaceValueAccess.SHOWN -> {
            PlaceDetailSectionLabel("Value")
            val card = data.valueCard
            if (card != null) {
                RecordValueCard(card)
                card.source?.let { PlaceSourceNote(it) }
            } else {
                ValueCard(data)
                data.assessedValue?.let { AssessmentCard(it) }
                val valueSource = data.valueSource
                if (valueSource != null) {
                    PlaceSourceNote(valueSource)
                } else if (data.estimatedValue != null || data.assessedValue != null) {
                    PlaceSourceNote("County public records · estimate model", asOf)
                }
            }

            // An assessment alone isn't a value to borrow against.
            if (card == null || data.estimatedValue != null) {
                PlaceDetailSectionLabel("Equity")
                EquityCalculator(data.estimatedValue, mortgage)
            }
        }
        PlaceValueAccess.PENDING -> {
            PlaceDetailSectionLabel("Value")
            PlaceLockedCard(
                title = "Estimated value",
                reason = "Available once your ownership is confirmed.",
                cta = "Confirm ownership",
                icon = PantopusIcon.Landmark,
            )
        }
        PlaceValueAccess.HIDDEN -> Unit
    }
}

/**
 * Systems Ledger — the record that compounds.
 *
 * Every row shows HOW its year is known, so an estimate is never dressed
 * up as a fact. The bar is measured against the HIGH bound of the typical
 * range: it is a range, not a countdown to failure.
 */
@Composable
private fun SystemsCard(
    data: PlaceHomeSystemsData,
    onCorrectYear: (() -> Unit)?,
) {
    PlaceDetailCard {
        Text(data.summary.headline, fontSize = 13.5.sp, color = PantopusColors.appTextStrong)
        Spacer(modifier = Modifier.height(12.dp))
        // The systems timeline (TPR brief 7.4): install year to now against the typical service-life range.
        PlaceSystemsTimeline(data.systems)
        Spacer(modifier = Modifier.height(12.dp))
        Text(
            "Age isn't condition: beyond a typical range isn't proof of failure.",
            fontSize = 12.sp,
            lineHeight = 16.sp,
            color = PantopusColors.appTextSecondary,
        )
        onCorrectYear?.let { correct ->
            PlaceTextButton(
                "Add or correct an install year",
                modifier = Modifier.padding(top = 8.dp).clickable(role = Role.Button, onClick = correct).testTag("placeHome.correctYear"),
            )
        }
    }
}

/** No record of this home: the server's labeled estimates, apart from the facts. */
@Composable
private fun EstimateCard(estimate: PlaceHomeEstimate) {
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(estimate.title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            estimate.rows.forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(row.label, fontSize = 13.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.weight(1f))
                    Text(row.value, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
                }
            }
            listOfNotNull(estimate.note, estimate.footer).forEach { line ->
                Text(line, fontSize = 12.sp, color = PantopusColors.appTextMuted)
            }
        }
    }
}

@Composable
private fun FactsWithSource(
    data: PlaceYourHomeData,
    env: PlaceSectionEnvelope,
    asOf: String?,
) {
    FactsCard(data)
    // The server names where the facts came from: county records, or
    // the details the household entered.
    val label = env.provenance?.label
    if (label != null) {
        PlaceSourceNote(label)
    } else {
        PlaceSourceNote(env.source?.takeIf { it.isNotBlank() } ?: "County public records · estimate model", asOf)
    }
}

@Composable
private fun FactsCard(data: PlaceYourHomeData) {
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                PlaceFactCell(PantopusIcon.Home, "Year built", data.yearBuilt?.toString() ?: "—", Modifier.weight(1f))
                PlaceFactCell(
                    PantopusIcon.Building2,
                    "Living area",
                    data.sqft?.let { "${PlacePresentation.grouped(it)} sqft" } ?: "—",
                    Modifier.weight(1f),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                PlaceFactCell(PantopusIcon.Users, "Bed / bath", bedBath(data), Modifier.weight(1f))
                PlaceFactCell(
                    PantopusIcon.MapPin,
                    "Lot size",
                    data.lotSqft?.let { "${PlacePresentation.grouped(it)} sqft" } ?: "—",
                    Modifier.weight(1f),
                )
            }
        }
    }
}

private fun bedBath(data: PlaceYourHomeData): String {
    val bd = data.bedrooms?.let { "${it}bd" }
    val ba = data.bathrooms?.let { b -> if (b == b.toLong().toDouble()) "${b.toInt()}ba" else String.format(Locale.US, "%.1fba", b) }
    val parts = listOfNotNull(bd, ba)
    return if (parts.isEmpty()) "—" else parts.joinToString(" ")
}

@Composable
private fun ValueCard(data: PlaceYourHomeData) {
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        PlacePresentation.money(data.estimatedValue) ?: "—",
                        fontSize = 28.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                    )
                    val lo = PlacePresentation.money(data.valueLow)
                    val hi = PlacePresentation.money(data.valueHigh)
                    if (lo != null && hi != null) {
                        Text("$lo – $hi", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextMuted)
                    }
                }
                // No trend line or block comparison: there is no value history to chart.
            }
        }
    }
}

/** The server's card: each number says what it is. */
@Composable
private fun RecordValueCard(card: HomeValueCardDto) {
    PlaceDetailCard {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(card.title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextMuted)
            val number = card.value
            val message = card.emptyMessage
            if (number != null) {
                Text(number, fontSize = 28.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            } else if (message != null) {
                Text(message, fontSize = 13.sp, color = PantopusColors.appTextMuted)
            }
            HomeValueCardDetails(card)
        }
    }
}

@Composable
private fun AssessmentCard(assessed: Double) {
    PlaceDetailCard(padding = 16.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
            PlaceIconTile(PantopusIcon.Landmark, PlaceTileTone.MUTED, 32.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text("Assessed value", fontSize = 13.sp, color = PantopusColors.appTextMuted)
                Text(
                    PlacePresentation.money(assessed) ?: "—",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
            }
            Text("Tax roll", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextMuted)
        }
    }
}

@Composable
private fun EquityCalculator(
    estimatedValue: Double?,
    mortgage: MortgageDraft,
) {
    val equity =
        estimatedValue?.let { v -> mortgage.loan.filter { it.isDigit() || it == '.' }.toDoubleOrNull()?.let { max(v - it, 0.0) } }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when (mortgage.stage) {
            0 ->
                Box(modifier = Modifier.clickable { mortgage.stage = 1 }) {
                    PlaceDetailCard(padding = 16.dp) {
                        Row(horizontalArrangement = Arrangement.spacedBy(11.dp), verticalAlignment = Alignment.CenterVertically) {
                            PlaceIconTile(PantopusIcon.Zap, PlaceTileTone.SKY, 32.dp)
                            Text(
                                "Add your mortgage to see your equity",
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = PantopusColors.appText,
                                modifier = Modifier.weight(1f),
                            )
                            PlaceChevron()
                        }
                    }
                }
            1 ->
                PlaceDetailCard {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Your mortgage", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                        OutlinedTextField(
                            value = mortgage.loan,
                            onValueChange = {
                                mortgage.loan = it
                            },
                            label = {
                                Text("Loan balance")
                            },
                            singleLine = true,
                            keyboardOptions =
                                KeyboardOptions(
                                    keyboardType = KeyboardType.Decimal,
                                ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = mortgage.rate,
                            onValueChange = {
                                mortgage.rate = it
                            },
                            label = {
                                Text("Interest rate (%)")
                            },
                            singleLine = true,
                            keyboardOptions =
                                KeyboardOptions(
                                    keyboardType = KeyboardType.Decimal,
                                ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        PrimaryButton(title = "Calculate", isEnabled = equity != null, onClick = { mortgage.stage = 2 })
                    }
                }
            else ->
                PlaceDetailCard {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            PlacePresentation.money(equity) ?: "—",
                            fontSize = 30.sp,
                            fontWeight = FontWeight.Bold,
                            color = PantopusColors.home,
                        )
                        Text("Estimated equity", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextMuted)
                        Text(
                            "Edit",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.primary600,
                            modifier =
                                Modifier.clickable {
                                    mortgage.stage = 1
                                },
                        )
                    }
                }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            PantopusIconImage(PantopusIcon.Lock, null, size = 12.dp, strokeWidth = 2f, tint = PantopusColors.appTextMuted)
            Text("Private to you — never shown to others", fontSize = 12.sp, color = PantopusColors.appTextMuted)
        }
    }
}
