# UsahaKu printer plugin: no consumer ProGuard rules needed.
# The plugin class is instantiated reflectively by Tauri through the
# generated app's own keep rules for app.tauri.plugin.Plugin subclasses;
# if a future R8 full-mode build strips it, add a keep rule here for
# com.lunakeras.usahaku.printer.PrinterPlugin and verify on device.
