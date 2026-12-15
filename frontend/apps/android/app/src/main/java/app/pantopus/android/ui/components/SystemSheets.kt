@file:Suppress("MatchingDeclarationName", "TooManyFunctions")

package app.pantopus.android.ui.components

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.service.chooser.ChooserResult
import androidx.activity.compose.ManagedActivityResultLauncher
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.PickContact
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import app.pantopus.android.BuildConfig
import java.util.UUID

/**
 * P6.6 — system surfaces port of iOS `Core/Design/Components/SystemSheets.swift`.
 *
 * iOS leans on `UIActivityViewController` (share) +
 * `MFMailComposeViewController` (mail) + `CNContactPickerViewController`
 * (contact picker). The Android equivalents are intent-based:
 *   - share  → `Intent.ACTION_SEND` chooser
 *   - mail   → `Intent.ACTION_SENDTO` with `mailto:` URI (falls back to
 *              plain share when no mail app is installed)
 *   - picker → `ActivityResultContracts.PickContact` (no runtime
 *              permission needed; selection runs out-of-process and only
 *              the picked contact is returned to us, matching iOS).
 *
 * The shape of the public API (`MailDraft`, `PickedContact`,
 * `SystemSheetRequest`, `InviteLinks`) mirrors iOS so feature code can be
 * mechanically translated.
 */

// MARK: - Invite copy / links ────────────────────────────────────────────

/**
 * Single source of truth for the invite message and the links shared by
 * every "Invite to Pantopus" / "Find people" surface. An invite carries the
 * person's own link (`InviteShareViewModel`); any other share links to this
 * build's web home page, [siteUrl].
 */
object InviteLinks {
    /** This build's web home page (pantopus.com in production), for a share that isn't an invite or a page of its own. */
    val siteUrl: String get() = BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/')

    /** The existing public train page, using this build's web origin. */
    fun supportTrainUrl(trainId: String): String = BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/') + "/support-trains/${Uri.encode(trainId)}"

    /** A public web page such as `/terms`, using this build's web origin. */
    fun publicPageUrl(path: String): String = BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/') + path

    /** A business's public page (web `/b/:username`), which the app also opens. */
    fun businessUrl(username: String): String = publicPageUrl("/b/${Uri.encode(username)}")

    /** Paying a business at its counter (web `/pay/b/:username`). */
    fun counterUrl(username: String): String = publicPageUrl("/pay/b/${Uri.encode(username)}")

    /** A person's public profile (web `/u/:username`, the link web's own profile Share uses). */
    fun profileUrl(username: String): String = publicPageUrl("/u/${Uri.encode(username)}")

    /** The profile with sources' main link, `pantopus.com/<username>` (web `(site)/[username]`). */
    fun profilePageUrl(username: String): String = publicPageUrl("/${Uri.encode(username)}")

    /** A link for one purpose, `pantopus.com/<username>/v/<key>`; the key is the owner's to share, never to log. */
    fun profileKeyUrl(
        username: String,
        key: String,
    ): String = publicPageUrl("/${Uri.encode(username)}/v/${Uri.encode(key)}")

    /**
     * "List your business" for a business that isn't on Pantopus, sent from the customer's own phone (founder,
     * December 8). The name rides after the `#`, which browsers never send to a server, and the page fills it in.
     */
    fun businessInviteUrl(name: String): String {
        val clean = name.trim().take(BUSINESS_NAME_MAX)
        return publicPageUrl("/list-your-business") + if (clean.isEmpty()) "" else "#name=${Uri.encode(clean)}"
    }

    const val BUSINESS_INVITE_MESSAGE = "You should be on Pantopus. Make your free business page here:"

    private const val BUSINESS_NAME_MAX = 100

    /** The invite's words; the person's own link follows them when it is shared. */
    const val INVITE_MESSAGE =
        "Join me on Pantopus — everything about your home, trusted home help and your whole household in one place."
}

// MARK: - Mail compose ───────────────────────────────────────────────────

/**
 * Draft payload for the system mail composer. Carries a [mailtoUri]
 * fallback for devices with no configured Mail account.
 */
data class MailDraft(
    val subject: String,
    val body: String,
    val recipients: List<String> = emptyList(),
) {
    /**
     * `mailto:…` string for [Intent.ACTION_SENDTO]. Recipients are
     * comma-joined per RFC 6068. Pure string so unit tests don't need the
     * Android URI runtime.
     */
    val mailtoUriString: String
        get() {
            val to = recipients.joinToString(",") { percentEncode(it) }
            val query =
                buildString {
                    append("?subject=").append(percentEncode(subject))
                    append("&body=").append(percentEncode(body))
                }
            return "mailto:$to$query"
        }

    /** [mailtoUriString] wrapped in a [Uri] for `Intent.ACTION_SENDTO`. */
    val mailtoUri: Uri get() = Uri.parse(mailtoUriString)
}

/**
 * RFC 3986 percent-encoding that matches `Uri.encode(s)` byte-for-byte
 * for the characters that appear in subject / body / email fields.
 * Kept pure-Kotlin so it stays unit-testable on the JVM.
 */
internal fun percentEncode(value: String): String =
    java.net.URLEncoder
        .encode(value, Charsets.UTF_8.name())
        // URLEncoder uses application/x-www-form-urlencoded; convert
        // back to RFC 3986 (`Uri.encode` flavour) by undoing the
        // form-encoding quirks.
        .replace("+", "%20")
        .replace("*", "%2A")
        .replace("%7E", "~")

// MARK: - Contact picker ─────────────────────────────────────────────────

/** A contact the user selected from the system picker. */
data class PickedContact(
    val name: String,
    val phone: String?,
    val email: String?,
)

/**
 * Activity-result launcher that opens the system contacts picker and
 * delivers a [PickedContact] (or `null` if the user backed out).
 *
 * Compose-friendly wrapper around `ActivityResultContracts.PickContact`.
 * No `READ_CONTACTS` permission needed — the picker runs out-of-process
 * and only returns the chosen contact.
 *
 * ```kotlin
 * val picker = rememberContactPicker { contact ->
 *     contact?.let(viewModel::onContactPicked)
 * }
 * Button(onClick = { picker.launch(null) }) { Text("Find people") }
 * ```
 */
@Composable
fun rememberContactPicker(onPicked: (PickedContact?) -> Unit = {}): ManagedActivityResultLauncher<Void?, Uri?> {
    val context = LocalContext.current
    return rememberLauncherForActivityResult(PickContact()) { uri ->
        if (uri == null) {
            onPicked(null)
        } else {
            onPicked(readContact(context, uri))
        }
    }
}

private fun readContact(
    context: Context,
    uri: Uri,
): PickedContact? {
    val projection =
        arrayOf(
            ContactsContract.Contacts.DISPLAY_NAME,
            ContactsContract.Contacts._ID,
        )
    context.contentResolver.query(uri, projection, null, null, null)?.use { cursor ->
        if (!cursor.moveToFirst()) return null
        val name = cursor.getString(0).orEmpty()
        val contactId = cursor.getString(1).orEmpty()
        val phone = readPhone(context, contactId)
        val email = readEmail(context, contactId)
        return PickedContact(name = name, phone = phone, email = email)
    }
    return null
}

private fun readPhone(
    context: Context,
    contactId: String,
): String? {
    val phoneProjection = arrayOf(ContactsContract.CommonDataKinds.Phone.NUMBER)
    val selection = ContactsContract.CommonDataKinds.Phone.CONTACT_ID + " = ?"
    context.contentResolver
        .query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            phoneProjection,
            selection,
            arrayOf(contactId),
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) return cursor.getString(0)
        }
    return null
}

private fun readEmail(
    context: Context,
    contactId: String,
): String? {
    val emailProjection = arrayOf(ContactsContract.CommonDataKinds.Email.ADDRESS)
    val selection = ContactsContract.CommonDataKinds.Email.CONTACT_ID + " = ?"
    context.contentResolver
        .query(
            ContactsContract.CommonDataKinds.Email.CONTENT_URI,
            emailProjection,
            selection,
            arrayOf(contactId),
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) return cursor.getString(0)
        }
    return null
}

// MARK: - Share + mail invocations ───────────────────────────────────────

/** Reports a chosen target (or Copy on Android 15+), never a dismissed sharesheet. */
@Composable
fun rememberShareTextWithCompletion(): (String, () -> Unit) -> Boolean {
    val context = LocalContext.current
    val action = remember { "${context.packageName}.SHARE_RESULT.${UUID.randomUUID()}" }
    var completion by remember { mutableStateOf<(() -> Unit)?>(null) }
    val sender =
        remember(context, action) {
            PendingIntent.getBroadcast(
                context,
                0,
                Intent(action).setPackage(context.packageName),
                PendingIntent.FLAG_CANCEL_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0),
            )
        }
    DisposableEffect(context, sender) {
        val receiver =
            object : BroadcastReceiver() {
                override fun onReceive(
                    context: Context?,
                    intent: Intent?,
                ) {
                    if (intent?.isCompletedShare() != true) return
                    val callback = completion
                    completion = null
                    callback?.invoke()
                }
            }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        onDispose {
            completion = null
            context.unregisterReceiver(receiver)
            sender.cancel()
        }
    }
    return { text, onCompleted ->
        completion = onCompleted
        val send = Intent(Intent.ACTION_SEND).setType(TEXT_PLAIN).putExtra(Intent.EXTRA_TEXT, text)
        try {
            context.startActivity(Intent.createChooser(send, "Share post", sender.intentSender))
            true
        } catch (_: ActivityNotFoundException) {
            completion = null
            false
        } catch (_: SecurityException) {
            completion = null
            false
        }
    }
}

private fun Intent.isCompletedShare(): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        val result = IntentCompat.getParcelableExtra(this, Intent.EXTRA_CHOOSER_RESULT, ChooserResult::class.java)
        if (result != null) {
            return result.type == ChooserResult.CHOOSER_RESULT_COPY || result.type == ChooserResult.CHOOSER_RESULT_SELECTED_COMPONENT
        }
    }
    return IntentCompat.getParcelableExtra(this, Intent.EXTRA_CHOSEN_COMPONENT, ComponentName::class.java) != null
}

/** Fire the system share sheet for plain text ([Intent.ACTION_SEND]). */
fun Context.shareText(
    text: String,
    chooserTitle: String = DEFAULT_SHARE_TITLE,
) {
    val intent =
        Intent(Intent.ACTION_SEND).apply {
            type = TEXT_PLAIN
            putExtra(Intent.EXTRA_TEXT, text)
        }
    startActivity(Intent.createChooser(intent, chooserTitle))
}

/** Fire the system share sheet for a `content://` file. */
fun Context.shareFile(
    uri: Uri,
    mimeType: String,
    chooserTitle: String = DEFAULT_SHARE_TITLE,
) {
    val intent =
        Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    startActivity(Intent.createChooser(intent, chooserTitle))
}

/**
 * Open the system mail composer with the provided draft. Falls back to
 * [shareText] (subject + body) when no mail app is configured.
 */
fun Context.composeMail(draft: MailDraft) {
    val intent = Intent(Intent.ACTION_SENDTO, draft.mailtoUri)
    try {
        startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        shareText("${draft.subject}\n\n${draft.body}")
    }
}

/**
 * Legacy positional overload kept so existing call sites (`composeEmail(
 * subject, body, recipient)`) don't need a refactor while the codebase
 * migrates to [MailDraft].
 */
fun Context.composeEmail(
    subject: String,
    body: String,
    recipient: String? = null,
) {
    val draft =
        MailDraft(
            subject = subject,
            body = body,
            recipients = recipient?.let { listOf(it) }.orEmpty(),
        )
    composeMail(draft)
}

// MARK: - SystemSheetRequest (share / mail) ──────────────────────────────

/**
 * A single request payload covering the two iOS-style sheet surfaces.
 * Mirrors iOS `SystemSheetRequest` so feature view-models can model
 * "what would I show next" without owning the dispatch path.
 *
 * On Android there's no equivalent of iOS's `.sheet(item:)` modifier
 * driving a single sheet for both — we just dispatch via [launchOn].
 */
sealed interface SystemSheetRequest {
    data class Share(
        val text: String,
        val title: String = DEFAULT_SHARE_TITLE,
    ) : SystemSheetRequest

    data class ShareFile(
        val uri: Uri,
        val mimeType: String,
        val title: String = DEFAULT_SHARE_TITLE,
    ) : SystemSheetRequest

    data class Mail(
        val draft: MailDraft,
    ) : SystemSheetRequest
}

/** Helper composable that remembers a context-bound dispatcher. */
@Composable
fun rememberSystemSheetDispatcher(): (SystemSheetRequest) -> Unit {
    val context = LocalContext.current
    return remember(context) {
        { request -> request.launchOn(context) }
    }
}

/** Dispatch this request to the platform. */
fun SystemSheetRequest.launchOn(context: Context) {
    when (this) {
        is SystemSheetRequest.Share -> context.shareText(text, title)
        is SystemSheetRequest.ShareFile -> context.shareFile(uri, mimeType, title)
        is SystemSheetRequest.Mail -> context.composeMail(draft)
    }
}

private const val TEXT_PLAIN = "text/plain"
private const val DEFAULT_SHARE_TITLE = "Share"
