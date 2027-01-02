package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewDayAddressDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailsBody
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionsDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayQuoteResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private const val FULL_FOR_NOW = "Full for now. You can join the waitlist."

/** One of the person's own homes, by its address. */
data class CrewDayOwnHome(
    val id: String,
    val line: String,
)

/** What a home says about itself for a price. */
data class CrewDayHomeDraft(
    val homeId: String? = null,
    val typed: String = "",
    val unit: String = "",
    val address: CrewDayAddressDto? = null,
    val optionId: String? = null,
    val addOnIds: List<String> = emptyList(),
    val note: String = "",
    /** The address the visit already has: it stays unless the person changes it, and then isn't sent again. */
    val savedAddress: String? = null,
    /** The crew may read the address while it works out a price; off until the person says so. */
    val shares: Boolean = false,
    /** The answers to the crew's questions, where it sends packages; a key with null is "Not sure". */
    val answers: Map<String, Any?> = emptyMap(),
) {
    fun json(): String =
        JSONObject()
            .put("home", homeId)
            .put("typed", typed)
            .put("unit", unit)
            .put("option", optionId)
            .put("extras", JSONArray(addOnIds))
            .put("note", note)
            .put("saved", savedAddress)
            .put("shares", shares)
            .put("answers", JSONObject().also { said -> answers.forEach { (key, value) -> said.put(key, value ?: JSONObject.NULL) } })
            .also { json ->
                address?.let {
                    json.put("line", it.line).put("city", it.city).put("state", it.state).put("zip", it.zip)
                    json.put("lat", it.latitude).put("lng", it.longitude)
                }
            }.toString()

    companion object {
        fun from(text: String): CrewDayHomeDraft? =
            runCatching {
                val json = JSONObject(text)

                fun words(key: String) = json.optString(key).takeIf { json.has(key) && it.isNotBlank() }
                val extras = json.optJSONArray("extras")
                CrewDayHomeDraft(
                    homeId = words("home"),
                    typed = json.optString("typed"),
                    unit = json.optString("unit"),
                    address =
                        words("line")?.let {
                            CrewDayAddressDto(
                                it,
                                null,
                                words("city"),
                                words("state"),
                                words("zip"),
                                json.getDouble("lat"),
                                json.getDouble("lng"),
                            )
                        },
                    optionId = words("option"),
                    addOnIds = List(extras?.length() ?: 0) { extras?.getString(it).orEmpty() },
                    note = json.optString("note"),
                    savedAddress = words("saved"),
                    shares = json.optBoolean("shares"),
                    answers =
                        json.optJSONObject("answers")?.let { said ->
                            said.keys().asSequence().map { it.toString() }.associateWith { key ->
                                said.get(key).takeUnless { it == JSONObject.NULL }
                            }
                        }.orEmpty(),
                )
            }.getOrNull()
    }
}

/** What still has to be answered before the details can be sent. */
enum class CrewDayMissing { Address, Area, Option, CantDo }

private const val ASK = "ask"
private const val CANT = "no"
private const val ESTIMATE = "estimate"

data class CrewDayHomeDetailsUi(
    val draft: CrewDayHomeDraft = CrewDayHomeDraft(),
    /** The price of these details, or that the address is outside the area; null until there is an address to ask about. */
    val answer: CrewDayQuoteResponse? = null,
    val problem: String? = null,
    /** What the button found missing, and how often it was pressed: each press shows the way there again. */
    val pointed: CrewDayMissing? = null,
    val presses: Int = 0,
    /** The crew's questions, where it sends packages instead of kinds of homes to pick from. */
    val questions: CrewDayQuestionsDto? = null,
) {
    val missing: CrewDayMissing?
        get() =
            when {
                draft.savedAddress == null && draft.homeId == null && draft.address?.latitude == null -> CrewDayMissing.Address
                answer?.inArea == false -> CrewDayMissing.Area
                questions != null -> open
                draft.optionId == null -> CrewDayMissing.Option
                else -> null
            }

    private val open: CrewDayMissing?
        get() =
            when (answer?.fit?.outcome) {
                null, ASK -> CrewDayMissing.Option
                CANT -> CrewDayMissing.CantDo
                else -> null
            }

    /** The server has said that this crew can't do it at this home. */
    val cant: Boolean get() = questions != null && answer?.fit?.outcome == CANT

    /** The crew works out this price itself, and may be let see the address for it. */
    val looks: Boolean
        get() = answer?.let { it.inArea && it.priceCents == null && (questions == null || it.fit?.outcome == ESTIMATE) } == true
}

/**
 * The details of a home for a price: which one, what fits it, extras and a note. The total is asked for as soon as it can
 * be known, before anyone sends anything. The draft is kept while the app is away, also when the phone closes it.
 */
class CrewDayHomeDetails(
    private val scope: CoroutineScope,
    private val repository: CrewDaysRepository,
    private val kept: SavedStateHandle,
) {
    private val _ui = MutableStateFlow(CrewDayHomeDetailsUi(kept.get<String>(KEY)?.let(CrewDayHomeDraft::from) ?: CrewDayHomeDraft()))
    val ui: StateFlow<CrewDayHomeDetailsUi> = _ui.asStateFlow()
    private var code: String = ""
    private var firstOption: String? = null
    private var asking: Job? = null

    /** The day these details are for; [draft] starts them over (a visit's details as they are). */
    fun begin(
        code: String,
        options: List<CrewDayOptionDto>,
        draft: CrewDayHomeDraft? = null,
        questions: CrewDayQuestionsDto? = null,
    ) {
        this.code = code
        firstOption = options.firstOrNull()?.id
        _ui.update { it.copy(questions = questions) }
        draft?.let { set(it) }
        ask()
    }

    /** The questions, where they are read after the details were begun. */
    fun questions(questions: CrewDayQuestionsDto) {
        _ui.update { it.copy(questions = questions) }
        ask()
    }

    fun change(edit: (CrewDayHomeDraft) -> CrewDayHomeDraft) {
        val before = _ui.value.draft
        var now = edit(before)
        // Answers are about one home: leaving it takes them along nowhere. Those given before any home was named stay.
        val left = before.about()?.let { it != now.about() } == true
        if (left || now.homeId != before.homeId) {
            // What was answered before about the home that is picked now is filled in.
            val earlier = _ui.value.questions?.said?.firstOrNull { it.homeId == now.homeId }?.answers
            val changedPackage = left && _ui.value.questions != null
            now = now.copy(answers = earlier ?: now.answers.takeUnless { left }.orEmpty(), shares = now.shares && !changedPackage)
        }
        set(now)
        val moved =
            before.where() != now.where() || before.optionId != now.optionId || before.addOnIds != now.addOnIds ||
                before.answers != now.answers
        if (moved) ask()
    }

    /** Points at what is still missing; true when nothing is. A price check that failed is asked again first. */
    fun ready(): Boolean {
        val missing = _ui.value.missing
        _ui.update { it.copy(pointed = missing, presses = it.presses + 1) }
        val unasked = _ui.value.answer == null && _ui.value.problem != null
        if (unasked && (missing == null || _ui.value.questions != null)) ask()
        return missing == null && !unasked
    }

    fun forget() {
        kept.remove<String>(KEY)
    }

    /** What a request sends; the address stays out where the visit already has it. */
    fun body(requestId: String? = null): CrewDayDetailsBody {
        val draft = _ui.value.draft
        val moved = draft.savedAddress == null
        return CrewDayDetailsBody(
            clientRequestId = requestId,
            homeId = draft.homeId.takeIf { moved },
            address = draft.address?.copy(unit = draft.unit.trim().ifEmpty { null }).takeIf { moved && draft.homeId == null },
            optionId = draft.optionId.takeIf { _ui.value.questions == null },
            addOnIds = draft.addOnIds,
            note = draft.note.trim().ifEmpty { null },
            // A no is always sent, or an address shared before would stay open; a yes only where the crew works out the price.
            shareAddress = if (draft.shares) true.takeIf { _ui.value.looks } else false,
            answers = draft.answers.takeIf { _ui.value.questions != null },
        )
    }

    /** A different unit or point needs its own answers and price, even on the same street. */
    private fun CrewDayHomeDraft.where(): Pair<String?, CrewDayAddressDto?>? =
        when {
            homeId != null -> homeId to null
            address?.latitude != null -> {
                val at = if (_ui.value.questions == null) address else address.copy(unit = unit.trim().ifEmpty { null })
                null to at
            }
            else -> null
        }

    private fun CrewDayHomeDraft.about() = where() ?: savedAddress?.let { null to CrewDayAddressDto(line = it) }

    private fun set(draft: CrewDayHomeDraft) {
        kept[KEY] = draft.json()
        _ui.update { it.copy(draft = draft, pointed = null) }
    }

    private fun ask() {
        asking?.cancel()
        val draft = _ui.value.draft
        // The first option stands in while none is picked, so an address outside the area is said at once.
        val answers = draft.answers.takeIf { _ui.value.questions != null }
        val option = if (answers == null) draft.optionId ?: firstOption else null
        val nothingToAsk = draft.where() == null || (option == null && answers == null)
        if (nothingToAsk || code.isEmpty()) {
            _ui.update { it.copy(answer = null, problem = null) }
            return
        }
        if (answers != null) _ui.update { it.copy(answer = null, problem = null) }
        val at = draft.address.takeIf { draft.homeId == null }
        asking =
            scope.launch {
                val body = CrewDayQuoteBody(draft.homeId, at?.latitude, at?.longitude, at?.line, option, draft.addOnIds, answers)
                val result = repository.quote(code, body)
                // A cancelled call can still deliver a result for an earlier set of answers.
                ensureActive()
                _ui.update {
                    when (result) {
                        is NetworkResult.Success -> it.copy(answer = result.data, problem = null)
                        is NetworkResult.Failure -> it.copy(answer = null, problem = result.error.crewDayMessage)
                    }
                }
            }
    }

    private companion object {
        const val KEY = "crewDay.homeDraft"
    }
}

private const val PICK_ADDRESS = "Pick your address from the list so we can check the street."

/** The form itself, for a new visit ([homes]: the person's own to pick from) and for "Change my details". */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CrewDayHomeDetailsForm(
    form: CrewDayHomeDetails,
    ui: CrewDayHomeDetailsUi,
    options: List<CrewDayOptionDto>,
    addOns: List<CrewDayOptionDto>,
    homes: List<CrewDayOwnHome> = emptyList(),
    enabled: Boolean = true,
) {
    val draft = ui.draft
    val addressPlace = remember { BringIntoViewRequester() }
    val optionPlace = remember { BringIntoViewRequester() }
    LaunchedEffect(ui.presses) {
        when (ui.pointed) {
            CrewDayMissing.Address, CrewDayMissing.Area -> addressPlace.bringIntoView()
            CrewDayMissing.Option, CrewDayMissing.CantDo -> optionPlace.bringIntoView()
            null -> Unit
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s5)) {
        Column(modifier = Modifier.bringIntoViewRequester(addressPlace), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            WhichHome(form, ui, homes, enabled)
            if (ui.answer?.inArea == false) CrewDayStateCard("warn", "Outside this route", ui.answer.message)
            CrewDayProblem(ui.problem)
        }
        Column(
            modifier = Modifier.bringIntoViewRequester(optionPlace).selectableGroup(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            val questions = ui.questions
            if (questions != null) {
                CrewDayHomeQuestions(form, ui, questions, enabled)
                return@Column
            }
            CrewDayHeading("What fits your home?", style = smallBold)
            if (ui.pointed == CrewDayMissing.Option) CrewDayProblem("Pick what fits your home.")
            options.forEach { option ->
                CrewDayChoice(
                    checked = draft.optionId == option.id,
                    onPick = { form.change { it.copy(optionId = option.id) } },
                    title = option.label,
                    detail = option.detailWords,
                    aside = if (option.taxAdded && option.priceCents != null) null else option.priceWords ?: "Quote",
                    enabled = enabled,
                )
            }
        }
        if (addOns.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("Anything else?", style = smallBold)
                addOns.forEach { extra ->
                    val id = extra.id.orEmpty()
                    val on = id in draft.addOnIds
                    CrewDayChoice(
                        checked = on,
                        onPick = { form.change { it.copy(addOnIds = if (on) it.addOnIds - id else it.addOnIds + id) } },
                        title = extra.label,
                        aside = extra.priceCents?.let { "+${crewDollars(it)}" } ?: "Quote",
                        multiple = true,
                        enabled = enabled,
                    )
                }
            }
        }
        if (ui.looks) {
            CrewDayChoice(
                checked = draft.shares,
                onPick = { form.change { it.copy(shares = !it.shares) } },
                title = "Let the crew see my address to work out the price",
                detail = "Off, they see only the street and city. It ends once you book or close the request.",
                multiple = true,
                enabled = enabled,
                modifier = Modifier.testTag("crewDay.details.share"),
            )
        }
        CrewDayField(
            label = "Note for the crew (optional)",
            value = draft.note,
            onValue = { words -> form.change { it.copy(note = words) } },
            hint = "Save gate codes for after you book.",
            lines = 2,
            enabled = enabled,
            testTag = "crewDay.details.note",
        )
    }
}

/** An estimate is too long to stand beside the words. */
private val CrewDayOptionDto.detailWords: String?
    get() =
        listOfNotNull(
            priceWords?.takeIf { taxAdded }?.let { if (open == false) "$it." else it },
            if (open == false) FULL_FOR_NOW else "The crew sends you a private price".takeIf { needsLook },
        ).joinToString(" ").ifEmpty { null }

@Composable
private fun WhichHome(
    form: CrewDayHomeDetails,
    ui: CrewDayHomeDetailsUi,
    homes: List<CrewDayOwnHome>,
    enabled: Boolean,
) {
    val draft = ui.draft
    if (draft.savedAddress != null) {
        Text("Your address", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        Text(draft.savedAddress, style = semibold, color = PantopusColors.appText)
        CrewDayButton(
            "Use another address",
            onClick = { form.change { it.copy(savedAddress = null, address = null, typed = "") } },
            style = CrewDayButtonStyle.Secondary,
            enabled = enabled,
        )
        return
    }
    if (homes.isNotEmpty()) {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Which home?", style = smallBold)
            homes.forEach { home ->
                CrewDayChoice(draft.homeId == home.id, { form.change { it.copy(homeId = home.id) } }, home.line, enabled = enabled)
            }
            CrewDayChoice(draft.homeId == null, { form.change { it.copy(homeId = null) } }, "Another address", enabled = enabled)
        }
    }
    if (draft.homeId == null) {
        val suggestions = rememberAddressSuggestions()
        val unpicked = draft.typed.isNotBlank() && draft.address == null
        CrewDayField(
            label = "Your address",
            value = draft.typed,
            onValue = { typed ->
                if (typed != draft.typed) {
                    form.change { it.copy(typed = typed, address = null) }
                    suggestions?.onTextChanged(typed)
                }
            },
            placeholder = "House number and street",
            hint = if (unpicked) PICK_ADDRESS else "Neighbors never see it. The crew does once you book, or if you let it.",
            error = PICK_ADDRESS.takeIf { ui.pointed == CrewDayMissing.Address },
            max = 200,
            enabled = enabled,
            testTag = "crewDay.details.address",
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
        )
        AddressSuggestionList(suggestions, "crewDay.address", keepAboveKeyboard = true) { picked ->
            val line = picked.address.orEmpty()
            val address = CrewDayAddressDto(line, null, picked.city, picked.state, picked.zipcode, picked.latitude, picked.longitude)
            form.change {
                it.copy(
                    typed = line,
                    address = address.takeIf { line.isNotBlank() && it.latitude != null && it.longitude != null },
                )
            }
        }
        CrewDayField(
            label = "Unit (if any)",
            value = draft.unit,
            onValue = { unit -> form.change { it.copy(unit = unit) } },
            max = 20,
            enabled = enabled,
            testTag = "crewDay.details.unit",
        )
    }
}

/** What these answers come to, kept beside [button] while the questions scroll; read out when it changes. */
@Composable
fun CrewDayDetailsFoot(
    ui: CrewDayHomeDetailsUi,
    options: List<CrewDayOptionDto>,
    button: @Composable (Modifier) -> Unit,
) {
    val answer = ui.answer?.takeIf { it.inArea && (ui.questions != null || options.any { o -> o.id == ui.draft.optionId }) }
    val price = answer?.priceCents
    val said = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.testTag("crewDay.details.total")
    if (price == null) {
        // "This crew can't" already stands by the questions.
        (answer?.message ?: answer?.fit?.text?.takeUnless { ui.cant })?.let { CrewDayQuiet(it, said.fillMaxWidth()) }
        button(Modifier)
        return
    }
    val total: @Composable (Modifier) -> Unit = {
        Column(modifier = it.then(said)) {
            if (answer.taxAdded) {
                Text(aboutPrice(price), style = PantopusTextStyle.h2, color = PantopusColors.appText)
                CrewDayQuiet(ESTIMATE_NOTE)
            } else {
                Text(crewDollars(price), style = PantopusTextStyle.h2, color = PantopusColors.appText)
                CrewDayQuiet(if (answer.taxCents > 0) "with ${crewDollars(answer.taxCents)} tax" else "your total")
            }
        }
    }
    if (answer.taxAdded || LocalDensity.current.fontScale >= LARGE_FOOT) {
        total(Modifier)
        button(Modifier)
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s4), verticalAlignment = Alignment.CenterVertically) {
            total(Modifier)
            button(Modifier.weight(1f))
        }
    }
}

private const val LARGE_FOOT = 1.3f

/** "Includes $14.09 sales tax", under a total that has some. */
@Composable
fun CrewDayTaxLine(
    taxCents: Int,
    modifier: Modifier = Modifier,
) {
    if (taxCents > 0) CrewDayQuiet("Includes ${crewDollars(taxCents)} sales tax", modifier)
}
