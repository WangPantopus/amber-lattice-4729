package app.pantopus.android.data.profile

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * Holding two phones together (board 18): this phone answering as an NFC card, and the words the two phones say to each
 * other. The card holds the handshake's code as the server sent it, the text its QR code carries, and nothing that names
 * the person or the phone. NFC reaches a few centimetres, which is the proof the phones were side by side, as reading the
 * code off the screen is.
 *
 * Two commands, the same on the iPhone (`HandshakeCardCommands` in ProfileHandshakeTouch.swift):
 * - SELECT [AID]: `9000` while a code is offered, else `6A82`, what a phone without the app answers.
 * - GET DATA (`80 CA 00 00 00`): the code, then `9000`.
 */
object HandshakeCard {
    /** A proprietary application id (it starts with F): F0 "PANTOPUSH1". In res/xml/handshake_card.xml too. */
    const val AID = "F050414E544F5055534831"

    /** Set only while the handshake sheet is on screen showing a code. */
    @Volatile
    private var code: String? = null

    @Volatile
    private var onServed: (() -> Unit)? = null

    @Volatile
    private var onSpokenTo: (() -> Unit)? = null

    /** Another phone chose this card and hasn't left (the service runs on the main thread). */
    private var selected = false

    /** Answers with [text] until [withdraw]; a new code replaces the one before. */
    fun offer(text: String?) {
        code = text
    }

    fun listen(
        onSpokenTo: () -> Unit,
        onServed: () -> Unit,
    ) {
        this.onSpokenTo = onSpokenTo
        this.onServed = onServed
    }

    fun withdraw() {
        code = null
        onServed = null
        onSpokenTo = null
        selected = false
    }

    /** This phone's answer to another phone's command. */
    fun answer(command: ByteArray): ByteArray {
        val offered = code
        return when {
            command.startsWith(SELECT) -> {
                selected = offered != null
                if (selected) {
                    onSpokenTo?.invoke()
                    OK
                } else {
                    NOT_HERE
                }
            }
            command.contentEquals(GET_CODE) && selected && offered != null -> {
                onServed?.invoke()
                offered.toByteArray(Charsets.US_ASCII) + OK
            }
            else -> REFUSED
        }
    }

    fun leave() {
        selected = false
    }

    /** Reads the other phone's code: [send] puts a command to it and gives its answer. Null when it offers none. */
    fun read(send: (ByteArray) -> ByteArray): String? {
        if (!send(SELECT + 0x00).contentEquals(OK)) return null
        val answer = send(GET_CODE)
        if (answer.size <= OK.size || !answer.copyOfRange(answer.size - OK.size, answer.size).contentEquals(OK)) return null
        return String(answer, 0, answer.size - OK.size, Charsets.US_ASCII).takeIf { it.startsWith(CODE_START) }
    }

    private fun ByteArray.startsWith(other: ByteArray): Boolean = size >= other.size && other.indices.all { this[it] == other[it] }

    private fun hex(text: String): ByteArray = text.chunked(2).map { it.toInt(radix = 16).toByte() }.toByteArray()

    private const val CODE_START = "PH1."
    private val SELECT = hex("00A40400" + "%02X".format(AID.length / 2) + AID)
    private val GET_CODE = hex("80CA000000")
    private val OK = hex("9000")
    private val NOT_HERE = hex("6A82")
    private val REFUSED = hex("6985")
}

/** The phone's NFC asks this for [HandshakeCard]'s answers (res/xml/handshake_card.xml). It offers nothing by itself. */
class HandshakeCardService : HostApduService() {
    override fun processCommandApdu(
        commandApdu: ByteArray,
        extras: Bundle?,
    ): ByteArray = HandshakeCard.answer(commandApdu)

    override fun onDeactivated(reason: Int) = HandshakeCard.leave()
}
