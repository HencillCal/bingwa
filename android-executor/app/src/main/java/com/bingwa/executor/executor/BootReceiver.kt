package com.bingwa.executor.executor

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.bingwa.executor.api.DeviceApi

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (!DeviceApi(context).isConfigured) return
        ExecutorService.start(context)
    }
}
