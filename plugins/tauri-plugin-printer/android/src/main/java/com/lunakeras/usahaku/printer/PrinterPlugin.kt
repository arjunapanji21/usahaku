package com.lunakeras.usahaku.printer

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import android.view.WindowManager
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Args for [PrinterPlugin.printBytes]. Field names match the JSON
 *  payload sent from Rust (`data_base64`, `timeout_ms`). */
@InvokeArg
class PrintArgs {
    lateinit var address: String
    lateinit var data_base64: String
    var timeout_ms: Long = 10_000
}

/** Args for [PrinterPlugin.setBrightness]. */
@InvokeArg
class BrightnessArgs {
    var enabled: Boolean = false
}

/**
 * UsahaKu printer + QRIS-display plugin.
 *
 * Printing is paired-devices-only by design: the merchant pairs the
 * thermal printer once in Android Settings, this plugin lists bonded
 * devices and connects over the standard Serial Port Profile UUID.
 * No discovery is ever started, so BLUETOOTH_SCAN / location are not
 * needed; Android 12+ runtime permission is BLUETOOTH_CONNECT only
 * (declared below for Tauri's checkPermissions/requestPermissions,
 * and in this library's AndroidManifest.xml).
 *
 * Every failure rejects with a stable code + Indonesian message so
 * the app can mark the print-queue job failed with the real reason.
 * A job is only resolved after all ESC/POS bytes were written and
 * flushed to the socket.
 */
@TauriPlugin(
    permissions = [
        Permission(
            strings = [Manifest.permission.BLUETOOTH_CONNECT],
            alias = "bluetooth"
        )
    ]
)
class PrinterPlugin(private val activity: Activity) : Plugin(activity) {

    /** Serializes socket work off the UI/main thread. */
    private val printExecutor = Executors.newSingleThreadExecutor()
    private val printing = AtomicBoolean(false)

    @Volatile
    private var activeSocket: BluetoothSocket? = null

    /* ---------------- helpers ---------------- */

    private fun adapter(): BluetoothAdapter? {
        val manager =
            activity.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    /** Android < 12: legacy install-time BLUETOOTH permission, no
     *  runtime prompt exists. Android 12+: BLUETOOTH_CONNECT. */
    private fun permissionGranted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return activity.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
            PackageManager.PERMISSION_GRANTED
    }

    /** Returns a usable adapter or rejects the invoke with the exact
     *  reason (unsupported / permission / Bluetooth off). */
    private fun requireAdapter(invoke: Invoke): BluetoothAdapter? {
        val adapter = adapter()
        if (adapter == null) {
            invoke.reject(
                "HP ini tidak mendukung Bluetooth, printer thermal tidak bisa dipakai",
                "BLUETOOTH_UNSUPPORTED"
            )
            return null
        }
        if (!permissionGranted()) {
            invoke.reject(
                "Izin Bluetooth belum diberikan. Ketuk Izinkan Bluetooth lalu coba lagi",
                "PERMISSION_DENIED"
            )
            return null
        }
        if (!adapter.isEnabled) {
            invoke.reject(
                "Bluetooth HP mati. Nyalakan Bluetooth lalu coba lagi",
                "BLUETOOTH_OFF"
            )
            return null
        }
        return adapter
    }

    private fun closeQuietly(socket: BluetoothSocket?) {
        try {
            socket?.close()
        } catch (_: IOException) {
            // Already closed/broken: disconnect stays safe and idempotent.
        }
    }

    /* ---------------- commands: state & paired list ---------------- */

    @Command
    fun bluetoothState(invoke: Invoke) {
        val adapter = adapter()
        val result = JSObject()
        result.put("supported", adapter != null)
        result.put("enabled", adapter?.isEnabled == true)
        result.put("permission_granted", permissionGranted())
        result.put("sdk_int", Build.VERSION.SDK_INT)
        invoke.resolve(result)
    }

    @Command
    fun listPaired(invoke: Invoke) {
        val adapter = requireAdapter(invoke) ?: return
        try {
            val devices = JSArray()
            val bonded = adapter.bondedDevices ?: emptySet()
            bonded
                .map { device ->
                    // name/address access can throw SecurityException if
                    // the permission was revoked between check and read.
                    val name = try {
                        device.name
                    } catch (_: SecurityException) {
                        null
                    }
                    Pair(name?.takeIf { it.isNotBlank() } ?: device.address, device.address)
                }
                .sortedBy { it.first.lowercase() }
                .forEach { (name, address) ->
                    val item = JSObject()
                    item.put("name", name)
                    item.put("address", address)
                    devices.put(item)
                }
            val result = JSObject()
            result.put("devices", devices)
            invoke.resolve(result)
        } catch (e: SecurityException) {
            invoke.reject(
                "Izin Bluetooth ditolak Android saat membaca perangkat terpasang",
                "PERMISSION_DENIED"
            )
        } catch (e: Exception) {
            invoke.reject(
                "Gagal membaca daftar perangkat Bluetooth terpasang: ${e.message}",
                "LIST_FAILED"
            )
        }
    }

    /* ---------------- commands: print & disconnect ---------------- */

    @Command
    fun printBytes(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(PrintArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Data cetak tidak terbaca: ${e.message}", "INVALID_ARGS")
            return
        }
        if (!printing.compareAndSet(false, true)) {
            invoke.reject(
                "Printer sedang mencetak struk lain, tunggu sampai selesai",
                "BUSY"
            )
            return
        }
        printExecutor.execute {
            try {
                doPrint(invoke, args)
            } finally {
                printing.set(false)
            }
        }
    }

    private fun doPrint(invoke: Invoke, args: PrintArgs) {
        val adapter = requireAdapter(invoke) ?: return
        val address = args.address.trim().uppercase()
        if (!BluetoothAdapter.checkBluetoothAddress(address)) {
            invoke.reject("Alamat printer tidak valid: $address", "INVALID_ADDRESS")
            return
        }
        val bytes = try {
            Base64.decode(args.data_base64, Base64.DEFAULT)
        } catch (e: IllegalArgumentException) {
            invoke.reject("Data struk rusak (base64 tidak valid)", "INVALID_DATA")
            return
        }
        if (bytes.isEmpty()) {
            invoke.reject("Data struk kosong, tidak ada yang dicetak", "EMPTY_DATA")
            return
        }
        val timeoutMs = args.timeout_ms.coerceIn(3_000, 30_000)
        val device: BluetoothDevice = adapter.getRemoteDevice(address)

        var socket: BluetoothSocket? = null
        try {
            socket = connectWithFallback(invoke, device, timeoutMs) ?: return
            val out = socket.outputStream
            // Small chunks with a brief pause: cheap thermal printers
            // have tiny input buffers and drop bytes when blasted,
            // especially with a 1-bit logo raster at the top.
            var offset = 0
            while (offset < bytes.size) {
                val end = minOf(offset + CHUNK_BYTES, bytes.size)
                out.write(bytes, offset, end - offset)
                offset = end
                if (offset < bytes.size) Thread.sleep(CHUNK_PAUSE_MS)
            }
            out.flush()
            // Give the printer a moment to drain its buffer before the
            // socket closes, otherwise the tail of the receipt is lost.
            Thread.sleep(DRAIN_PAUSE_MS)
            val result = JSObject()
            result.put("bytes_written", bytes.size)
            result.put("address", address)
            invoke.resolve(result)
        } catch (e: SecurityException) {
            invoke.reject(
                "Izin Bluetooth ditolak Android saat mencetak",
                "PERMISSION_DENIED"
            )
        } catch (e: IOException) {
            invoke.reject(
                "Gagal mengirim struk ke printer ($address): ${e.message ?: "koneksi terputus"}. " +
                    "Periksa printer menyala, kertas ada, dan masih dalam jangkauan",
                "WRITE_FAILED"
            )
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            invoke.reject("Cetak dibatalkan", "CANCELLED")
        } finally {
            closeQuietly(socket)
            if (activeSocket === socket) activeSocket = null
        }
    }

    /**
     * Secure RFCOMM first; many low-cost thermal printers only accept
     * the insecure socket, so fall back once. Rejects and returns null
     * when both fail, distinguishing timeout from refusal.
     */
    private fun connectWithFallback(
        invoke: Invoke,
        device: BluetoothDevice,
        timeoutMs: Long
    ): BluetoothSocket? {
        var lastError: Exception? = null
        var timedOut = false
        for (secure in listOf(true, false)) {
            val startedAt = System.currentTimeMillis()
            try {
                return connectOnce(device, secure, timeoutMs)
            } catch (e: SecurityException) {
                throw e
            } catch (e: IOException) {
                lastError = e
                if (System.currentTimeMillis() - startedAt >= timeoutMs - 250) {
                    timedOut = true
                    break
                }
            }
        }
        if (timedOut) {
            invoke.reject(
                "Printer tidak menjawab dalam ${timeoutMs / 1000} detik. " +
                    "Periksa printer menyala dan dekat dengan HP, lalu coba lagi",
                "CONNECT_TIMEOUT"
            )
        } else {
            invoke.reject(
                "Tidak bisa terhubung ke printer ${device.address}: " +
                    "${lastError?.message ?: "koneksi ditolak"}. " +
                    "Pastikan printer menyala, sudah dipasangkan di Pengaturan Android, " +
                    "dan tidak sedang terhubung ke HP lain",
                "CONNECT_FAILED"
            )
        }
        return null
    }

    /** Blocking connect with a watchdog: BluetoothSocket.connect() has
     *  no timeout parameter, so a timer thread closes the socket to
     *  unblock it when the deadline passes. */
    private fun connectOnce(
        device: BluetoothDevice,
        secure: Boolean,
        timeoutMs: Long
    ): BluetoothSocket {
        val socket = if (secure) {
            device.createRfcommSocketToServiceRecord(SPP_UUID)
        } else {
            device.createInsecureRfcommSocketToServiceRecord(SPP_UUID)
        }
        activeSocket = socket
        val watchdog = Thread {
            try {
                Thread.sleep(timeoutMs)
                if (!socket.isConnected) closeQuietly(socket)
            } catch (_: InterruptedException) {
                // Connected (or failed) before the deadline.
            }
        }
        watchdog.isDaemon = true
        watchdog.start()
        try {
            socket.connect()
        } catch (e: Exception) {
            // IOException (refused/timeout) or SecurityException
            // (permission revoked mid-connect): never leak the socket.
            closeQuietly(socket)
            if (activeSocket === socket) activeSocket = null
            throw e
        } finally {
            watchdog.interrupt()
        }
        return socket
    }

    @Command
    fun disconnect(invoke: Invoke) {
        val socket = activeSocket
        activeSocket = null
        closeQuietly(socket)
        val result = JSObject()
        result.put("disconnected", socket != null)
        invoke.resolve(result)
    }

    /* ---------------- command: QRIS brightness/wakelock ---------------- */

    /**
     * enabled=true: window brightness max + keep-screen-on (QRIS
     * fullscreen). enabled=false: restore system brightness
     * (BRIGHTNESS_OVERRIDE_NONE) + clear the flag. Window flags need
     * no WAKE_LOCK permission and die with the activity, so the
     * screen can never stay bright after the app closes.
     */
    @Command
    fun setBrightness(invoke: Invoke) {
        val args = try {
            invoke.parseArgs(BrightnessArgs::class.java)
        } catch (e: Exception) {
            invoke.reject("Data kecerahan tidak terbaca: ${e.message}", "INVALID_ARGS")
            return
        }
        activity.runOnUiThread {
            try {
                val window = activity.window
                val attrs = window.attributes
                attrs.screenBrightness = if (args.enabled) {
                    1.0f
                } else {
                    WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                }
                window.attributes = attrs
                if (args.enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                val result = JSObject()
                result.put("enabled", args.enabled)
                invoke.resolve(result)
            } catch (e: Exception) {
                invoke.reject(
                    "Gagal mengubah kecerahan layar: ${e.message}",
                    "BRIGHTNESS_FAILED"
                )
            }
        }
    }

    companion object {
        /** Standard Serial Port Profile UUID used by thermal printers. */
        private val SPP_UUID: UUID =
            UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
        private const val CHUNK_BYTES = 512
        private const val CHUNK_PAUSE_MS = 10L
        private const val DRAIN_PAUSE_MS = 350L
    }
}
