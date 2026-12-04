"""Generate labelled Hinglish and Tanglish smoke-test WAVs with eSpeak NG."""

import argparse
import ctypes as ct
import ctypes.util
import json
import math
import random
import statistics
import struct
import sys
import wave
from pathlib import Path

from .noise import SAMPLE_RATE as SAMPLES_PER_SECOND

FIXTURES = (
    ("hi-clear", "Hinglish", "hi", "कस्टमर ने पूरा पेमेंट दिया। ओ टी पी", "4821", 640,
     "six hundred forty", "रुपये कैश मिले।", "cash", 15),
    ("hi-traffic", "Hinglish", "hi", "इस ऑर्डर का ओ टी पी", "0372", 615,
     "six hundred fifteen", "रुपये यूपीआई से मिले।", "upi", 6),
    ("hi-local-number", "Hinglish", "hi", "इस डिलीवरी का ओ टी पी", "4926", 640,
     None, "छह सौ चालीस रुपये यूपीआई से मिले।", "upi", 9),
    ("ta-clear", "Tanglish", "ta", "கஸ்டமர் பேமெண்ட் பண்ணிட்டாங்க. ஓ டி பி", "4821", 640,
     "six hundred forty", "ரூபாய் கேஷ் கொடுத்தாங்க.", "cash", 15),
    ("ta-traffic", "Tanglish", "ta", "இந்த ஆர்டருக்கு ஓ டி பி", "0519", 680,
     "six hundred eighty", "ரூபாய் யூ பி ஐல கொடுத்தாங்க.", "upi", 6),
    ("ta-local-number", "Tanglish", "ta", "டெலிவரி ஓ டி பி", "8306", 640,
     None, "அறுநூற்று நாற்பது ரூபாய் கேஷ் கொடுத்தாங்க.", "cash", 9),
)
GUARDS = (
    ("hi-missing-amount", "Hinglish", "hi", "ओ टी पी चार आठ दो एक, कैश मिला।", "amount_unclear"),
    ("hi-incomplete-otp", "Hinglish", "hi", "ओ टी पी चार आठ दो। छह सौ चालीस रुपये यूपीआई से मिले।", "otp_unclear"),
    ("hi-unpaid", "Hinglish", "hi", "पेमेंट पेंडिंग है। छह सौ चालीस रुपये अभी नहीं मिले।", "payment_not_received"),
    ("hi-split", "Hinglish", "hi", "सौ रुपये कैश और पाँच सौ चालीस रुपये यूपीआई से मिले।", "split_payment"),
    ("hi-background", "Hinglish", "hi", None, None),
    ("ta-missing-amount", "Tanglish", "ta", "ஓ டி பி நாலு எட்டு ரெண்டு ஒண்ணு. கேஷ் கொடுத்தாங்க.", "amount_unclear"),
    ("ta-incomplete-otp", "Tanglish", "ta", "ஓ டி பி நாலு எட்டு ரெண்டு. அறுநூற்று நாற்பது ரூபாய் கேஷ் கொடுத்தாங்க.", "otp_unclear"),
    ("ta-unpaid", "Tanglish", "ta", "பேமெண்ட் பெண்டிங். பணம் இன்னும் வரல.", "payment_not_received"),
    ("ta-split", "Tanglish", "ta", "நூறு ரூபாய் கேஷ், மீதி ஐநூற்று நாற்பது ரூபாய் யூ பி ஐல கொடுத்தாங்க.", "split_payment"),
    ("ta-background", "Tanglish", "ta", None, None),
)
DIGITS = "zero one two three four five six seven eight nine".split()
CALLBACK = ct.CFUNCTYPE(ct.c_int, ct.POINTER(ct.c_short), ct.c_int, ct.c_void_p)


class Synthesizer:
    def __init__(self):
        library = ctypes.util.find_library("espeak-ng")
        if not library:
            raise RuntimeError("Install the eSpeak NG shared library and voice data to generate dummy audio.")
        self.engine = ct.CDLL(library)
        self.engine.espeak_Initialize.argtypes = [ct.c_int, ct.c_int, ct.c_char_p, ct.c_int]
        self.engine.espeak_SetVoiceByName.argtypes = [ct.c_char_p]
        self.engine.espeak_SetSynthCallback.argtypes = [CALLBACK]
        self.engine.espeak_SetSynthCallback.restype = None
        self.engine.espeak_Synth.argtypes = [ct.c_char_p, ct.c_size_t, ct.c_uint, ct.c_int,
                                            ct.c_uint, ct.c_uint, ct.c_void_p, ct.c_void_p]
        self.rate = self.engine.espeak_Initialize(2, 0, None, 0)  # Synchronous PCM callback.
        if self.rate <= 0:
            raise RuntimeError("eSpeak NG could not load its voice data.")
        self.samples = []

        @CALLBACK
        def capture(pcm, size, _events):
            if pcm and size:
                self.samples.extend(pcm[:size])
            return 0

        self.callback = capture
        self.engine.espeak_SetSynthCallback(self.callback)

    def speak(self, language, text):
        self.samples.clear()
        encoded = text.encode("utf-8")
        if (self.engine.espeak_SetVoiceByName(language.encode("ascii")) != 0
                or self.engine.espeak_Synth(encoded, len(encoded) + 1, 0, 1, 0, 1, None, None) != 0):
            raise RuntimeError(f"eSpeak NG could not synthesize the {language} voice.")
        samples = self.samples
        while samples and abs(samples[-1]) < 40:
            samples.pop()
        if len(samples) < 2:
            raise RuntimeError(f"eSpeak NG returned empty {language} audio.")
        resampled = []
        for index in range((len(samples) - 1) * SAMPLES_PER_SECOND // self.rate):
            original, remainder = divmod(index * self.rate, SAMPLES_PER_SECOND)
            fraction = remainder / SAMPLES_PER_SECOND
            resampled.append(samples[original] * (1 - fraction) + samples[original + 1] * fraction)
        return resampled


def mix_traffic(speech, snr, seed, background=()):
    rng = random.Random(seed)
    ambient = []
    for index in range(len(speech) + 5 * SAMPLES_PER_SECOND // 2):
        t = index / SAMPLES_PER_SECOND
        rumble = (.55 + .35 * math.sin(t * 2.4)) * math.sin(2 * math.pi * (72 * t + 2 * math.sin(t)))
        horn = .6 * math.sin(2 * math.pi * 410 * t) * max(0, 1 - abs(t % 3.1 - 1.4) / .2)
        ambient.append(rumble + horn + rng.uniform(-.3, .3))
    speech_rms = math.sqrt(statistics.fmean(value * value for value in speech)) or 1200
    noise_rms = math.sqrt(statistics.fmean(ambient[index] ** 2 for index in range(len(speech))))
    gain = speech_rms / noise_rms / 10 ** (snr / 20)
    mixed = [noise * gain + (speech[index] if index < len(speech) else 0)
             for index, noise in enumerate(ambient)]
    if background:
        start = len(speech) // 3
        for index, voice in enumerate(background[:max(0, len(speech) - start)]):
            mixed[start + index] += voice * .24
    peak = max(32_000, max(abs(value) for value in mixed))
    return [round(value * 32_000 / peak) for value in mixed]


def generate(directory):
    voice = Synthesizer()
    directory.mkdir(parents=True, exist_ok=True)
    rows = []
    pause = [0] * (SAMPLES_PER_SECOND // 8)
    bystander = voice.speak("en", "Which bus goes to the junction? I can wait here.")

    def write_case(name, language, code, speech, snr, *, overlap=False, **labels):
        filename = f"synthetic-{name}.wav"
        pcm = mix_traffic(speech, snr, len(rows), bystander if overlap else ())
        with wave.open(str(directory / filename), "wb") as wav:
            wav.setparams((1, 2, SAMPLES_PER_SECOND, 0, "NONE", "not compressed"))
            wav.writeframes(struct.pack(f"<{len(pcm)}h", *pcm))
        condition = f"synthetic traffic {snr} dB SNR" + (" + bystander" if overlap else "")
        rows.append({"id": name, "language": language, "speaker": f"espeak-{code}", "source": "synthetic",
                     "noise": condition, "wav": filename,
                     "speech_end_ms": round(1000 * len(speech) / SAMPLES_PER_SECOND), **labels})

    for name, language, code, start, otp, amount, spoken_amount, end, payment, snr in FIXTURES:
        middle = ", ".join(DIGITS[int(digit)] for digit in otp) + "."
        if spoken_amount:
            middle += f" {spoken_amount}."
        speech = pause + voice.speak(code, start) + pause + voice.speak("en", middle) + pause + voice.speak(code, end)
        write_case(name, language, code, speech, snr, overlap=snr == 6, otp=otp, amount=amount, payment=payment)
    for name, language, code, text, reason in GUARDS:
        speech = pause + voice.speak(code, text) if text else [0] * SAMPLES_PER_SECOND
        labels = {"expected": "clarify", "reason": reason} if reason else {"expected": "ignore"}
        write_case(name, language, code, speech, 9, **labels)
    manifest = directory / "dummy-manifest.jsonl"
    manifest.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", nargs="?", type=Path, default=Path("instance/dummy-voice"))
    args = parser.parse_args()
    try:
        print(generate(args.directory))
    except (OSError, RuntimeError) as error:
        print(error, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
