# Stand-in for serial.Serial that behaves like the F4HWN firmware's viewer.
import threading, time
MASK = bytes([22, 108, 20, 230, 46, 145, 13, 64, 33, 53, 213, 64, 19, 3, 233, 128])
class Serial:
    version = b"F4HWN v8.0.0"  # None: never answers
    def __init__(self, *a, **k):
        self.is_open = True; self.out = bytearray(); self.l = threading.Lock(); self.budget = 0; self.first = True; self.entry = False; self.t = 0
        threading.Thread(target=self.run, daemon=True).start()
    in_waiting = property(lambda s: len(s.out))
    def screen(self):
        if self.entry: return bytes(1024)
        return bytes((0xAA if (i // 16 + (0 if self.static else self.t)) % 2 else 0x55) if i > 500 else 0xF0 for i in range(1024))
    # Like the firmware: a lasting connection gets only changes plus one chunk in turn per update,
    # and a static screen (entry mode, or "static" set) updates about 3 times a second.
    static = False; slow = False; basic = False  # basic: firmware without the nudge request
    nudged = False; app = False  # app: like v8's spectrum, 8 changing frames a second whatever is asked
    def run(self):
        prev = None
        while self.is_open:
            time.sleep(.125 if self.app else .02 if not self.static else .01)
            if self.static and not self.nudged and self.t and time.time() < self.next: continue
            self.nudged = False; self.next = time.time() + .33
            if self.budget <= 0: prev = None; continue
            self.budget -= 1; self.t += 1; s = self.screen()
            p = b"".join(bytes([i]) + s[i*8:i*8+8] for i in range(128) if prev is None or s[i*8:i*8+8] != prev[i*8:i*8+8] or i == self.t % 128)
            prev = s
            if self.slow: time.sleep(len(p) / 3840)  # the 2-pin port blocks while sending at 38400 baud
            with self.l: self.out += b"\xF4\xAA\x55\x02" + len(p).to_bytes(2, "big") + p + b"\n"
    def read(self, n):
        if not self.out: time.sleep(.01)
        with self.l: b = bytes(self.out[:n]); del self.out[:n]
        return b
    def write(self, b):
        if b[0] == 0xAB:
            if self.version:
                m = b"\x15\x05\x24\x00" + self.version.ljust(16, b"\0") + bytes(20) + b"\xff\xff"
                with self.l: self.out += b"\xab\xcd\x28\x00" + bytes(c ^ MASK[i % 16] for i, c in enumerate(m)) + b"\xdc\xba"
        elif b[0] == 0x55 and not (self.basic and b[2] == 5):
            self.budget = 15; self.nudged |= b[2] == 5 and not self.basic
        elif b[3] == 5: self.entry = True
        elif b[3] == 13: self.entry = False
    def close(self): self.is_open = False
