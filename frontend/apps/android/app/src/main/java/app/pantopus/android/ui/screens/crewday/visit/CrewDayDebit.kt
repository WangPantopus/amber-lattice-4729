package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDebitBody
import app.pantopus.android.data.api.models.crewday.CrewDayDebitDto
import app.pantopus.android.data.api.models.crewday.CrewDayDebitSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayPayNotes
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.loaded
import kotlinx.coroutines.launch

/** An unsubmitted bank choice can still be withdrawn while new choices are closed. */
internal data class CrewDebitRead(
    val payer: String,
    val visit: String,
    val day: String,
    val status: String,
    val stage: String,
    val card: String?,
    val quote: Int?,
    val amount: Int?,
    val bank: CrewDayDebitDto,
) {
    val mayChoose: Boolean
        get() = linksBanks && bank.state == "can_choose" && stage != WAITING && !card.isNullOrBlank() && (amount ?: 0) > 0

    val mayChange: Boolean
        get() =
            bank.state == "chosen" && bank.canChange && !bank.shown.isNullOrBlank() && !card.isNullOrBlank() &&
                (amount ?: 0) > 0 && amount == bank.totalCents
}

private const val WAITING = "bank_pays"

/** Stripe's part for linking a bank is in this app. Without it Stripe's sheet opens with an error, and no account can be chosen. */
private val linksBanks: Boolean by lazy {
    runCatching { Class.forName("com.stripe.android.financialconnections.FinancialConnectionsSheet") }.isSuccess
}

internal val CrewDayVisitDto.bankWaiting: Boolean get() = state.key == WAITING

/** Keep reporting available during a debit, without a competing approval or an automatic card deadline. */
internal fun CrewDayVisitDto.householdPage(unknown: Boolean): CrewDayVisitDto =
    when {
        bankWaiting ->
            withoutPaying().copy(
                actions = actions.filter { it.key == "report" },
                state = state.copy(deadlineLine = null),
            )
        unknown -> withoutPaying().copy(bank = null)
        else -> this
    }

private fun CrewDayVisitDto.forPayer(payer: String?): CrewDebitRead? {
    val choice = bank?.takeIf { it.text.isNotBlank() } ?: return null
    if (payer.isNullOrBlank() || id.isBlank() || day.id.isBlank()) return null
    if (choice.state == "settled" && status != "paid") return null
    return CrewDebitRead(payer, id, day.id, status, state.key, agreement?.cardText, agreement?.no, agreement?.totalCents, choice)
}

/** In memory only. The bank's payment sheet cannot authorize a different visit or a restored choice. */
internal class CrewDayDebit(
    private val page: CrewDayVisitViewModel,
    private val repository: CrewDaysRepository,
    private val notes: CrewDayPayNotes,
    private val id: String,
) {
    class Review(
        val read: CrewDebitRead,
        val setup: CrewDayDebitSetupDto?,
    )

    val people = notes.people()
    private var observing = notes.person()
    private var shown by mutableStateOf<CrewDebitRead?>(null)
    var review by mutableStateOf<Review?>(null)
        private set
    var present by mutableStateOf<Review?>(null)
        private set
    private var atBank: Review? = null
    private var attempt: Any? = null
    private var writing = false

    fun leave() {
        if (atBank == null && !writing) clear()
    }

    fun read(
        person: String?,
        visit: CrewDayVisitDto,
    ) {
        shown = visit.forPayer(person)?.takeIf { it.visit == id && it.payer == notes.person() }
    }

    fun visible(
        visit: CrewDayVisitDto,
        person: String?,
    ): CrewDebitRead? = shown?.takeIf { it.payer == person && it == visit.forPayer(notes.person()) }

    fun changedPerson(person: String?) {
        if (observing == person) return
        observing = person
        shown = null
        clear()
        if (person != null) page.load()
    }

    fun begin(read: CrewDebitRead) {
        if (attempt != null || !page.mayStartDebit || !matches(read)) return
        val key = Any()
        attempt = key
        page.doingDebit(true)
        when {
            read.mayChange -> review = Review(read, null)
            read.mayChoose -> page.viewModelScope.launch { prepare(key, read) }
            else -> clear()
        }
    }

    private suspend fun prepare(
        key: Any,
        read: CrewDebitRead,
    ) {
        if (!check(key, read)) return
        val answer = repository.debitSetup(id)
        if (key !== attempt) return
        if (answer is NetworkResult.Failure) return failed(answer.error.crewDayMessage)
        val setup = (answer as NetworkResult.Success).data
        val valid =
            setup.shown.isNotBlank() && setup.text.isNotBlank() &&
                setup.setupIntentId.isNotBlank() && setup.clientSecret.isNotBlank()
        if (!valid || setup.totalCents != read.amount || !matches(read)) return failed()
        review = Review(read, setup)
    }

    fun cancel() {
        if (review != null) clear()
    }

    fun confirm(choice: Review) {
        val key = attempt ?: return
        if (review !== choice) return
        review = null
        page.viewModelScope.launch {
            if (!check(key, choice.read)) return@launch
            if (choice.setup != null) {
                present = choice
            } else if (choice.read.mayChange) {
                val bank = choice.read.bank
                val body = CrewDayDebitBody(requireNotNull(bank.shown), requireNotNull(bank.totalCents))
                writing = true
                finished(key, repository.endDebit(id, body))
            } else {
                failed()
            }
        }
    }

    fun opening(choice: Review): Boolean {
        if (present !== choice) return false
        if (!matches(choice.read)) {
            failed()
            return false
        }
        present = null
        atBank = choice
        return true
    }

    fun bankClosed(
        saved: Boolean,
        error: String?,
    ) {
        val key = attempt ?: return
        val choice = atBank ?: return
        atBank = null
        val setup = choice.setup ?: return clear()
        if (!saved) return failed(error)
        page.viewModelScope.launch {
            if (!check(key, choice.read)) return@launch
            val body = CrewDayDebitBody(setup.shown, setup.totalCents, setup.setupIntentId)
            writing = true
            finished(key, repository.saveDebit(id, body))
        }
    }

    /** Re-read after the final tap, including when a provider returned. Never carry agreement into a changed read. */
    private suspend fun check(
        key: Any,
        read: CrewDebitRead,
    ): Boolean {
        if (key !== attempt) return false
        if (matches(read)) {
            val answer = repository.visit(id)
            if (key !== attempt) return false
            if (answer is NetworkResult.Success && matches(read) && answer.data.forPayer(notes.person()) == read) return true
            val error = (answer as? NetworkResult.Failure)?.error?.crewDayMessage
            failed(error ?: CHANGED)
        } else {
            failed()
        }
        return false
    }

    private fun matches(read: CrewDebitRead): Boolean =
        shown == read && page.state.value.loaded?.forPayer(notes.person()) == read && notes.of(id) == null

    private fun finished(
        key: Any,
        answer: NetworkResult<CrewDayVisitDto>,
    ) {
        if (attempt !== key) return
        if (answer is NetworkResult.Failure) return failed(answer.error.crewDayMessage)
        val visit = (answer as NetworkResult.Success).data
        if (visit.id != id || shown?.payer != notes.person()) return failed()
        read(notes.person(), visit)
        clear()
        page.showDebit(visit)
    }

    private fun failed(message: String? = CHANGED) {
        shown = null
        clear()
        page.checkDebitAgain(message)
    }

    private fun clear() {
        review = null
        present = null
        atBank = null
        if (attempt != null) page.doingDebit(false)
        attempt = null
        writing = false
    }

    private companion object {
        const val CHANGED = "Check the visit and the payment details again."
    }
}
