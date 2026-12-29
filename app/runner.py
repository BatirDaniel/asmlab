"""Runs console programs (x86/x64) in a pseudo-terminal, and DOS programs in DOSBox-X.
pyte keeps the console screen (text and colors); the keyboard comes from the IDE."""
import threading, time

import pyte

import plat

ROWS, COLS = 200, 80


class Run:
    def __init__(self, build):
        self.b = build
        self.screen = pyte.Screen(COLS, ROWS)
        self.stream = pyte.Stream(self.screen)
        self.state = "running"
        self.exit_code = None
        self.lock = threading.Lock()
        self.version = 0
        self.con = plat.spawn_console(plat.program_argv(build["exe"]), build["dir"], ROWS, COLS, echo=False)
        self.t0 = time.time()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self):
        while True:
            d = self.con.read(0.5)
            if d is None: break
            if not d: continue
            with self.lock:
                self.stream.feed(d)
                self.version += 1
        self.exit_code = self.con.wait()
        self.state = "ended"
        self.version += 1

    def write(self, text):
        if self.state == "running": self.con.write(text)

    def stop(self):
        if self.state == "running": self.con.kill()

    def snapshot(self):
        with self.lock:
            rows = []
            last = -1
            for y in range(ROWS):
                line = self.screen.buffer[y]
                row = [(line[x].data, line[x].fg, line[x].bg, line[x].bold) for x in range(COLS)]
                if any(c != " " or bg != "default" for c, _, bg, _ in row): last = y
                rows.append(row)
            cy, cx = self.screen.cursor.y, self.screen.cursor.x
            last = max(last, cy)
            out = []
            for row in rows[:last + 1]:
                # compact form: runs of characters with the same style
                segs, cur = [], None
                for c, fg, bg, b in row:
                    st = (fg, bg, b)
                    if cur and cur[0] == st: cur[1] += c
                    else:
                        cur = [st, c]; segs.append(cur)
                if segs and segs[-1][0] == ("default", "default", False):
                    segs[-1][1] = segs[-1][1].rstrip()
                out.append([[s[1], s[0][0], s[0][1], s[0][2]] for s in segs if s[1]])
            return {"state": self.state, "rows": out, "cursor": [cy, cx], "exit": self.exit_code,
                    "version": self.version, "elapsed": round(time.time() - self.t0, 2)}


def run_dos(build):
    """16-bit programs run in a DOSBox-X window."""
    plat.spawn_detached([plat.DOSBOX, "-fastlaunch", "-nomenu", "-defaultconf", "-set", "cpu cycles=max",
                         "-c", f'mount c "{build["dir"]}"', "-c", "c:", "-c", "cls", "-c", f'{build["name"]}.exe'])
