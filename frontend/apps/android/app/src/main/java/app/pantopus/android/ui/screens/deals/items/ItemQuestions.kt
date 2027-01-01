@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.deals.ItemQuestionDto
import app.pantopus.android.data.api.models.deals.ItemQuestionsDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ItemQuestionsUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val hidden: Boolean = false,
    val page: ItemQuestionsDto? = null,
    /** The answer to the one that is shown, by its key, as the listing's form keeps one. */
    val draft: ItemDraft = ItemDraft(),
    val unsure: Boolean = false,
    /** "Add to listing facts": unchecked at first. */
    val publish: Boolean = false,
    val working: Boolean = false,
    val held: Boolean = false,
    val problem: String? = null,
    /** What the last answer did: "Two people know now." */
    val said: String? = null,
)

/**
 * What people want to know about a seller's item (04B): one question at a time, answered for everyone who asked. How many they
 * are is said, never who.
 */
@HiltViewModel
class ItemQuestionsViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        internal val thing: ThingRefDto = saved.thing()

        /** The one a notice is about: it comes first. */
        private val first: String? = saved[QUESTION_KEY]
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui =
            MutableStateFlow(
                ItemQuestionsUi(
                    draft = ItemDraft.fromJson(saved[DRAFT]) ?: ItemDraft(),
                    unsure = saved[UNSURE_KEY] ?: false,
                    publish = saved[PUBLISH_KEY] ?: false,
                ),
            )
        val ui: StateFlow<ItemQuestionsUi> = _ui.asStateFlow()

        fun load() {
            if (_ui.value.working) return
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): ItemQuestionsDto? =
            when (val answer = items.questions(thing)) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(loading = false, failed = false, page = answer.data) }
                    answer.data
                }
                is NetworkResult.Failure -> {
                    val hidden = answer.error == NetworkError.NotFound || answer.error is NetworkError.Forbidden
                    if (answer.error == NetworkError.NotFound) switches.refresh()
                    _ui.update { it.copy(loading = false, failed = it.page == null, hidden = hidden && it.page == null) }
                    null
                }
            }

        fun shown(page: ItemQuestionsDto): ItemQuestionDto? = page.questions.firstOrNull { it.key == first } ?: page.questions.firstOrNull()

        private fun change(edit: (ItemQuestionsUi) -> ItemQuestionsUi) {
            _ui.update { edit(it).copy(problem = null) }
            val now = _ui.value
            saved[DRAFT] = now.draft.toJson()
            saved[UNSURE_KEY] = now.unsure
            saved[PUBLISH_KEY] = now.publish
        }

        fun setDraft(draft: ItemDraft) = change { it.copy(draft = draft, unsure = false) }

        fun setUnsure(unsure: Boolean) = change { it.copy(unsure = unsure) }

        fun setPublish(publish: Boolean) = change { it.copy(publish = publish) }

        /** [toAll]: the fact goes onto the listing too. Without it only the people who asked are told. */
        fun answer(
            question: ItemQuestionDto,
            toAll: Boolean,
        ) {
            val now = _ui.value
            val value = if (now.unsure) UNSURE else now.draft.answerTo(question.asFact) ?: return
            send(question) { items.answerQuestion(thing, question.key, value, toAll && !now.unsure, now.page?.factsVersion) }
        }

        fun skip(question: ItemQuestionDto) = send(question) { items.skipQuestion(thing, question.key) }

        private fun send(
            question: ItemQuestionDto,
            what: suspend () -> NetworkResult<String>,
        ) {
            if (_ui.value.working || _ui.value.held) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                val answer = what()
                val error = (answer as? NetworkResult.Failure)?.error
                val now = if (error == null || error.isUnheard || error.dealCode in OVER) read() else null
                val gone = now != null && now.questions.none { it.key == question.key }
                val said =
                    when {
                        answer is NetworkResult.Success -> answer.data
                        // The answer may be there, and only the server's word was lost.
                        error?.isUnheard == true && gone -> "Answered."
                        error?.dealCode in OVER && gone -> error?.message
                        else -> null
                    }
                if (said != null) change { it.copy(draft = ItemDraft(), unsure = false, publish = false) }
                val problem = if (said != null) null else error?.message?.takeUnless { error.isUnheard } ?: DealWords.UNHEARD
                _ui.update { it.copy(working = false, held = true, said = said, problem = problem) }
                delay(HOLD)
                _ui.update { it.copy(held = false) }
            }
        }

        companion object {
            const val QUESTION_KEY = "question"
            private const val DRAFT = "itemQuestions.draft"
            private const val UNSURE_KEY = "itemQuestions.unsure"
            private const val PUBLISH_KEY = "itemQuestions.publish"
            private const val UNSURE = "unsure"
            private const val HOLD = 1_500L

            /** It isn't waiting any more, or the listing isn't what it was. */
            private val OVER = setOf("NOTHING_WAITING", "QUESTION_NOT_FOUND", ItemsRepository.LISTING_CHANGED)
        }
    }

/** "Can the sofa legs come off?" */
@Composable
fun ItemQuestionsScreen(
    onBack: () -> Unit,
    onListing: () -> Unit,
    viewModel: ItemQuestionsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val page = ui.page
    val question = page?.let(viewModel::shown)
    CarePage(
        title = page?.title?.ifBlank { null } ?: "Questions",
        onBack = onBack,
        modifier = Modifier.testTag("questions.page"),
        footer = question?.let { { QuestionFooter(it, ui, online, viewModel) } },
    ) {
        ui.said?.let { DealCard(it, null, Modifier.testTag("questions.said"), tone = DealTone.Good, live = true) }
        when {
            question != null -> QuestionBody(question, ui, viewModel)
            page != null ->
                DealGroup(Modifier.testTag("questions.none")) {
                    DealCard(if (ui.said == null) "Nobody is waiting for an answer." else "Nothing waits here any more.", null)
                    CareButton(
                        if (viewModel.thing.isPrivate) "See it" else "See your listing",
                        onListing,
                        Modifier.fillMaxWidth(),
                        kind = CareButtonKind.Outlined,
                    )
                }
            ui.hidden -> {
                val whose = if (viewModel.thing.isPrivate) "someone else’s" else "someone else’s listing"
                DealCard("This isn’t here.", "It may be $whose, or it’s gone.")
            }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
}

@Composable
private fun QuestionBody(
    question: ItemQuestionDto,
    ui: ItemQuestionsUi,
    viewModel: ItemQuestionsViewModel,
) {
    val fact = question.asFact
    val said = ui.draft.answers[question.key]
    DealGroup {
        DealHeading(question.question, Modifier.testTag("question.title"))
        DealCard(question.countLine, question.note, Modifier.testTag("question.count"))
    }
    DealGroup {
        DealLabel("Your answer")
        when (fact.type) {
            FactRowDto.YES_NO ->
                DealSegments(
                    listOf("yes" to "Yes", "no" to "No", UNSURE to question.unsure.label.ifBlank { "Unsure" }),
                    if (ui.unsure) UNSURE else said,
                    { if (it == UNSURE) viewModel.setUnsure(true) else viewModel.setDraft(ui.draft.answered(question.key, it)) },
                    "question.answer",
                )
            FactRowDto.COUNT ->
                DealInput(
                    said.orEmpty(),
                    { viewModel.setDraft(ui.draft.answered(question.key, it.digits(MOST_DIGITS))) },
                    question.question,
                    "question.count-field",
                    hint = question.unit.orEmpty(),
                )
            else -> SizeFields(fact, ui.draft, viewModel::setDraft)
        }
        if (fact.type != FactRowDto.YES_NO) {
            DealChoice(
                question.unsure.label.ifBlank { "Unsure" },
                null,
                ui.unsure,
                { viewModel.setUnsure(!ui.unsure) },
                Modifier.testTag("question.unsure"),
                kind = ChoiceKind.Toggle,
            )
        }
        if (ui.unsure) DealNote(question.unsure.line) else ui.draft.problemOf(fact)?.let { DealProblem(it) }
    }
    if (!ui.unsure && ui.draft.answerTo(fact) != null) PublishChoice(question, said.orEmpty(), ui.publish, viewModel)
    ui.problem?.let { DealSaid(it, Modifier.testTag("question.problem")) }
}

private const val UNSURE = "unsure"
private const val MOST_DIGITS = 3

/** Adding it to the listing is a choice of its own, with what everybody will see. */
@Composable
private fun PublishChoice(
    question: ItemQuestionDto,
    said: String,
    publish: Boolean,
    viewModel: ItemQuestionsViewModel,
) = DealGroup {
    DealChoice(
        question.publish.label,
        question.publish.sees?.get(said) ?: question.publish.line,
        publish,
        { viewModel.setPublish(!publish) },
        Modifier.testTag("question.publish"),
        kind = ChoiceKind.Toggle,
    )
    val seen = question.publish.whatTheySee?.get(said)
    if (publish && seen != null) DealCard("What they’ll see", seen, Modifier.testTag("question.theySee"), tone = DealTone.Info)
    question.publish.ends?.get(said)?.takeIf { publish }?.let { DealSaid(it, Modifier.testTag("question.ends")) }
    DealNote(if (publish) "Answer once instead to share only with the people who asked." else question.once.line)
}

@Composable
private fun QuestionFooter(
    question: ItemQuestionDto,
    ui: ItemQuestionsUi,
    online: Boolean,
    viewModel: ItemQuestionsViewModel,
) {
    val can = online && !ui.working && !ui.held
    val said = ui.unsure || ui.draft.answerTo(question.asFact) != null
    val adds = ui.publish && !ui.unsure && said
    DealFooter(
        DealAction(
            if (adds) question.publish.button else question.once.label,
            { viewModel.answer(question, toAll = adds) },
            enabled = can && said,
            busy = ui.working,
            tag = "question.send",
        ),
        DealAction(question.skip.label, { viewModel.skip(question) }, enabled = can, tag = "question.skip"),
        why = DealWords.OFFLINE.takeIf { !online },
        second =
            DealAction(question.once.label, {
                viewModel.answer(question, toAll = false)
            }, enabled = can, tag = "question.once").takeIf { adds },
    )
}

/** On the seller's own listing (29B): what people want to know. How many, never who. */
@Composable
internal fun WaitingQuestions(
    onOpen: (key: String) -> Unit,
    viewModel: ItemQuestionsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    ui.page?.questions?.forEach { one ->
        DealCard(one.question, one.countLine, Modifier.testTag("item.waiting.${one.key}"), onClick = { onOpen(one.key) })
    }
}
