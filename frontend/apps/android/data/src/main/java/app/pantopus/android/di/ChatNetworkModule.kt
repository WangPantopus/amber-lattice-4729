package app.pantopus.android.di

import app.pantopus.android.data.api.services.AIApi
import app.pantopus.android.data.api.services.BusinessInboxApi
import app.pantopus.android.data.api.services.CallsApi
import app.pantopus.android.data.api.services.ChatApi
import app.pantopus.android.data.api.services.ChatItemApi
import app.pantopus.android.data.api.services.DealsApi
import app.pantopus.android.data.api.services.GroupChatApi
import app.pantopus.android.data.api.services.LinkPreviewApi
import app.pantopus.android.data.api.services.NeighborMessagesApi
import app.pantopus.android.data.api.services.PersonaDmApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** The APIs that carry messages and calls between people. */
@Module
@InstallIn(SingletonComponent::class)
object ChatNetworkModule {
    @Provides @Singleton
    fun provideChatApi(retrofit: Retrofit): ChatApi = retrofit.create(ChatApi::class.java)

    /** Group chats people start themselves. */
    @Provides @Singleton
    fun provideGroupChatApi(retrofit: Retrofit): GroupChatApi = retrofit.create(GroupChatApi::class.java)

    @Provides @Singleton
    fun provideChatItemApi(retrofit: Retrofit): ChatItemApi = retrofit.create(ChatItemApi::class.java)

    /** Voice calls between two people. */
    @Provides @Singleton
    fun provideCallsApi(retrofit: Retrofit): CallsApi = retrofit.create(CallsApi::class.java)

    @Provides
    @Singleton
    fun provideLinkPreviewApi(retrofit: Retrofit): LinkPreviewApi = retrofit.create(LinkPreviewApi::class.java)

    @Provides @Singleton
    fun provideAIApi(retrofit: Retrofit): AIApi = retrofit.create(AIApi::class.java)

    /** What a job includes, Compare bids and the deal agent. */
    @Provides @Singleton
    fun provideDealsApi(retrofit: Retrofit): DealsApi = retrofit.create(DealsApi::class.java)

    /** Business-side inbox — rooms addressed to the business + matched posts. */
    @Provides @Singleton
    fun provideBusinessInboxApi(retrofit: Retrofit): BusinessInboxApi = retrofit.create(BusinessInboxApi::class.java)

    @Provides
    @Singleton
    fun provideNeighborMessagesApi(retrofit: Retrofit): NeighborMessagesApi = retrofit.create(NeighborMessagesApi::class.java)

    @Provides
    @Singleton
    fun providePersonaDmApi(retrofit: Retrofit): PersonaDmApi = retrofit.create(PersonaDmApi::class.java)
}
