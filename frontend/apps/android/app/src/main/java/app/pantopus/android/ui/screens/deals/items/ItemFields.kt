@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.WindowFields
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.theme.PantopusColors

/*
 * The two parts of the form for something offered (docs/product/deal-agent/12-eight-screens.html, drawing 28): what a buyer can
 * check about it, and how it changes hands. Only what the seller taps is a fact, and an answer nobody gave is left out.
 */

private const val YES = "yes"
private const val NO = "no"

/** Nothing for a category without a list. [failed]: it couldn't be read, and the listing goes out without it. */
@Composable
internal fun FactFields(
    list: FactListDto?,
    draft: ItemDraft,
    onChange: (ItemDraft) -> Unit,
    failed: Boolean = false,
    onRetry: () -> Unit = {},
    /** Who will see an answer, for something only people it fits can see: a listing's own sentence would be wrong there. */
    sees: String? = null,
) {
    if (list == null) {
        if (failed) {
            DealNoteAction(
                "What buyers can check about it couldn’t be loaded.",
                "Try again",
                onRetry,
                Modifier.testTag("facts.failed"),
            )
        }
        return
    }
    if (list.kinds.isEmpty()) return
    DealGroup(Modifier.testTag("facts")) {
        DealLabel("About this item")
        KindRow(list) { onChange(draft.copy(kind = it)) }
        if (list.facts.isNotEmpty()) {
            list.note?.let { DealNote(it, Modifier.testTag("facts.note")) }
            if (draft.proposed.any { (key, _) -> key !in draft.answers && list.facts.any { it.key == key } }) {
                DealNote("You confirmed these for a private match. Confirm them again for everyone.", Modifier.testTag("facts.again"))
            }
            DealRowsCard(rows = list.facts.map { fact -> { FactField(fact, draft, sees, onChange) } })
            DealNote("Leave out what you don’t know. Buyers can ask, and you’ll get each question once.")
        }
    }
}

@Composable
private fun KindRow(
    list: FactListDto,
    onChoose: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        DealRowsCard(
            rows =
                listOf {
                    DealRow(
                        "What is it?",
                        list.kinds.firstOrNull { it.kind == list.kind }?.label ?: "Choose",
                        Modifier.testTag("facts.kind"),
                        onClick = { open = true },
                    )
                },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = PantopusColors.appSurface) {
            list.kinds.forEach { kind ->
                val on = kind.kind == list.kind
                DropdownMenuItem(
                    text = {
                        Text(
                            kind.label,
                            fontSize = 16.sp,
                            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                            color = PantopusColors.appText,
                        )
                    },
                    onClick = {
                        open = false
                        onChoose(kind.kind)
                    },
                    modifier = Modifier.testTag("facts.kind.${kind.kind}").semantics { selected = on },
                )
            }
        }
    }
}

@Composable
private fun FactField(
    fact: FactRowDto,
    draft: ItemDraft,
    sees: String?,
    onChange: (ItemDraft) -> Unit,
) = Column(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp).testTag("facts.${fact.key}"),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    Text(fact.question, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
    val said = draft.answers[fact.key]
    val suggested = draft.proposed[fact.key] ?: ItemDraft.typed(fact.suggested)
    val answer: (String?) -> Unit = { onChange(draft.answered(fact.key, it)) }
    when (fact.type) {
        FactRowDto.YES_NO -> {
            DealSegments(listOf<Pair<String?, String>>(YES to "Yes", NO to "No"), said, answer, "facts.${fact.key}")
            if (said != null) {
                DealNoteAction(
                    sees ?: fact.willSee?.get(said),
                    "Take it back",
                    { answer(null) },
                    Modifier.testTag("facts.${fact.key}.back"),
                    arrow = false,
                )
            } else if (suggested != null) {
                Suggested(suggested)
            }
        }
        FactRowDto.COUNT -> {
            val unit = fact.unit.orEmpty().replaceFirstChar { it.uppercase() }
            DealInput(said.orEmpty(), { answer(it.digits(MOST_DIGITS)) }, fact.question, "facts.${fact.key}.count", hint = unit)
            if (said == null && suggested != null) {
                DealNoteAction(
                    "Suggested: $suggested",
                    "Use it",
                    { answer(suggested) },
                    Modifier.testTag("facts.${fact.key}.use"),
                    arrow = false,
                )
            }
        }
        FactRowDto.SIZE -> {
            SizeFields(fact, draft, onChange)
            if (said == null && suggested != null) {
                DealNoteAction(
                    "Suggested: ${ItemDraft.sidesInWords(suggested)}",
                    "Use it",
                    { answer(suggested) },
                    Modifier.testTag("facts.${fact.key}.use"),
                    arrow = false,
                )
            }
        }
    }
    draft.problemOf(fact)?.let { DealProblem(it) }
}

@Composable
private fun Suggested(value: String) =
    Text(
        "Suggested: $value",
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.primary700,
    )

@Composable
internal fun SizeFields(
    fact: FactRowDto,
    draft: ItemDraft,
    onChange: (ItemDraft) -> Unit,
) {
    val sides = draft.sides(fact.key)
    val boxes: @Composable (Modifier) -> Unit = { place ->
        listOf("Wide", "Deep", "Tall").forEachIndexed { at, name ->
            DealInput(
                sides[at],
                { onChange(draft.withSide(fact.key, at, it.inches())) },
                "$name, in inches",
                "facts.${fact.key}.$at",
                place,
                lead = name,
                decimal = true,
            )
        }
    }
    if (largestText) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { boxes(Modifier) }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { boxes(Modifier.weight(1f)) }
    }
}

/** Digits and one place after a point. */
private fun String.inches(): String =
    cleanDollars(this).let {
        if ('.' in it) it.substringBefore('.') + "." + it.substringAfter('.').take(1) else it
    }

private const val MOST_DIGITS = 3

/** When it can be picked up, whether the seller brings it, how far and for how much, and who loads. Never the exact address. */
@Composable
internal fun HandoffFields(
    draft: ItemDraft,
    onChange: (ItemDraft) -> Unit,
    /** It is something that has to be loaded. */
    loads: Boolean,
    free: Boolean,
) = DealGroup(Modifier.testTag("handoff")) {
    DealLabel("Pickup and delivery")
    OnOffCard(
        "Pickup",
        "Say when, and buyers can offer a day and an hour.",
        draft.pickup,
        { onChange(draft.copy(pickup = it)) },
        "handoff.pickup",
    ) {
        WindowFields(draft.pickupTimes, { onChange(draft.copy(pickupTimes = it)) }, ItemDraft.ANOTHER, "handoff.pickup")
    }
    OnOffCard(
        "You deliver",
        "You bring it yourself, as far as you say.",
        draft.delivery,
        { onChange(draft.copy(delivery = it)) },
        "handoff.delivery",
        rows = { DeliveryRows(draft, onChange, free) },
    ) {
        WindowFields(draft.deliveryTimes, { onChange(draft.copy(deliveryTimes = it)) }, ItemDraft.ANOTHER, "handoff.delivery")
    }
    if (draft.pickup && loads) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Who loads it at pickup?", fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
            DealSegments(
                listOf("buyer" to "The buyer", "seller" to "I help", null to "Leave open"),
                draft.loading,
                { onChange(draft.copy(loading = it)) },
                "handoff.loading",
            )
        }
    }
    if (draft.pickup || draft.delivery) DealNote("Your exact address isn’t here. You share it yourself after you say yes to an offer.")
}

/** The same for something that is only ever collected: at least one time, so there is nothing to switch on. */
@Composable
internal fun PickupFields(
    draft: ItemDraft,
    onChange: (ItemDraft) -> Unit,
) = DealGroup(Modifier.testTag("handoff")) {
    DealLabel("When people can come by")
    WindowFields(draft.pickupTimes, { onChange(draft.copy(pickupTimes = it)) }, ItemDraft.ANOTHER, "handoff.pickup")
}

@Composable
private fun DeliveryRows(
    draft: ItemDraft,
    onChange: (ItemDraft) -> Unit,
    free: Boolean,
) {
    CareRowDivider(startsAtWords = false)
    DealNumberRow(
        "Up to",
        draft.miles,
        { onChange(draft.copy(miles = it.digits(2))) },
        after = "miles",
        placeholder = "Miles",
        problem = draft.milesProblem,
        tag = "handoff.miles",
    )
    if (free) return
    CareRowDivider(startsAtWords = false)
    DealNumberRow(
        "Price for delivery",
        draft.price,
        { onChange(draft.copy(price = cleanDollars(it))) },
        before = "$",
        placeholder = "Free",
        decimal = true,
        problem = draft.priceProblem(free),
        tag = "handoff.price",
    )
    DealNote("Comes on top of the price of the item.", Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp))
}

/** Something that is on or off, with what belongs to it under it while it is on. */
@Composable
@Suppress("LongParameterList")
internal fun OnOffCard(
    title: String,
    /** While it is off. */
    line: String?,
    on: Boolean,
    onChange: (Boolean) -> Unit,
    tag: String,
    /** Under the rest, from edge to edge. */
    rows: @Composable () -> Unit = {},
    /** [line] says what it does, and stays while it is on. */
    keepsLine: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, CARD),
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(on, role = Role.Switch, onValueChange = onChange)
                .heightIn(min = 50.dp)
                .padding(horizontal = 14.dp, vertical = 11.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            line?.takeIf { !on || keepsLine }?.let {
                Text(
                    it,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        OnOffPill(on)
    }
    if (on) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
            content = content,
        )
        rows()
    }
}

/** "On" or "Off": the row beside it is the switch, and says so. */
@Composable
private fun OnOffPill(on: Boolean) =
    Text(
        if (on) "On" else "Off",
        fontSize = 14.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Bold,
        color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
        modifier =
            Modifier
                .clip(CircleShape)
                .background(if (on) PantopusColors.primary600 else PantopusColors.appBorder)
                .padding(horizontal = 14.dp, vertical = 5.dp)
                .clearAndSetSemantics {},
    )

/** One number in a box of its own, with a word before it ("Wide 84") or a hint while it is empty ("Seats"). */
@Composable
@Suppress("LongParameterList")
internal fun DealInput(
    value: String,
    onValue: (String) -> Unit,
    /** What a screen reader calls it. */
    says: String,
    tag: String,
    modifier: Modifier = Modifier,
    lead: String? = null,
    hint: String = "",
    decimal: Boolean = false,
) {
    var typing by remember { mutableStateOf(false) }
    BasicTextField(
        value = value,
        onValueChange = onValue,
        singleLine = true,
        textStyle = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText),
        cursorBrush = SolidColor(PantopusColors.primary600),
        keyboardOptions = KeyboardOptions(keyboardType = if (decimal) KeyboardType.Decimal else KeyboardType.Number),
        modifier =
            modifier
                .fillMaxWidth()
                .onFocusChanged { typing = it.isFocused }
                .semantics { contentDescription = says }
                .testTag(tag),
        decorationBox = { inner ->
            Row(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .clip(BOX)
                        .background(PantopusColors.appSurface)
                        .border(1.dp, if (typing) PantopusColors.primary600 else PantopusColors.appBorderStrong, BOX)
                        .heightIn(min = 46.dp)
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                lead?.let {
                    Text(
                        it,
                        fontSize = 14.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
                Box(Modifier.weight(1f)) {
                    if (value.isEmpty() && !typing) Text(hint, fontSize = 16.sp, color = PantopusColors.appTextMuted)
                    inner()
                }
            }
        },
    )
}

private val CARD = RoundedCornerShape(14.dp)
private val BOX = RoundedCornerShape(10.dp)
