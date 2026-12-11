package io.github.fei2411.dsbot.system

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/** Registers Anbot's Android updater and notification native modules via React Native's interop layer. */
class AnbotAndroidPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      AnbotUpdaterModule.NAME -> AnbotUpdaterModule(reactContext)
      AnbotNotificationsModule.NAME -> AnbotNotificationsModule(reactContext)
      else -> null
    }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      AnbotUpdaterModule.NAME to ReactModuleInfo(
        AnbotUpdaterModule.NAME,
        AnbotUpdaterModule::class.java.name,
        false,
        false,
        false,
        false,
      ),
      AnbotNotificationsModule.NAME to ReactModuleInfo(
        AnbotNotificationsModule.NAME,
        AnbotNotificationsModule::class.java.name,
        false,
        false,
        false,
        false,
      ),
    )
  }
}
