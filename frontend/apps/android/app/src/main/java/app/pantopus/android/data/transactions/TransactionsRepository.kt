package app.pantopus.android.data.transactions

import app.pantopus.android.data.api.models.transactions.TransactionsPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.TransactionsApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps [TransactionsApi]. */
@Singleton
open class TransactionsRepository
    @Inject
    constructor(
        private val api: TransactionsApi,
    ) {
        open suspend fun page(
            filter: String,
            kind: String? = null,
            cursor: String? = null,
        ): NetworkResult<TransactionsPageDto> = safeApiCall { api.page(filter, kind, cursor) }
    }
