@file:Suppress("TooManyFunctions", "LargeClass")

package app.pantopus.android.ui.screens.businesses.claim

import android.os.SystemClock
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewRequest
import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewResponse
import app.pantopus.android.data.api.models.businesses.BusinessFindResult
import app.pantopus.android.data.api.models.businesses.ClaimConfirmRequest
import app.pantopus.android.data.api.models.businesses.ClaimDomainStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimPhoneStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimRecordRequest
import app.pantopus.android.data.api.models.businesses.ClaimResult
import app.pantopus.android.data.api.models.businesses.ClaimStartResponse
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessClaimRepository
import app.pantopus.android.data.businesses.BusinessSwitch
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.ClaimProof
import app.pantopus.android.data.businesses.ClaimRefusal
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.ui.screens.businesses.BusinessEntityType
import app.pantopus.android.ui.screens.shared.wizard.WizardChrome
import app.pantopus.android.ui.screens.shared.wizard.WizardLeadingControl
import app.pantopus.android.ui.screens.shared.wizard.WizardModel
import app.pantopus.android.ui.screens.shared.wizard.WizardProgressLabel
import app.pantopus.android.ui.screens.shared.wizard.WizardSecondaryCta
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.Locale
import javax.inject.Inject

/** Whether the create wizard opens on Find your business (the `business_claim` switch) or today's first step. */
enum class ClaimGate { Checking, Claim, Manual }

/**
 * Boards K1–K6: find the business, check it, prove it, then confirm or fix the page ([BusinessClaimPublisher]
 * saves it). Opened two ways: from the create wizard while `business_claim` is on (a draft is created when the owner
 * says "This is my business"), and from an existing unverified business's claim banner ([EXISTING_BUSINESS_KEY]).
 */
@HiltViewModel
open class BusinessClaimViewModel
    @Inject
    constructor(
        private val claims: BusinessClaimRepository,
        private val businesses: BusinessesRepository,
        private val publisher: BusinessClaimPublisher,
        private val location: LocationProvider,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel(),
        WizardModel {
        private val existingBusinessId: String? = savedStateHandle.get<String>(EXISTING_BUSINESS_KEY)?.takeIf { it.isNotBlank() }

        /** A listing chosen on the business map (`cat:<pantopus_id>`): the flow opens at "Is this you?" with it. */
        private val chosenCandidate: String? = savedStateHandle.get<String>(CLAIM_CANDIDATE_KEY)?.takeIf { it.isNotBlank() }
        private val chosenName: String? = savedStateHandle.get<String>(CLAIM_NAME_KEY)?.takeIf { it.isNotBlank() }

        private val _state = MutableStateFlow(ClaimUiState(existingBusinessId = existingBusinessId, businessId = existingBusinessId))
        val state: StateFlow<ClaimUiState> = _state.asStateFlow()

        private val _gate =
            MutableStateFlow(
                when {
                    existingBusinessId != null -> ClaimGate.Claim
                    else ->
                        when (claims.peek(BusinessSwitch.Claim)) {
                            true -> ClaimGate.Claim
                            false -> ClaimGate.Manual
                            null -> ClaimGate.Checking
                        }
                },
            )
        val gate: StateFlow<ClaimGate> = _gate.asStateFlow()

        val events = MutableStateFlow<ClaimEvent?>(null)

        private var searchJob: Job? = null
        private var enrichJob: Deferred<BusinessEnrichPreviewResponse?>? = null
        private var enrichFor: String? = null

        /** The last code sent by text, call or email, and the pick it was for: Back and a re-tap reuse it, never resend. */
        private var codeStart: ClaimStartResponse? = null
        private var codeStartFor: String? = null

        /** The pick the create-mode draft was made for, and the name it carries. */
        private var draftFor: String? = null
        private var draftName: String? = null

        init {
            if (existingBusinessId == null) readGate()
            if (existingBusinessId == null && chosenCandidate != null) openChosen(chosenCandidate, chosenName)
            if (existingBusinessId != null) {
                resumePending(existingBusinessId)
                viewModelScope.launch {
                    val name = (businesses.business(existingBusinessId) as? NetworkResult.Success)?.data?.business?.name
                    _state.update { it.copy(existingName = name?.takeIf { n -> n.isNotBlank() }) }
                    // K1 in claim mode starts with the business's own name, as on the web.
                    val state = _state.value
                    if (!name.isNullOrBlank() && state.page == ClaimPage.Find && state.query.isBlank()) setQuery(name)
                }
            }
        }

        private fun readGate() {
            viewModelScope.launch {
                val on = withTimeoutOrNull(GATE_TIMEOUT_MS) { claims.isOn(BusinessSwitch.Claim) } ?: false
                // Once the page is drawn the switch doesn't move it; only the first answer decides.
                if (_gate.value == ClaimGate.Checking) _gate.value = if (on) ClaimGate.Claim else ClaimGate.Manual
            }
        }

        /**
         * The business map's Claim it: Find's answer for exactly the chosen listing, picked, so the flow stands at "Is this
         * you?". When the server no longer answers it (claimed meanwhile, or gone), Find opens with its name.
         */
        private fun openChosen(
            candidate: String,
            name: String?,
        ) {
            viewModelScope.launch {
                val found = (claims.findCandidate(candidate) as? NetworkResult.Success)?.data?.results.orEmpty()
                val hit = found.firstOrNull { it.candidateId == candidate }
                when {
                    hit != null -> pick(hit)
                    name != null && _state.value.query.isBlank() -> setQuery(name)
                }
            }
        }

        /** A postcard sent earlier: the banner brings the owner straight back to the code. */
        private fun resumePending(businessId: String) {
            viewModelScope.launch {
                val status = (claims.claimStatus(businessId) as? NetworkResult.Success)?.data ?: return@launch
                val pending = status.pending.firstOrNull { it.method == ClaimProof.MailCode.wire } ?: return@launch
                _state.update {
                    it.copy(
                        page = ClaimPage.Prove,
                        proof = ClaimProof.MailCode,
                        start =
                            ClaimStartResponse(
                                evidenceId = pending.evidenceId,
                                method = pending.method,
                                addressHint = pending.targetHint,
                            ),
                    )
                }
            }
        }

        fun acknowledgeEvent() {
            events.value = null
        }

        // MARK: - K1 Find

        fun setQuery(value: String) {
            _state.update { it.copy(query = value.take(MAX_QUERY), searchError = null) }
            searchJob?.cancel()
            val trimmed = value.trim()
            if (trimmed.length < MIN_QUERY) {
                _state.update { it.copy(results = emptyList(), searched = false, searching = false) }
                return
            }
            searchJob =
                viewModelScope.launch {
                    delay(SEARCH_DEBOUNCE_MS)
                    _state.update { it.copy(searching = true) }
                    val near = location.cachedCoordinate()
                    val result =
                        claims.find(
                            query = trimmed,
                            lat = near?.latitude,
                            lng = near?.longitude,
                            businessId = _state.value.businessId,
                        )
                    if (_state.value.query.trim() != trimmed) return@launch
                    _state.update {
                        when (result) {
                            is NetworkResult.Success ->
                                it.copy(
                                    searching = false,
                                    searched = true,
                                    results = result.data.results,
                                    sourcesDown =
                                        result.data.sources?.let {
                                                s ->
                                            listOf(s.records, s.catalog, s.map).any { v -> v == "unavailable" }
                                        } == true,
                                )
                            is NetworkResult.Failure ->
                                it.copy(
                                    searching = false,
                                    searched = true,
                                    results = emptyList(),
                                    searchError = ClaimRefusal.from(result.error).message,
                                )
                        }
                    }
                }
        }

        fun setWebsite(value: String) {
            _state.update { it.copy(website = value.take(MAX_WEBSITE), websiteError = null) }
        }

        /**
         * "Fill in my page": the server reads the website, and its result opens at "Is this you?". When a list already has a
         * business with that website, both are shown and the owner says which is theirs.
         */
        fun readWebsite() {
            val address = _state.value.websiteShown.trim()
            if (address.isEmpty() || _state.value.readingWebsite) return
            _state.update { it.copy(readingWebsite = true, websiteError = null) }
            viewModelScope.launch {
                val result = claims.fromWebsite(address)
                val now = _state.value
                // Another result was picked, or the address changed, while the site was read.
                val stillAsked = now.page == ClaimPage.Find && now.websiteShown.trim() == address
                _state.update { it.copy(readingWebsite = false) }
                if (!stillAsked) return@launch
                when (result) {
                    is NetworkResult.Failure -> _state.update { it.copy(websiteError = ClaimRefusal.from(result.error).message) }
                    is NetworkResult.Success -> {
                        val found = result.data.results
                        if (found.size > 1) {
                            searchJob?.cancel()
                            _state.update { it.copy(results = found, searched = true, searching = false, searchError = null) }
                        } else {
                            found.firstOrNull()?.let(::pick)
                        }
                    }
                }
            }
        }

        fun pick(result: BusinessFindResult) {
            val changed = _state.value.picked?.candidateId != result.candidateId
            if (changed) {
                codeStart = null
                codeStartFor = null
            }
            _state.update {
                val picked =
                    it.copy(
                        page = ClaimPage.IsThisYou,
                        picked = result,
                        pickedRefusal = if (result.alreadyClaimed && !result.claimedByThisBusiness) recordLinked(null) else null,
                        refusal = null,
                    )
                // Another business: nothing of the last one's proof carries over (the way tried, its code, the choice).
                if (changed) picked.withoutProof() else picked
            }
        }

        // MARK: - K2 Is this you?

        /** "This is my business": start reading the website, make the draft, and send the fastest proof. */
        private fun claimPicked() {
            val current = _state.value
            val picked = current.picked ?: return
            if (current.creating || current.pickedRefusal?.code == CODE_RECORD_LINKED) return
            startEnrich(picked)
            viewModelScope.launch {
                _state.update { it.copy(creating = true, pickedRefusal = null) }
                val businessId = draftForPick(picked)
                if (businessId == null) {
                    _state.update { it.copy(creating = false) }
                    return@launch
                }
                _state.update { it.copy(creating = false, businessId = businessId) }
                val first = current.proofs.firstOrNull { it != ClaimProof.Document }
                when {
                    // A website alone proves nothing, and a document can wait: on to the page it filled in.
                    picked.isFromWebsite -> skipForNow()
                    first == null -> _state.update { it.copy(page = ClaimPage.OtherWays, otherChoice = ClaimProof.Document) }
                    first.isPhone && liveCode(first, picked) != null ->
                        // A code already sent for this pick stays good: back on its page, not sent again.
                        _state.update { it.copy(page = ClaimPage.Prove, proof = first, start = liveCode(first, picked), refusal = null) }
                    first.isPhone -> {
                        _state.update { it.copy(page = ClaimPage.Prove, proof = first, start = null, code = "", refusal = null) }
                        sendPhone(CHANNEL_SMS)
                    }
                    else -> _state.update { it.copy(page = ClaimPage.Prove, proof = first, start = null, code = "", refusal = null) }
                }
            }
        }

        /** The record has no phone: make the draft and pick another way. */
        private fun proveAnotherWayFromPicked() {
            val picked = _state.value.picked ?: return
            startEnrich(picked)
            viewModelScope.launch {
                _state.update { it.copy(creating = true) }
                val businessId = draftForPick(picked)
                _state.update {
                    it.copy(
                        creating = false,
                        businessId = businessId ?: it.businessId,
                        page = if (businessId != null) ClaimPage.OtherWays else it.page,
                        otherChoice = it.proofs.firstOrNull { p -> !p.isPhone },
                    )
                }
            }
        }

        private fun notMine() {
            _state.update { it.copy(page = ClaimPage.Find, picked = null, pickedRefusal = null) }
        }

        fun writeToSupport() {
            val url = _state.value.pickedRefusal?.supportUrl ?: _state.value.refusal?.supportUrl ?: SUPPORT_URL
            events.value = ClaimEvent.WriteToSupport(url)
        }

        private fun startEnrich(picked: BusinessFindResult) {
            if (enrichFor == picked.candidateId && enrichJob != null) return
            enrichFor = picked.candidateId
            enrichJob =
                viewModelScope.async {
                    // The server reads the record's or listing's own website address; a bare domain would lose its path.
                    val body = BusinessEnrichPreviewRequest(candidateId = picked.candidateId, source = picked.source)
                    (claims.enrichPreview(body) as? NetworkResult.Success)?.data
                }
        }

        /**
         * The business this pick's proof attaches to. In claim mode, the existing business. In create mode, the draft
         * already made for this pick; a draft made for another pick and never proved carries that pick's username, which
         * can't change later, so it's retired and a new one made (renamed instead if it can't be retired), as on the web.
         */
        private suspend fun draftForPick(picked: BusinessFindResult): String? {
            var id = _state.value.businessId
            if (existingBusinessId != null) return id
            if (id != null && draftFor != null && draftFor != picked.candidateId) {
                if (businesses.closeBusiness(id) is NetworkResult.Success) {
                    id = null
                    _state.update { it.copy(businessId = null, start = null, code = "") }
                }
            }
            if (id == null) return createDraft(picked)
            if (draftName != picked.name) {
                businesses.updateBusiness(
                    id,
                    UpdateBusinessRequest(name = picked.name.trim().take(MAX_NAME), businessType = entityTypeFor(picked).wire),
                )
                draftName = picked.name
            }
            return id
        }

        /** The draft the proof attaches to: create-full with what the record says, the owner's own email. */
        private suspend fun createDraft(picked: BusinessFindResult): String? {
            val email = claims.accountEmail()
            if (email.isNullOrBlank()) {
                _state.update { it.copy(pickedRefusal = ClaimRefusal(null, "Sign in again to create your business.")) }
                return null
            }
            val username =
                availableUsername(picked.name) ?: run {
                    _state.update { it.copy(pickedRefusal = ClaimRefusal(null, COULD_NOT_SAVE)) }
                    return null
                }
            val body =
                CreateBusinessFullRequest(
                    name = picked.name.trim().take(MAX_NAME),
                    username = username,
                    email = email,
                    businessType = entityTypeFor(picked).wire,
                    categories = listOfNotNull(picked.category?.trim()?.take(MAX_CATEGORY)?.takeIf { it.isNotEmpty() }),
                    publicPhone = picked.phoneDisplay?.takeIf { !picked.phoneMasked }?.take(MAX_PHONE),
                    website = picked.websiteDomain?.let { "https://$it" },
                )
            return when (val result = businesses.createBusinessFull(body)) {
                is NetworkResult.Success -> {
                    // create-full keeps the sign-in email as the page's contact email; a person's own address never
                    // goes on the page unasked, so it's cleared at once (K4 offers an email from the website or listing).
                    businesses.updateBusiness(result.data.business.id, UpdateBusinessRequest(publicEmail = ""))
                    draftFor = picked.candidateId
                    draftName = picked.name
                    result.data.business.id
                }
                is NetworkResult.Failure -> {
                    _state.update { it.copy(pickedRefusal = ClaimRefusal.from(result.error)) }
                    null
                }
            }
        }

        /** "Lacamas Gutter Co" → `lacamas_gutter_co`, or with a number when that's taken. */
        private suspend fun availableUsername(name: String): String? {
            val base =
                name.lowercase(Locale.US)
                    .replace(Regex("[^a-z0-9]+"), "_")
                    .trim('_')
                    .take(MAX_USERNAME_BASE)
                    .ifEmpty { "business" }
                    .let { if (it.length < MIN_USERNAME) "${it}_biz" else it }
            val candidates = listOf(base) + (2..USERNAME_TRIES).map { "${base}_$it" }
            for (candidate in candidates) {
                when (val result = businesses.checkUsername(candidate)) {
                    is NetworkResult.Success -> if (result.data.available) return candidate
                    is NetworkResult.Failure -> return null
                }
            }
            return "${base}_${(System.currentTimeMillis() % RANDOM_SUFFIX).toString().padStart(SUFFIX_DIGITS, '0')}"
        }

        private fun entityTypeFor(picked: BusinessFindResult): BusinessEntityType =
            when (picked.kind) {
                "contractor_licence" -> BusinessEntityType.HomeService
                "nonprofit" -> BusinessEntityType.Nonprofit
                else -> BusinessEntityType.ForProfit
            }

        // MARK: - K3 Prove it

        fun setCode(value: String) {
            val before = _state.value.code
            val digits = value.filter { it.isDigit() }.take(ClaimUiState.CODE_LENGTH)
            _state.update { it.copy(code = digits, refusal = it.refusal?.takeUnless { r -> r.code == CODE_WRONG }) }
            // The last empty box filled (or a whole code pasted or suggested): check it at once. Typing over a code that
            // was already whole never sends it, so a wrong code stays in the boxes until the owner taps Confirm.
            if (before.length < ClaimUiState.CODE_LENGTH && digits.length == ClaimUiState.CODE_LENGTH) verify()
        }

        fun setEmail(value: String) {
            _state.update { it.copy(email = value.trim().take(MAX_EMAIL), refusal = null) }
        }

        /** "Send it again", "Call me instead" and "Try again" all send the code over [channel]. */
        fun sendPhone(channel: String) {
            val current = _state.value
            val businessId = current.businessId ?: return
            val proof = current.proof?.takeIf { it.isPhone } ?: current.phoneProof ?: return
            if (current.sending) return
            viewModelScope.launch {
                _state.update { it.copy(sending = true, refusal = null, code = "", proof = proof) }
                val body =
                    idsFor(
                        current.picked,
                        proof,
                    ).let { ClaimPhoneStartRequest(recordId = it.first, catalogId = it.second, channel = channel) }
                applyStart(claims.startPhone(businessId, body))
            }
        }

        fun callMe() = sendPhone(CHANNEL_CALL)

        fun textMe() = sendPhone(CHANNEL_SMS)

        fun resend() {
            when (_state.value.proof) {
                ClaimProof.RegistryPhone, ClaimProof.CatalogPhone ->
                    sendPhone(_state.value.start?.channel ?: CHANNEL_SMS)
                ClaimProof.DomainEmail -> sendEmail()
                else -> Unit
            }
        }

        private fun sendEmail() {
            val current = _state.value
            val businessId = current.businessId ?: return
            val email = current.email.trim()
            if (current.sending || !email.contains('@')) return
            viewModelScope.launch {
                _state.update { it.copy(sending = true, refusal = null, code = "") }
                val ids = idsFor(current.picked, ClaimProof.DomainEmail)
                applyStart(
                    claims.startDomain(businessId, ClaimDomainStartRequest(email = email, recordId = ids.first, catalogId = ids.second)),
                )
            }
        }

        private fun startDns() {
            val current = _state.value
            val businessId = current.businessId ?: return
            if (current.sending) return
            viewModelScope.launch {
                _state.update { it.copy(sending = true, refusal = null) }
                val ids = idsFor(current.picked, ClaimProof.DnsTxt)
                applyStart(
                    claims.startDns(
                        businessId,
                        ClaimRecordRequest(recordId = ids.first, catalogId = ids.second, domain = current.picked?.websiteDomain),
                    ),
                )
            }
        }

        private fun sendMail() {
            val current = _state.value
            val businessId = current.businessId ?: return
            if (current.sending) return
            viewModelScope.launch {
                _state.update { it.copy(sending = true, refusal = null) }
                val ids = idsFor(current.picked, ClaimProof.MailCode)
                applyStart(claims.startMail(businessId, ClaimRecordRequest(recordId = ids.first, catalogId = ids.second)))
            }
        }

        private fun applyStart(result: NetworkResult<ClaimStartResponse>) {
            _state.update {
                when (result) {
                    is NetworkResult.Success -> {
                        if (ClaimProof.from(result.data.method)?.let { p -> p.isPhone || p == ClaimProof.DomainEmail } == true) {
                            codeStart = result.data
                            codeStartFor = it.picked?.candidateId
                        }
                        val last = result.data.sendsLeftToday == 0
                        it.copy(
                            sending = false,
                            start = result.data,
                            // No sends left today: the row reads "tomorrow" rather than counting down to a refusal.
                            resendAtMillis =
                                if (last) 0L else SystemClock.elapsedRealtime() + (result.data.resendAfterS ?: DEFAULT_RESEND_S) * MS,
                            sendsExhausted = last,
                        )
                    }
                    is NetworkResult.Failure -> {
                        val refusal = ClaimRefusal.from(result.error)
                        val limited = refusal.code == CODE_TOO_MANY_CODES
                        // A day's limit (no wait given, or an hour or more) ends sending; a resend cooldown only counts down.
                        val dayLimit = limited && (refusal.retryAfterS ?: Int.MAX_VALUE) >= DAY_LIMIT_S
                        it.copy(
                            sending = false,
                            refusal = refusal,
                            sendsExhausted = it.sendsExhausted || dayLimit,
                            // The server's own wait: a resend cooldown counts down, a day's limit reads "tomorrow".
                            resendAtMillis =
                                refusal.retryAfterS?.takeIf { limited }?.let { s -> SystemClock.elapsedRealtime() + s * MS }
                                    ?: it.resendAtMillis,
                        )
                    }
                }
            }
        }

        private fun verify() {
            val current = _state.value
            val businessId = current.businessId
            val proof = current.proof
            val evidenceId = current.start?.evidenceId
            val ready = (proof == ClaimProof.DnsTxt || current.codeComplete) && !current.verifying && !evidenceId.isNullOrBlank()
            if (!ready) return
            if (businessId == null || proof == null || evidenceId == null) return
            // The code on screen must belong to this proof's evidence (a failed start of another way leaves none).
            if (ClaimProof.from(current.start?.method)?.let { it != proof } == true) return
            viewModelScope.launch {
                _state.update { it.copy(verifying = true, refusal = null) }
                val body = ClaimConfirmRequest(evidenceId = evidenceId, code = current.code.takeIf { proof != ClaimProof.DnsTxt })
                when (val result = claims.confirm(businessId, proof, body)) {
                    is NetworkResult.Success -> proved(businessId, result.data)
                    is NetworkResult.Failure -> {
                        val refusal = ClaimRefusal.from(result.error)
                        _state.update {
                            it.copy(
                                verifying = false,
                                refusal = refusal,
                                // A used-up or expired code can't be tried again; a new one is asked for.
                                start = if (refusal.code in DEAD_CODE) it.start?.copy(evidenceId = "") else it.start,
                            )
                        }
                    }
                }
            }
        }

        private suspend fun proved(
            businessId: String,
            result: ClaimResult,
        ) {
            val government = result.verificationStatus == "government_verified"
            _state.update {
                it.copy(
                    verifying = false,
                    page = ClaimPage.Confirm,
                    governmentVerified = government,
                    verifiedWith = ClaimCopy.verifiedWith(it.proof, it.picked),
                    nonprofitVerified = result.nonprofitVerified,
                    loadingForm = true,
                    verified = true,
                    alreadyPublished = result.business?.isPublished == true,
                )
            }
            loadForm(businessId)
        }

        // MARK: - K6 Other ways

        fun chooseOther(proof: ClaimProof) {
            _state.update { it.copy(otherChoice = proof) }
        }

        private fun continueOther() {
            val current = _state.value
            val choice = current.otherChoice ?: return
            val businessId = current.businessId
            when {
                choice == ClaimProof.Document -> businessId?.let { events.value = ClaimEvent.UploadDocument(it) }
                choice.isPhone -> {
                    _state.update { it.copy(page = ClaimPage.Prove, proof = choice, start = null, code = "", refusal = null) }
                    sendPhone(CHANNEL_SMS)
                }
                else -> _state.update { it.copy(page = ClaimPage.Prove, proof = choice, start = null, code = "", refusal = null) }
            }
        }

        /** "Back to the phone code" / "Back to the email code": a code already sent stays good, so it isn't sent again. */
        private fun backToCode() {
            val current = _state.value
            val back = current.cameFrom ?: return
            val sent = current.picked?.let { liveCode(back, it) }
            _state.update {
                it.copy(page = ClaimPage.Prove, proof = back, otherChoice = null, start = sent, code = "", refusal = null)
            }
            if (sent == null && back.isPhone) sendPhone(CHANNEL_SMS)
        }

        fun tryAnotherWay() {
            _state.update {
                val cameFrom = it.proof?.takeIf { p -> p.isPhone || p == ClaimProof.DomainEmail } ?: it.cameFrom
                it.copy(
                    page = ClaimPage.OtherWays,
                    cameFrom = cameFrom,
                    otherChoice =
                        it.otherChoice?.takeIf { p -> p != cameFrom }
                            ?: it.proofs.firstOrNull { p -> p != it.proof && p != cameFrom }
                            ?: ClaimProof.Document,
                    refusal = null,
                )
            }
        }

        /**
         * "Skip for now": the draft stays unproved, and the owner still fills in the page (K4 without the verified
         * banner) to save as a draft or publish, as on the web. They can prove it later from the dashboard's banner.
         */
        fun skipForNow() {
            val businessId = _state.value.businessId
            if (businessId == null) {
                events.value = ClaimEvent.Dismiss
                return
            }
            viewModelScope.launch {
                _state.update { it.copy(page = ClaimPage.Confirm, verified = false, loadingForm = true, refusal = null) }
                loadForm(businessId)
            }
        }

        private suspend fun loadForm(businessId: String) {
            val enrich = enrichJob?.let { withTimeoutOrNull(ENRICH_WAIT_MS) { it.await() } }
            val form = publisher.formFor(businessId, _state.value.picked, enrich, claimMode = existingBusinessId != null)
            val published = publisher.isPublished(businessId)
            _state.update { it.copy(loadingForm = false, form = form, alreadyPublished = it.alreadyPublished || published) }
        }

        // MARK: - K4 Confirm or fix

        fun updateForm(transform: (ClaimForm) -> ClaimForm) {
            _state.update { state -> state.form?.let { state.copy(form = transform(it), publishError = null) } ?: state }
        }

        private fun publish(publishNow: Boolean) {
            val current = _state.value
            val businessId = current.businessId ?: return
            val form = current.form ?: return
            if (current.publishing) return
            viewModelScope.launch {
                _state.update { it.copy(publishing = true, publishError = null) }
                val error = publisher.save(businessId, form, publish = publishNow && !current.alreadyPublished)
                if (error == null) {
                    events.value = ClaimEvent.OpenBusiness(businessId)
                } else {
                    _state.update { it.copy(publishing = false, publishError = error) }
                }
            }
        }

        // MARK: - WizardModel

        override val chrome: WizardChrome
            get() = chromeFor(_state.value)

        override fun onLeading() {
            val current = _state.value
            if (current.publishing || current.creating) return
            when (current.page) {
                ClaimPage.Find ->
                    events.value = current.existingBusinessId?.let { ClaimEvent.OpenBusiness(it) } ?: ClaimEvent.Dismiss
                ClaimPage.IsThisYou -> notMine()
                ClaimPage.Prove ->
                    _state.update {
                        it.copy(page = if (it.picked != null) ClaimPage.IsThisYou else ClaimPage.Find, refusal = null)
                    }
                ClaimPage.OtherWays ->
                    _state.update {
                        it.copy(page = if (it.start != null || it.proof != null) ClaimPage.Prove else ClaimPage.IsThisYou)
                    }
                ClaimPage.Confirm ->
                    if (current.verified) {
                        current.businessId?.let { events.value = ClaimEvent.OpenBusiness(it) }
                    } else {
                        _state.update {
                            it.copy(page = if (it.picked?.isFromWebsite == true) ClaimPage.IsThisYou else ClaimPage.OtherWays)
                        }
                    }
            }
        }

        override fun onDiscard() {
            val current = _state.value
            events.value =
                current.businessId?.let { ClaimEvent.OpenBusiness(it) }
                    ?: current.existingBusinessId?.let { ClaimEvent.OpenBusiness(it) }
                    ?: ClaimEvent.Dismiss
        }

        override fun onPrimary() {
            val current = _state.value
            when (current.page) {
                ClaimPage.Find ->
                    when {
                        current.existingBusinessId != null -> tryAnotherWay()
                        else -> events.value = ClaimEvent.EnterManually
                    }
                ClaimPage.IsThisYou ->
                    if (noPhoneOnRecord(current)) proveAnotherWayFromPicked() else claimPicked()
                ClaimPage.Prove -> provePrimary(current)
                ClaimPage.OtherWays -> continueOther()
                ClaimPage.Confirm -> publish(publishNow = true)
            }
        }

        override fun onSecondary() {
            val current = _state.value
            when (current.page) {
                ClaimPage.IsThisYou -> notMine()
                ClaimPage.OtherWays -> if (current.cameFrom != null) backToCode() else skipForNow()
                ClaimPage.Prove -> skipForNow()
                ClaimPage.Confirm -> publish(publishNow = false)
                // K1's only footer action, drawn outlined: the way out of the search.
                ClaimPage.Find ->
                    when {
                        current.existingBusinessId != null -> tryAnotherWay()
                        else -> events.value = ClaimEvent.EnterManually
                    }
            }
        }

        private fun provePrimary(current: ClaimUiState) {
            val started = current.start?.evidenceId?.isNotBlank() == true
            when (current.proof) {
                ClaimProof.RegistryPhone, ClaimProof.CatalogPhone ->
                    if (started) verify() else sendPhone(current.start?.channel ?: CHANNEL_SMS)
                ClaimProof.DomainEmail -> if (started) verify() else sendEmail()
                ClaimProof.DnsTxt -> if (started) verify() else startDns()
                ClaimProof.MailCode -> if (started) verify() else sendMail()
                ClaimProof.Document, null -> tryAnotherWay()
            }
        }

        private fun chromeFor(state: ClaimUiState): WizardChrome {
            val step = if (state.page == ClaimPage.Confirm) 2 else 1
            return WizardChrome(
                title = if (state.existingBusinessId != null) "Claim your business" else "Create business",
                progressLabel = WizardProgressLabel.StepOf(current = step, total = TOTAL_STEPS),
                progressFraction = step.toFloat() / TOTAL_STEPS,
                leading =
                    when {
                        state.page == ClaimPage.Find -> WizardLeadingControl.Close
                        state.page == ClaimPage.Confirm && state.verified -> WizardLeadingControl.Close
                        else -> WizardLeadingControl.Back
                    },
                primaryCtaLabel = ClaimCopy.primaryLabel(state),
                primaryCtaEnabled = primaryEnabled(state),
                secondaryCta = ClaimCopy.secondaryLabel(state)?.let { WizardSecondaryCta(label = it, testTag = "businessClaim.secondary") },
                isSubmitting = state.creating || state.verifying || state.publishing || (state.sending && state.page != ClaimPage.Prove),
                dirty = state.page == ClaimPage.Confirm || state.query.isNotBlank(),
                showsProgressBar = true,
                primaryCtaTestTag = "businessClaim.primary",
                showsPrimaryCta = state.page != ClaimPage.Find,
            )
        }

        private fun primaryEnabled(state: ClaimUiState): Boolean =
            when (state.page) {
                ClaimPage.Find -> true
                ClaimPage.IsThisYou -> state.pickedRefusal?.code != CODE_RECORD_LINKED && !state.creating
                ClaimPage.Prove -> proveEnabled(state)
                ClaimPage.OtherWays -> state.otherChoice != null
                ClaimPage.Confirm -> state.form != null && !state.publishing && state.form.name.value.isNotBlank()
            }

        private fun proveEnabled(state: ClaimUiState): Boolean {
            val started = state.start?.evidenceId?.isNotBlank() == true
            return when (state.proof) {
                ClaimProof.RegistryPhone, ClaimProof.CatalogPhone ->
                    if (started) state.codeComplete && !state.verifying else !state.sending && !state.sendsExhausted
                ClaimProof.DomainEmail ->
                    if (started) state.codeComplete && !state.verifying else state.email.contains('@') && !state.sending
                ClaimProof.DnsTxt -> !state.sending && !state.verifying
                ClaimProof.MailCode -> if (started) state.codeComplete && !state.verifying else !state.sending
                ClaimProof.Document, null -> true
            }
        }

        /** The code sent for [picked] by [proof], if it is still good. */
        private fun liveCode(
            proof: ClaimProof,
            picked: BusinessFindResult,
        ): ClaimStartResponse? {
            val sent = codeStart?.takeIf { codeStartFor == picked.candidateId && ClaimProof.from(it.method) == proof } ?: return null
            val expired = sent.expiresAt?.let { runCatching { Instant.parse(it).isBefore(Instant.now()) }.getOrNull() } == true
            return sent.takeIf { it.evidenceId.isNotBlank() && !expired }
        }

        companion object {
            /** Nav arg: the business the banner claims. */
            const val EXISTING_BUSINESS_KEY = "claimBusinessId"

            /** Nav arg: the listing a business map card claims (`cat:<pantopus_id>`), and its name for Find's box. */
            const val CLAIM_CANDIDATE_KEY = "claimCandidateId"
            const val CLAIM_NAME_KEY = "claimName"

            const val CHANNEL_SMS = "sms"
            const val CHANNEL_CALL = "call"
            const val CODE_RECORD_LINKED = "record_linked"
            const val CODE_NO_PHONE = "no_phone_on_record"
            const val CODE_COULD_NOT_SEND = "could_not_send"
            const val CODE_WRONG = "wrong_code"
            const val CODE_EXPIRED = "code_expired"
            const val CODE_TOO_MANY_CODES = "too_many_codes"
            const val CODE_TOO_MANY_TRIES = "too_many_tries"
            const val CODE_UNAVAILABLE = "proof_unavailable"
            const val CODE_NOT_FOUND_YET = "not_found_yet"
            const val SUPPORT_URL = "mailto:support@pantopus.com"
            private const val COULD_NOT_SAVE = "We couldn't save your business just now. Please try again."

            // A code the server no longer knows (404 not_found) is as dead as an expired one: a new one is asked for.
            private val DEAD_CODE = setOf(CODE_EXPIRED, CODE_TOO_MANY_TRIES, "not_found")
            private const val DAY_LIMIT_S = 60 * 60
            private const val TOTAL_STEPS = 2
            private const val GATE_TIMEOUT_MS = 2_000L
            private const val SEARCH_DEBOUNCE_MS = 300L
            private const val ENRICH_WAIT_MS = 6_000L
            private const val DEFAULT_RESEND_S = 45
            private const val MS = 1_000L
            private const val MIN_QUERY = 2
            private const val MAX_QUERY = 100
            private const val MAX_WEBSITE = 300
            private const val MAX_NAME = 100
            private const val MAX_CATEGORY = 50
            private const val MAX_PHONE = 30
            private const val MAX_EMAIL = 200
            private const val MIN_USERNAME = 3
            private const val MAX_USERNAME_BASE = 34
            private const val USERNAME_TRIES = 6
            private const val RANDOM_SUFFIX = 10_000L
            private const val SUFFIX_DIGITS = 4

            /** A registry result whose record holds no phone: K5's "no phone on record" on K2. */
            fun noPhoneOnRecord(state: ClaimUiState): Boolean {
                val picked = state.picked ?: return false
                return picked.source == "public_record" && !picked.availableProofs.contains(ClaimProof.RegistryPhone.wire)
            }

            private fun recordLinked(supportUrl: String?): ClaimRefusal =
                ClaimRefusal(
                    code = CODE_RECORD_LINKED,
                    message =
                        "Someone has already proved this business is theirs. " +
                            "If it's yours, write to us and a person will look into it.",
                    supportUrl = supportUrl,
                )

            /**
             * Which id a proof's start takes: a state record's id for its phone, the listing's for a listing's phone,
             * and the result's own id (with the folded-in sources) otherwise.
             */
            fun idsFor(
                picked: BusinessFindResult?,
                proof: ClaimProof,
            ): Pair<String?, String?> {
                val all = listOfNotNull(picked?.candidateId) + picked?.also.orEmpty().mapNotNull { it.candidateId }
                val record = all.firstOrNull { it.startsWith(RECORD_PREFIX) }?.removePrefix(RECORD_PREFIX)
                val listing = all.firstOrNull { !it.startsWith(RECORD_PREFIX) }
                return when (proof) {
                    ClaimProof.RegistryPhone -> record to null
                    ClaimProof.CatalogPhone -> null to listing
                    else -> record to listing
                }
            }

            private const val RECORD_PREFIX = "rec:"
        }
    }
