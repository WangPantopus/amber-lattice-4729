@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.claim

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.businesses.BusinessFindResult
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.create_business.steps.BusinessIdentityChip
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** K1, Find your business: one field (name, phone or licence), results from records, listings and the map. */
@Composable
internal fun ClaimFindPage(
    state: ClaimUiState,
    onQueryChange: (String) -> Unit,
    onPick: (BusinessFindResult) -> Unit,
    onWebsiteChange: (String) -> Unit,
    onReadWebsite: () -> Unit,
) {
    BusinessIdentityChip(isNew = state.existingBusinessId == null)
    HeadlineBlock(if (state.existingBusinessId != null) "Find your business's record" else "Find your business")
    SubcopyBlock("Type its name, phone or license number. If it's in public records, we fill in the rest for you.")
    PantopusTextField(
        label = "Business name, phone or license",
        value = state.query,
        onValueChange = onQueryChange,
        placeholder = "e.g. Lacamas Gutter Co",
        fieldTestTag = "businessClaim.search",
    )
    when {
        state.searching && state.results.isEmpty() -> SearchSkeleton()
        state.searchError != null ->
            ClaimNote(text = state.searchError, tone = ClaimNoteTone.Warning, testTag = "businessClaim.searchError")
        state.searched && state.results.isEmpty() ->
            ClaimNote(
                text = "Nothing matched \"${state.query.trim()}\". Try the name as it's registered, a phone number, or a license number." +
                        if (state.existingBusinessId == null) " Or paste its website below." else "",
                tone = ClaimNoteTone.Info,
                testTag = "businessClaim.noResults",
            )
        state.results.isNotEmpty() -> {
            ClaimOverline(resultsHeading(state.results))
            ClaimCard(modifier = Modifier.testTag("businessClaim.results")) {
                state.results.forEachIndexed { index, result ->
                    if (index > 0) ClaimDivider()
                    ResultRow(result = result, onClick = { onPick(result) })
                }
            }
        }
    }
    if (state.sourcesDown && state.results.isNotEmpty()) {
        Text(
            "Some sources didn't answer just now, so this list may be short.",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextMuted,
        )
    }
    if (state.existingBusinessId == null) WebsiteCard(state = state, onChange = onWebsiteChange, onRead = onReadWebsite)
    Text(
        text = "Picking one claims nothing. You prove it's yours on the next step.",
        style = PantopusTextStyle.caption,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** For a business on no list: its website fills in the page. */
@Composable
private fun WebsiteCard(
    state: ClaimUiState,
    onChange: (String) -> Unit,
    onRead: () -> Unit,
) {
    ClaimCard(modifier = Modifier.testTag("businessClaim.website")) {
        Column(modifier = Modifier.padding(vertical = Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    "Not on the list? Paste your website",
                    style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                    color = PantopusColors.appText,
                )
                Text(
                    "We read it and fill in your page. You check it before anyone sees it.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusTextField(
                label = "Your website",
                value = state.websiteShown,
                onValueChange = onChange,
                placeholder = "yourbusiness.com",
                fieldTestTag = "businessClaim.websiteField",
                keyboardOptions =
                    KeyboardOptions(
                        capitalization = KeyboardCapitalization.None,
                        autoCorrectEnabled = false,
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Go,
                    ),
                keyboardActions = KeyboardActions(onGo = { onRead() }),
            )
            state.websiteError?.let {
                ClaimNote(
                    text = it,
                    tone = ClaimNoteTone.Warning,
                    testTag = "businessClaim.websiteError",
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            GhostButton(
                title = "Fill in my page",
                onClick = onRead,
                isLoading = state.readingWebsite,
                isEnabled = state.websiteShown.isNotBlank(),
                modifier = Modifier.fillMaxWidth().testTag("businessClaim.websiteRead"),
            )
        }
    }
}

private fun resultsHeading(results: List<BusinessFindResult>): String {
    val first = results.first()
    val near = listOfNotNull(first.city, first.state).filter { it.isNotBlank() }.joinToString(", ")
    val count = "${results.size} found"
    return if (first.distanceM != null && near.isNotEmpty()) "$count near $near" else count
}

@Composable
private fun SearchSkeleton() {
    ClaimCard {
        repeat(3) { index ->
            if (index > 0) ClaimDivider()
            Column(modifier = Modifier.padding(vertical = Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Shimmer(width = 180.dp, height = 16.dp)
                Shimmer(width = 140.dp, height = 12.dp)
            }
        }
    }
}

@Composable
private fun ResultRow(
    result: BusinessFindResult,
    onClick: () -> Unit,
) {
    val badge = ClaimCopy.badge(result)
    val official = result.source == "public_record"
    val claimed = result.alreadyClaimed && !result.claimedByThisBusiness
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(vertical = Spacing.s3)
                .testTag("businessClaim.result")
                .semantics(mergeDescendants = true) {
                    contentDescription =
                        listOfNotNull(result.name, ClaimCopy.rowDetail(result), badge, "Already claimed".takeIf { claimed })
                            .joinToString(", ")
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ClaimStoreIcon()
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(result.name, style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold), color = PantopusColors.appText)
            ClaimCopy.rowDetail(result).takeIf { it.isNotBlank() }?.let {
                Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.padding(top = 2.dp)) {
                ClaimSourceBadge(
                    text = badge,
                    official = official,
                    icon =
                        when (result.source) {
                            "public_record" -> PantopusIcon.Shield
                            "map_place" -> PantopusIcon.MapPin
                            else -> PantopusIcon.List
                        },
                )
                if (claimed) ClaimSourceBadge(text = "Claimed", official = false, icon = PantopusIcon.Lock)
            }
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** K2, "Is this you?": the record in full with its source and date, and how the proof will go. */
@Composable
internal fun ClaimIsThisYouPage(
    state: ClaimUiState,
    onWriteToSupport: () -> Unit,
) {
    val picked = state.picked ?: return
    BusinessIdentityChip(isNew = state.existingBusinessId == null)
    HeadlineBlock("Is this you?")
    SubcopyBlock(
        when {
            picked.isFromWebsite -> "We read this on your website. You can change any of it later."
            picked.source == "public_record" -> "We found this in ${picked.sourceLabel ?: "public records"}."
            picked.source == "map_place" -> "We found this place on the map."
            else -> "We found this business listing."
        },
    )
    val claimed = state.pickedRefusal?.code == BusinessClaimViewModel.CODE_RECORD_LINKED
    ClaimCard(modifier = Modifier.testTag("businessClaim.record")) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            ClaimStoreIcon()
            Column(modifier = Modifier.weight(1f)) {
                Text(picked.name, style = PantopusTextStyle.h3, color = PantopusColors.appText)
                listOfNotNull(picked.city, picked.state).filter { it.isNotBlank() }.joinToString(", ").takeIf { it.isNotBlank() }?.let {
                    Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                }
            }
            if (claimed) ClaimSourceBadge(text = "Claimed", official = false, icon = PantopusIcon.Lock)
        }
        RecordFacts(picked)
        ClaimDivider()
        ClaimSourceLine(text = sourceLine(picked.sourceLabel, picked.checkedOn), modifier = Modifier.padding(vertical = Spacing.s2))
    }
    val refusal = state.pickedRefusal
    if (state.asksNameFirst && !claimed) {
        ClaimNote(
            text = "The ${if (picked.source == "public_record") "record" else "listing"} says ${picked.name}. Is that this business?",
            tone = ClaimNoteTone.Warning,
            icon = PantopusIcon.HelpCircle,
            testTag = "businessClaim.nameCheck",
        )
    }
    when {
        claimed && refusal != null -> {
            ClaimNote(
                text = ClaimCopy.refusal(refusal, state),
                tone = ClaimNoteTone.Error,
                testTag = "businessClaim.alreadyClaimed",
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
            GhostButton(
                title = "Write to support",
                onClick = onWriteToSupport,
                modifier = Modifier.fillMaxWidth().testTag("businessClaim.writeToSupport"),
            )
        }
        refusal != null ->
            ClaimNote(
                text = ClaimCopy.refusal(refusal, state),
                tone = ClaimNoteTone.Warning,
                testTag = "businessClaim.k2Refusal",
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        BusinessClaimViewModel.noPhoneOnRecord(state) ->
            ClaimNote(
                text =
                    ClaimCopy.refusal(
                        app.pantopus.android.data.businesses.ClaimRefusal(BusinessClaimViewModel.CODE_NO_PHONE, ""),
                        state,
                    ),
                tone = ClaimNoteTone.Warning,
                testTag = "businessClaim.noPhone",
            )
        else -> ClaimCopy.howWeProve(state)?.let { ClaimNote(text = it, tone = ClaimNoteTone.Info, icon = PantopusIcon.Smartphone) }
    }
}

@Composable
private fun RecordFacts(picked: BusinessFindResult) {
    picked.licence?.let {
        ClaimDivider()
        ClaimFactRow("License", it)
    }
    (picked.category ?: ClaimCopy.kindLabel(picked.kind))?.let {
        ClaimDivider()
        ClaimFactRow("Type", it)
    }
    ClaimCopy.status(picked)?.let {
        ClaimDivider()
        val active = picked.status.equals("active", ignoreCase = true)
        ClaimFactRow("Status", it, dot = if (active) PantopusColors.success else PantopusColors.warning)
    }
    picked.street?.let {
        ClaimDivider()
        ClaimFactRow("Address", it)
    }
    if (picked.source == "public_record" || picked.phoneDisplay != null) {
        ClaimDivider()
        ClaimFactRow(if (picked.phoneMasked) "Phone on record" else "Phone", picked.phoneDisplay ?: "None")
    }
    picked.websiteDomain?.let {
        ClaimDivider()
        ClaimFactRow("Website", it)
    }
}
