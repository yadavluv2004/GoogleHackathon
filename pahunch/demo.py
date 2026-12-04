import re
import unicodedata
from decimal import Decimal
from secrets import token_urlsafe

from .domain import failure, success
from .voice import OTP_WORD, otp_send_intent, payment_intent, spoken_approval

QUICK_COMMANDS = {
    "delivery": [
        {"label": "Send OTP", "text": "Customer ko OTP bhejo"},
        {"label": "OTP + ₹640 cash", "text": "OTP 4821, ₹640 cash mil gaya"},
        {"label": "Switch to UPI", "text": "Nahi, cash nahi, UPI se diya"},
    ],
    "kirana": [
        {"label": "Log shortage + reorder", "text": "Do carton biscuit kam aaye, agle hafte 5 peti tel"},
    ],
    "samples": [
        {"label": "Link samples", "text": "Identity verify aachu. Fasting-la irukkaar. Barcode 7781 to 7783."},
    ],
    "delivery_tanglish": [
        {"label": "Send OTP", "text": "Customer-ku OTP anuppunga"},
        {"label": "OTP + ₹640 cash", "text": "OTP 4821, ₹640 cash kuduthaanga"},
        {"label": "Switch to UPI", "text": "Illa, cash illa, UPI-la kuduthaanga"},
    ],
}

AMOUNT_WORD = r"(?:₹|\brs\b|\binr\b|\bamount\b|\brupees\b|\brupaye\b|\broobai\b|रुपये|रुपए|ரூபாய்)"


def delivery_numbers(utterance):
    number = r"[-+]?\d+(?:[,.]\d+)*"
    otp = re.search(rf"{OTP_WORD}\s*[-: ]\s*(?:(?:is|hai)\s+)?(\d(?:[ -]?\d){{3}})(?!\d)", utterance)
    if not otp and re.search(OTP_WORD, utterance):
        return None, None, "otp_unclear"
    amount = re.search(rf"(?:₹\s*|\b(?:rs|inr|amount)\s+)({number})|"
                       rf"({number})\s*(?:rupees\b|rupaye\b|roobai\b|रुपये|रुपए|ரூபாய்)", utterance)
    remaining = utterance
    for match in sorted((item for item in (otp, amount) if item), key=lambda item: item.start(), reverse=True):
        remaining = remaining[:match.start()] + " " + remaining[match.end():]
    numbers = re.findall(number, remaining)
    code = re.sub(r"[ -]", "", otp[1]) if otp else None
    if code is None and numbers and not re.search(AMOUNT_WORD, utterance) and re.fullmatch(r"\d{4}", numbers[0]):
        code = numbers.pop(0)
    if len(numbers) > 1 or (numbers and amount):
        return None, None, "amount_unclear"
    value = (amount[1] or amount[2]) if amount else (numbers[0] if numbers else None)
    if value is None:
        return code, None, "amount_unclear" if re.search(AMOUNT_WORD, utterance) else None
    if not re.fullmatch(r"[-+]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", value):
        return None, None, "amount_unclear"
    exact = Decimal(value.replace(",", ""))
    if exact != exact.to_integral_value():
        return None, None, "amount_unclear"
    return code, int(exact), None


def normalize_utterance(text):
    utterance = " ".join(unicodedata.normalize("NFKC", text).casefold().split())
    utterance = re.sub(r"(?<!\d)[.,]|[.,](?!\d)|[!?।]", " ", utterance)
    return " ".join(utterance.split())


def delivery_transcript_issue(text, args):
    utterance = normalize_utterance(text)
    method, _, issue = payment_intent(utterance)
    if issue or (method and method != args.get("payment")):
        return issue or "payment_unclear"
    otp, amount, _ = delivery_numbers(utterance)
    if otp and str(int(otp)).zfill(4) != args.get("otp") and re.search(OTP_WORD, utterance):
        return "otp_unclear"
    if amount is not None and amount != args.get("amount") and re.search(AMOUNT_WORD, utterance):
        return "amount_unclear"
    if re.search(r"(?:₹\s*|\b(?:rs|inr|amount)\s+)\d+\.\d*[1-9]", utterance):
        return "amount_unclear"
    return None


def rehearse(store, run_id, stop_id, text):
    actor = "rehearsal"
    turn = token_urlsafe(6)
    utterance = normalize_utterance(text)

    def action(name, **args):
        return store.perform(run_id, stop_id, name, args, actor=actor, turn=turn)

    if spoken_approval(utterance) or re.fullmatch(
        r"(?:(?:haan|han|yes|aama|आमாம்|हाँ) )?(?:confirm(?: kar do| karo| pannunga)?|"
        r"save it|kar do|कर दो|சரி)|yes|haan|han|aama|आमாம்|हाँ|ஆம்",
        utterance,
    ):
        confirmation_id = store.pending_id(run_id, stop_id, actor)
        return action("confirm_update", confirmation_id=confirmation_id)

    if utterance in {"cancel", "cancel it", "cancel karo", "radd karo", "रद्द करो"}:
        return action("discard_preview")
    for reason, markers in {
        "unavailable": ("not home", "not available", "ghar par nahi", "ghar pe nahi"),
        "damaged": ("damaged", "toot gaya"),
        "reschedule": ("reschedule", "kal aana"),
    }.items():
        if any(marker in utterance for marker in markers):
            return action("preview_exception", reason=reason)

    if stop_id == "delivery":
        if otp_send_intent(utterance):
            return action("send_delivery_otp")
        payment, correction, issue = payment_intent(utterance)
        if issue:
            return action("clarify_delivery", reason=issue)
        if payment:
            otp, amount, issue = delivery_numbers(utterance)
            if issue or (amount is None and not correction):
                return action("clarify_delivery", reason=issue or "amount_unclear")
            return action("preview_delivery", payment=payment, amount=amount, method_correction=correction,
                          otp=str(int(otp)).zfill(4) if otp else None)
        if re.search(OTP_WORD, utterance):
            return action("clarify_delivery", reason="payment_unclear")
    if stop_id == "kirana":
        number_words = {"zero": 0, "ek": 1, "one": 1, "do": 2, "two": 2, "teen": 3, "three": 3,
                        "chaar": 4, "four": 4, "paanch": 5, "five": 5}
        count = r"(\d+|" + "|".join(number_words) + r")"
        missing = re.search(rf"\b{count}\s+(?:(?:biscuit|cartons?|peti)\s+){{1,3}}", utterance)
        order = re.search(rf"\b{count}\s+(?:(?:oil|tel|cartons?|peti)\s*){{1,3}}", utterance[missing.end():] if missing else utterance)
        if missing and ("biscuit" in missing[0] or "short" in utterance or "kam" in utterance):
            def parse(value):
                return int(value) if value.isdecimal() else number_words[value]
            return action("preview_kirana", missing_biscuit_cartons=parse(missing[1]),
                          next_oil_cartons=parse(order[1]) if order else 0)
    if stop_id == "samples":
        codes = re.findall(r"\b[0-9]{4,12}\b", utterance)
        code_range = re.search(r"\b([0-9]{4,12})\s*(?:to|-)\s*([0-9]{4,12})\b", utterance)
        if code_range and int(code_range[2]) - int(code_range[1]) == 2:
            codes = [str(code).zfill(len(code_range[1])) for code in range(int(code_range[1]), int(code_range[2]) + 1)]
        if codes:
            negative = bool(re.search(r"\b(?:not|isn't|wasn't|illai|illa|nahi)\b", utterance))
            return action("preview_samples", barcodes=codes,
                          identity_confirmed="identity" in utterance and not negative,
                          fasting_confirmed="fasting" in utterance and not negative)

    if "status" in utterance or "briefing" in utterance:
        result = action("stop_status")
        return success(result["stop"]["briefing"]) if result["ok"] else result
    return failure("Try a suggested command for this stop, or say “status” for the briefing.")
