"""Streaming rumble and steady-noise reduction for 16 kHz mono PCM."""

import io
import math
import sys
import wave
from array import array
from collections import deque
from functools import lru_cache

SAMPLE_RATE = 16_000
AUDIO_PROFILES = ("street", "standard")


@lru_cache(maxsize=2)
def filtered_demo(path):
    processor = StreetFilter()
    result = io.BytesIO()
    with wave.open(str(path), "rb") as source, wave.open(result, "wb") as output:
        output.setparams(source.getparams())
        while pcm := source.readframes(320):
            output.writeframesraw(processor.process(pcm))
    return result.getvalue()


class StreetFilter:
    def __init__(self):
        # A two-pole Butterworth high-pass keeps the speech band intact.
        omega = 2 * math.pi * 110 / SAMPLE_RATE
        cosine = math.cos(omega)
        alpha = math.sin(omega) / math.sqrt(2)
        a0 = 1 + alpha
        self.b0 = (1 + cosine) / (2 * a0)
        self.b1 = -2 * self.b0
        self.b2 = self.b0
        self.a1 = -2 * cosine / a0
        self.a2 = (1 - alpha) / a0
        self.z1 = self.z2 = 0.0
        self.levels = deque(maxlen=50)
        self.noise_floor = 0.0
        self.gain = 1.0
        self.input_power = self.output_power = 0.0
        self.clipped = self.samples = 0

    def process(self, pcm):
        samples = array("h")
        samples.frombytes(pcm)
        if not samples:
            return pcm
        if sys.byteorder != "little":
            samples.byteswap()

        filtered = []
        for value in samples:
            output = self.b0 * value + self.z1
            self.z1 = self.b1 * value - self.a1 * output + self.z2
            self.z2 = self.b2 * value - self.a2 * output
            filtered.append(output)

        rms = math.sqrt(sum(value * value for value in filtered) / len(filtered))
        self.levels.append(rms)
        if len(self.levels) >= 10:
            levels = sorted(self.levels)
            # Limit learning in sustained loud speech. The gain never mutes a frame.
            self.noise_floor = min(levels[len(levels) // 5], 650)
        ratio = min(1, self.noise_floor / max(1, rms))
        target = max(.55, 1 - .45 * ratio ** 2)
        previous_gain = self.gain
        self.gain += (target - self.gain) * (.7 if target > self.gain else .2)
        step = (self.gain - previous_gain) / len(samples)
        for index, value in enumerate(filtered):
            output = round(value * (previous_gain + step * (index + 1)))
            result = max(-32768, min(32767, output))
            original = samples[index]
            self.input_power += original * original
            self.output_power += result * result
            self.clipped += abs(original) >= 32760
            samples[index] = result
        self.samples += len(samples)
        if sys.byteorder != "little":
            samples.byteswap()
        return samples.tobytes()

    def window_status(self):
        if self.samples < SAMPLE_RATE * .4:
            return None
        rms = math.sqrt(self.input_power / self.samples)
        reduction = max(0, 10 * math.log10((self.input_power + 1) / (self.output_power + 1)))
        status = {
            "reduction_db": round(reduction, 1) if rms >= 100 else None,
            "clipping": self.clipped / self.samples >= .01,
        }
        self.input_power = self.output_power = 0.0
        self.clipped = self.samples = 0
        return status
