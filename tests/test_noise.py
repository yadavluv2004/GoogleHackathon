import math
import struct
import unittest

from pahunch.noise import SAMPLE_RATE, StreetFilter


def signal(frames, components):
    samples = [round(sum(amplitude * math.sin(2 * math.pi * hz * i / SAMPLE_RATE)
                         for hz, amplitude in components)) for i in range(frames * 320)]
    return struct.pack(f"<{len(samples)}h", *samples)


def amplitude(pcm, hz):
    samples = list(value for value, in struct.iter_unpack("<h", pcm))
    phase = 2 * math.pi * hz / SAMPLE_RATE
    real = sum(value * math.cos(phase * i) for i, value in enumerate(samples))
    imag = sum(value * math.sin(phase * i) for i, value in enumerate(samples))
    return 2 * math.hypot(real, imag) / len(samples)


def filter_stream(pcm):
    filter_ = StreetFilter()
    return b"".join(filter_.process(pcm[offset:offset + 640]) for offset in range(0, len(pcm), 640))


class StreetFilterTest(unittest.TestCase):
    def test_attenuates_engine_band_and_preserves_speech_band(self):
        pcm = signal(65, [(60, 2600), (900, 1700), (2400, 600)])
        filtered = filter_stream(pcm)
        self.assertEqual(len(pcm), len(filtered))
        steady = filtered[-32_000:]
        self.assertLess(amplitude(steady, 60), 2600 * .35)
        self.assertGreater(amplitude(steady, 900), 1700 * .88)
        self.assertGreater(amplitude(steady, 2400), 600 * .88)

    def test_steady_noise_adapts_and_quiet_consonants_are_not_muted(self):
        pcm = signal(60, [(1700, 300)])
        filtered = filter_stream(pcm)
        self.assertLess(amplitude(filtered[-32_000:], 1700), 240)
        self.assertGreater(amplitude(filtered[-32_000:], 1700), 140)

    def test_silence_and_clipped_input_emit_safe_pcm_and_diagnostics(self):
        filter_ = StreetFilter()
        silence = bytes(640)
        for _ in range(20):
            self.assertEqual(filter_.process(silence), silence)
        self.assertEqual(filter_.window_status(), {"reduction_db": None, "clipping": False})
        clipped = struct.pack("<320h", *([-32768, 32767] * 160))
        for _ in range(20):
            output = filter_.process(clipped)
            self.assertEqual(len(output), len(clipped))
        self.assertTrue(filter_.window_status()["clipping"])
        self.assertIsNone(filter_.window_status())
