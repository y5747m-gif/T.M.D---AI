package ai.asu.octopus

import android.app.Application

class AsuApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        AsuHolder.controller = Controller(this)
    }
}
