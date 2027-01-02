package app.pantopus.android.di

import app.pantopus.android.data.api.services.BusinessResourcesApi
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import retrofit2.Retrofit
import javax.inject.Singleton

/** The API of a business's rooms and equipment, on the same Retrofit as the rest (`NetworkModule` is full). */
@Module
@InstallIn(SingletonComponent::class)
object BusinessResourcesNetworkModule {
    @Provides
    @Singleton
    fun provideBusinessResourcesApi(retrofit: Retrofit): BusinessResourcesApi = retrofit.create(BusinessResourcesApi::class.java)
}
