"""Shared voice interaction rules for the two code-switching profiles."""

import re
import unicodedata

LANGUAGES = ("Hinglish", "Tanglish")
OTP_WORD = r"(?:\botp\b|ओटीपी|ओ टी पी|ஓடிபி|ஓ டி பி)"

DELIVERY_CLARIFICATIONS = {
    "otp_unclear": "Please repeat the four OTP digits one at a time.",
    "amount_unclear": "Please say the exact whole-rupee amount received.",
    "payment_unclear": "Please say whether the customer paid by cash or UPI.",
    "payment_not_received": "Payment is still pending. Confirm the amount only after the customer pays.",
    "split_payment": "This demo supports one payment method. Flag split payments for dispatch.",
}
PAYMENT_METHODS = {
    "cash": "cash", "कैश": "cash", "नकद": "cash", "கேஷ்": "cash", "ரொக்கம்": "cash",
    "upi": "upi", "यूपीआई": "upi", "யூபிஐ": "upi", "யூ பி ஐ": "upi",
}
METHOD_WORD = r"(?:cash|upi|कैश|नकद|यूपीआई|கேஷ்|ரொக்கம்|யூபிஐ|யூ பி ஐ)"
METHOD = re.compile(rf"(?<![a-z])({METHOD_WORD})(?![a-z])")
NEGATION = r"(?:nahi|nahin|nahiin|illa|illai|kidayathu|नहीं|नही|இல்லை|இல்ல)(?![a-z])"
NEGATED_METHOD = re.compile(rf"\b(?:no|not)\s+({METHOD_WORD})(?![a-z])|"
                            rf"(?<![a-z])({METHOD_WORD})(?:-la|ல)?\s+(?:(?:bhi|kooda)\s+)?{NEGATION}")
UNPAID = re.compile(r"(?:payment|upi|cash|transfer|transaction|பேமெண்ட்)(?:-la|ல)?\s+"
                    r"(?:(?:transaction|transfer|is|was|has)\s+)*(?:pending|due|failed|declined|reversed|cancelled|unsuccessful)|"
                    r"\b(?:will|yet to)\s+(?:pay|send|transfer)\b|\b(?:pay|payment)\s+later\b|"
                    r"\b\d+(?:[.,]\d+)*\s+(?:due|outstanding)\b|\b(?:amount|balance)\s+due\b|"
                    r"(?:hasn't|has not|didn't|did not|not)\s+paid|\bunpaid\b|"
                    r"payment\s+(?:was\s+)?not\s+received|"
                    r"(?:payment|pay|paise|paisa|paise ka)\s+(?:abhi\s+)?(?:nahi|nahin)\s+"
                    r"(?:mila|mile|aaya|kiya|hua)|(?:payment|pay)\s+(?:pannala|panla|varala|aagala)|"
                    r"(?:पैसे|भुगतान|पेमेंट)\s+नहीं\s+(?:मिले|आया|हुआ)|"
                    r"(?:பணம்|பேமெண்ட்)\s+(?:வரல|வரவில்லை|கொடுக்கல|பண்ணல|தோல்வி)")


def normalize(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    return " ".join(re.sub(r"[.,!?।]+", " ", text).split())


def otp_send_intent(text):
    text = normalize(text)
    if not re.search(rf"{OTP_WORD}|\b(?:verification )?code\b", text):
        return False
    if re.search(r"\b(?:don't|do not|mat|vendam|venaam)\b|मत|வேண்டாம்", text):
        return False
    return bool(re.search(r"\b(?:send|resend|bhejo|bhej|anuppunga|anupunga|anuppu|anuppi)\b|"
                          r"भेजो|भेजिए|भेज दो|அனுப்புங்க|அனுப்புங்கள்|அனுப்பு", text))


def spoken_approval(text):
    return bool(re.fullmatch(
        r"(?:yes )?(?:confirm(?: it| kar do| kar dijiye| karo| pannunga| pannalaam)?|save it)"
        r"|(?:haan|han) confirm (?:kar do|kar dijiye|karo)|(?:aama|aamam|seri) confirm pannunga"
        r"|(?:हाँ |हां )?(?:कन्फर्म|कंफर्म|कनफर्म|कन्फ़र्म|पुष्टि) (?:कर दो|कर दीजिए|करो)"
        r"|(?:(?:ஆமா|ஆமாம்|சரி) )?(?:கன்ஃபர்ம்|கன்பர்ம்|கன்ஃபார்ம்|confirm) பண்ணுங்க"
        r"|(?:சரி )?உறுதி செய்யுங்கள்",
        normalize(text),
    ))


def payment_intent(text):
    if UNPAID.search(text):
        return None, False, "payment_not_received"
    negations = list(NEGATED_METHOD.finditer(text))
    methods = list(METHOD.finditer(text))
    if not methods:
        return None, False, None
    active = [match for match in methods if not any(item.start() <= match.start() < item.end() for item in negations)]
    unique = {PAYMENT_METHODS[match[1]] for match in active}
    if len(unique) > 1:
        between = text[active[0].end():active[-1].start()]
        ambiguous = re.search(r"\b(?:or|ya|either|maybe|illana|allathu)\b|^-aa\b|या|அல்லது", between)
        return None, False, "payment_unclear" if ambiguous else "split_payment"
    if not unique:
        return None, False, "payment_unclear"
    method, = unique
    correction = any(PAYMENT_METHODS[(item[1] or item[2])] != method for item in negations)
    correction = correction or bool(re.search(r"\b(?:switch to|change to|correct to)\b", text))
    return method, correction, None
