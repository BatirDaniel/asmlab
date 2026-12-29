"""AsmLab as a desktop app: the internal server plus a native window (WKWebView on macOS, WebView2 on Windows) with native menus."""
import os, socket, sys, threading, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# "AsmLab" in the macOS menu bar and Dock (otherwise it says "Python")
try:
    from Foundation import NSBundle
    info = NSBundle.mainBundle().infoDictionary()
    info["CFBundleName"] = info["CFBundleDisplayName"] = "AsmLab"
except Exception:
    pass

import webview
from webview.menu import Menu, MenuAction, MenuSeparator
import plat
import server


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


class Api:
    """Native functions called from the page through window.pywebview.api."""
    def pick_folder(self):
        r = win.create_file_dialog(webview.FOLDER_DIALOG)
        return r[0] if r else None

    def pick_file(self):
        r = win.create_file_dialog(webview.OPEN_DIALOG, file_types=("Assembly files (*.asm;*.inc)", "All files (*.*)"))
        return r[0] if r else None

    def reveal(self, path):
        plat.reveal(path)

    def fullscreen(self):
        win.toggle_fullscreen()


def set_dock_icon():
    try:
        from AppKit import NSApplication, NSImage
        from PyObjCTools import AppHelper
        img = NSImage.alloc().initWithContentsOfFile_(os.path.join(plat.ROOT, "resources", "icon.png"))
        AppHelper.callAfter(lambda: NSApplication.sharedApplication().setApplicationIconImage_(img))
    except Exception:
        pass


def js(cmd):
    return lambda: win.evaluate_js(f"run({cmd!r})")


def main():
    global win
    port = free_port()
    srv = server.Server(("127.0.0.1", port), server.H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    A = lambda t, c: MenuAction(t, js(c))
    menu = [
        Menu("File", [A("New File...", "newFile"), A("Open File...", "openFileDlg"), A("Open Folder...", "addFolder"), MenuSeparator(),
                      A("Save", "save"), A("Save All", "saveAll"), A("Close", "closeTab"), A("Close All Documents", "closeAll")]),
        Menu("Edit", [A("Find...", "find"), A("Replace...", "replace"), A("Go To Line...", "gotoLine"), A("Go To Symbol...", "gotoSymbol"), MenuSeparator(),
                      A("Format Document", "formatDoc"), A("Comment Selection", "comment"), A("Uncomment Selection", "uncomment")]),
        Menu("View", [A("Error List", "view:errors"), A("Output", "view:output"), A("Console", "view:console"), MenuSeparator(),
                      A("Zoom In", "zoomIn"), A("Zoom Out", "zoomOut"), A("Reset Zoom", "zoomReset"), A("Full Screen", "fullScreen")]),
        Menu("Build", [A("Build", "build"), A("Rebuild", "rebuild"), A("Clean", "clean"), MenuSeparator(),
                       A("Check Syntax", "checkNow"), A("Run Code Analysis", "analyzeNow"), A("View Listing", "listing")]),
        Menu("Debug", [A("Start Debugging", "debugContinue"), A("Start Without Debugging", "runNoDebug"), A("Stop Debugging", "debugStop"),
                       A("Restart", "debugRestart"), MenuSeparator(), A("Step Into", "stepInto"), A("Step Over", "stepOver"), A("Step Out", "stepOut"),
                       A("Run To Cursor", "runToCursor"), MenuSeparator(), A("Toggle Breakpoint", "toggleBp"), A("Delete All Breakpoints", "deleteAllBps")]),
        Menu("Tools", [A("Number Converter...", "converter"), A("ASCII Table...", "ascii"), MenuSeparator(), A("Options...", "options")]),
        Menu("Help", [A("Instruction Reference", "explain"), A("MASM Error Codes", "errorCodes"), A("Keyboard Shortcuts", "keys"), A("About AsmLab", "about")]),
    ]
    win = webview.create_window("AsmLab", f"http://127.0.0.1:{port}/", width=1400, height=880, min_size=(900, 600),
                                js_api=Api(), text_select=True)
    os.makedirs(plat.SUPPORT_DIR, exist_ok=True)
    webview.start(set_dock_icon, menu=menu, private_mode=False, storage_path=plat.SUPPORT_DIR)
    # on exit: stop the programs still running
    try:
        for k in ("run", "debug"):
            if server.state[k]: server.state[k].stop()
    except Exception:
        pass
    os._exit(0)


if __name__ == "__main__":
    main()
