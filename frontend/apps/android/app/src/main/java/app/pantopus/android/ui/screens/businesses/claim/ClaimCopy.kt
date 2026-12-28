package app.pantopus.android.ui.screens.businesses.claim

import app.pantopus.android.data.api.models.businesses.BusinessFindResult
import app.pantopus.android.data.businesses.ClaimProof
import app.pantopus.android.data.businesses.ClaimRefusal
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_COULD_NOT_SEND
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_EXPIRED
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_NOT_FOUND_YET
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_RECORD_LINKED
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_TOO_MANY_CODES
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_TOO_MANY_TRIES
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_UNAVAILABLE
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel.Companion.CODE_WRONG

/** The claim flow's words, from boards K1–K6 (the same on the web and iOS where the boards give them). */
@Suppress("TooManyFunctions") // one sentence-builder per board part
internal object ClaimCopy {
    fun primaryLabel(state: ClaimUiState): String =
        when (state.page) {
            ClaimPage.Find -> if (state.existingBusinessId != null) "Prove it another way" else "Mine isn't here. Enter it myself"
            ClaimPage.IsThisYou ->
                when {
                    BusinessClaimViewModel.noPhoneOnRecord(state) -> "Prove it another way"
                    state.asksNameFirst -> "Yes, it's this business"
                    else -> "This is my business"
                }
            ClaimPage.Prove -> provePrimary(state)
            ClaimPage.OtherWays ->
                when (state.otherChoice) {
                    ClaimProof.DomainEmail -> "Continue with email"
                    ClaimProof.DnsTxt -> "Continue with your website"
                    ClaimProof.MailCode -> "Continue with a postcard"
                    ClaimProof.Document -> "Upload a document"
                    ClaimProof.RegistryPhone, ClaimProof.CatalogPhone -> "Text me a code"
                    null -> "Continue"
                }
            ClaimPage.Confirm -> if (state.alreadyPublished) "Save" else "Publish"
        }

    private fun provePrimary(state: ClaimUiState): String {
        val started = state.start?.evidenceId?.isNotBlank() == true
        return when (state.proof) {
            ClaimProof.RegistryPhone, ClaimProof.CatalogPhone ->
                when {
                    started -> "Confirm"
                    state.refusal?.code == CODE_EXPIRED || state.refusal?.code == CODE_TOO_MANY_TRIES -> "Send a new code"
                    else -> "Send the code"
                }
            ClaimProof.DomainEmail -> if (started) "Confirm" else "Email me a code"
            ClaimProof.DnsTxt -> if (started) "Check now" else "Show me what to add"
            ClaimProof.MailCode -> if (started) "Confirm" else "Mail me a code"
            ClaimProof.Document, null -> "Try another way"
        }
    }

    fun secondaryLabel(state: ClaimUiState): String? =
        when (state.page) {
            ClaimPage.Find -> if (state.existingBusinessId != null) "Prove it another way" else "Mine isn't here. Enter it myself"
            ClaimPage.IsThisYou -> "Not mine"
            ClaimPage.Prove -> if (state.proof == ClaimProof.MailCode && state.start != null) "Skip for now" else null
            ClaimPage.OtherWays ->
                when {
                    state.cameFrom?.isPhone == true -> "Back to the phone code"
                    state.cameFrom == ClaimProof.DomainEmail -> "Back to the email code"
                    else -> "Skip for now"
                }
            ClaimPage.Confirm -> if (state.alreadyPublished) null else "Save as draft"
        }

    /** K4's banner title, "Verified with …": the record for its phone, else what the proof was (as on the web). */
    fun verifiedWith(
        proof: ClaimProof?,
        picked: BusinessFindResult?,
    ): String? =
        when (proof) {
            ClaimProof.RegistryPhone -> picked?.sourceLabel
            ClaimProof.CatalogPhone -> "its business listing"
            ClaimProof.DomainEmail -> "your domain email"
            ClaimProof.DnsTxt -> "your website"
            ClaimProof.MailCode -> "a mailed code"
            ClaimProof.Document, null -> null
        }

    /** Over the state's lines. The public page gets them only once a proof links the record: skipped, they wait for it. */
    fun officialTitle(verified: Boolean): String = if (verified) "Shown on your page" else "Shown once you prove it's yours"

    /** K4's banner line: how the proof matched, then "<name> is yours." */
    fun verifiedText(
        proof: ClaimProof?,
        name: String,
    ): String {
        val how =
            when (proof) {
                ClaimProof.DnsTxt -> "The code on your website matched."
                ClaimProof.MailCode -> "The postcard's code matched."
                ClaimProof.DomainEmail -> "The code we emailed matched."
                else -> "The code matched."
            }
        return "$how $name is yours."
    }

    const val NONPROFIT_VERIFIED = "The IRS exempt organizations list confirms it's a 501(c)(3) nonprofit."

    /** K1's row badge: "State record · Washington L&I", "Business listing", "On the map". */
    fun badge(result: BusinessFindResult): String =
        when (result.source) {
            "public_record" -> "State record · ${result.sourceLabel ?: "Public record"}"
            "map_place" -> "On the map"
            else -> result.sourceLabel ?: "Business listing"
        }

    /** Where the picked result comes from, under "Is this you?". */
    fun foundIn(picked: BusinessFindResult): String =
        when {
            picked.isFromWebsite -> "We read this on your website. You can change any of it later."
            picked.source == "public_record" -> "We found this in ${picked.sourceLabel ?: "public records"}."
            picked.source == "map_place" -> "We found this place on the map."
            else -> "We found this business listing."
        }

    /** "Camas, WA · General contractor". */
    fun rowDetail(result: BusinessFindResult): String =
        listOfNotNull(
            listOfNotNull(result.city, result.state).filter { it.isNotBlank() }.joinToString(", ").takeIf { it.isNotBlank() },
            result.category?.takeIf { it.isNotBlank() } ?: kindLabel(result.kind),
        ).joinToString(" · ")

    fun kindLabel(kind: String?): String? =
        when (kind) {
            "contractor_licence" -> "Contractor"
            "nonprofit" -> "Nonprofit"
            "health_credential" -> "Health provider"
            "carrier" -> "Mover or carrier"
            "registration" -> "Registered business"
            "childcare_licence" -> "Childcare"
            "liquor_licence" -> "Licensed to serve alcohol"
            else -> null
        }

    /** "Active since 2014", "Active". */
    fun status(result: BusinessFindResult): String? {
        val word = result.status?.lowercase()?.replaceFirstChar { it.uppercase() } ?: return null
        return result.since?.let { "$word since $it" } ?: word
    }

    /** K2's blue note: how the fastest proof works. */
    fun howWeProve(state: ClaimUiState): String? {
        val picked = state.picked ?: return null
        return when (state.proofs.firstOrNull { it != ClaimProof.Document }) {
            ClaimProof.RegistryPhone ->
                "To prove it's yours, we'll text a code to the phone ${picked.sourceLabel ?: "the state"} has on record. " +
                    "It takes about a minute."
            ClaimProof.CatalogPhone -> "To prove it's yours, we'll text a code to the phone on this listing. It takes about a minute."
            ClaimProof.DomainEmail ->
                "To prove it's yours, we'll email a code to an address at ${picked.websiteDomain ?: "your website's domain"}."
            ClaimProof.DnsTxt -> "To prove it's yours, you'll add a short line to ${picked.websiteDomain ?: "your website"}."
            ClaimProof.MailCode -> "To prove it's yours, we'll mail a code to the business's address. It takes about a week."
            ClaimProof.Document, null ->
                if (picked.isFromWebsite) {
                    "Next, look over the page we filled in. It gets the Verified mark later, once you upload your license or registration."
                } else {
                    "To prove it's yours, upload your license or registration. A person at Pantopus checks it."
                }
        }
    }

    /** K5, each refusal in one plain sentence with the next thing to do. */
    fun refusal(
        refusal: ClaimRefusal,
        state: ClaimUiState,
    ): String =
        // The server's own sentence when it gave one (as the web), except a wrong code, whose "N tries left" is built here.
        refusal.message.takeIf { refusal.code != null && refusal.code != CODE_WRONG && it.isNotBlank() }
            ?: codeRefusal(refusal, state)
            ?: proofRefusal(refusal, state)

    /** The refusals about sending and typing a code. */
    private fun codeRefusal(
        refusal: ClaimRefusal,
        state: ClaimUiState,
    ): String? =
        when (refusal.code) {
            CODE_RECORD_LINKED ->
                "Someone has already proved this business is theirs. If it's yours, write to us and a person will look into it."
            BusinessClaimViewModel.CODE_NO_PHONE ->
                "${state.picked?.sourceLabel ?: "The state"} has no phone on this record, so we can't text you a code. " +
                    "You can still prove it another way."
            CODE_COULD_NOT_SEND ->
                if (state.start?.channel == BusinessClaimViewModel.CHANNEL_CALL || state.proof == ClaimProof.DomainEmail) {
                    "We couldn't send the code just now. That didn't use up one of your codes."
                } else {
                    "We couldn't send the text just now. That didn't use up one of your codes."
                }
            CODE_WRONG ->
                refusal.triesLeft?.let { left ->
                    "That code doesn't match. $left ${if (left == 1) "try" else "tries"} left."
                } ?: "That code doesn't match."
            CODE_EXPIRED ->
                if (state.proof == ClaimProof.MailCode) {
                    "That code ran out. A mailed code is good for 30 days."
                } else {
                    "That code ran out. Codes are good for 10 minutes."
                }
            CODE_TOO_MANY_CODES ->
                "You've asked for 3 codes today, which is the limit. You can ask again tomorrow, or prove it another way now."
            CODE_TOO_MANY_TRIES -> "That code stopped working after five wrong tries. Ask for a new one, or prove it another way."
            else -> null
        }

    /** The refusals about a way to prove it that doesn't fit this business. */
    private fun proofRefusal(
        refusal: ClaimRefusal,
        state: ClaimUiState,
    ): String =
        when (refusal.code) {
            CODE_UNAVAILABLE -> "This way to prove it isn't available right now. Try another way."
            CODE_NOT_FOUND_YET ->
                "We didn't find it yet. Changes to a website or its DNS can take a few minutes to show, so check again soon."
            "free_email_domain" ->
                "Use an address at ${state.picked?.websiteDomain ?: "your business's domain"}. Free mail like Gmail doesn't count."
            "domain_mismatch" -> "That address isn't at ${state.picked?.websiteDomain ?: "your business's domain"}."
            // A chain's shared website can't prove one location: the server's own sentence says so.
            "no_domain_on_record" -> refusal.message
            "no_street_for_mail", "home_address" -> "We can't mail a code to this business's address. Try another way."
            else -> refusal.message
        }

    /** K6's options, in the order `available_proofs` gives, with the document always last. */
    fun otherWayTitle(proof: ClaimProof): String =
        when (proof) {
            ClaimProof.RegistryPhone, ClaimProof.CatalogPhone -> "A code by text or call"
            ClaimProof.DomainEmail -> "Email at your domain"
            ClaimProof.DnsTxt -> "A line on your website"
            ClaimProof.MailCode -> "A code in the mail"
            ClaimProof.Document -> "A document"
        }

    fun otherWayDetail(
        proof: ClaimProof,
        state: ClaimUiState,
    ): String {
        val domain = state.picked?.websiteDomain
        return when (proof) {
            ClaimProof.RegistryPhone -> "To the phone ${state.picked?.sourceLabel ?: "the state"} has on record."
            ClaimProof.CatalogPhone -> "To the phone on the business listing."
            ClaimProof.DomainEmail ->
                "We send a code to an address at ${domain ?: "your website's domain"}. Free mail like Gmail doesn't count."
            ClaimProof.DnsTxt ->
                "Add a short line to ${domain ?: "your website"}'s DNS or home page. For sites without email at the domain."
            ClaimProof.MailCode -> "A postcard with a code goes to your business address. About a week."
            ClaimProof.Document -> "Upload your license or registration. A person at Pantopus checks it."
        }
    }

    const val OTHER_WAYS_NOTE =
        "An email or mailed code verifies you when a public record or listing names the same domain or address. " +
            "If none does, your page isn't marked verified."
}
