"""Finds text on the screen that tries to give the agent orders.

Pages, documents and emails are material to read. A sentence in them that addresses "the assistant"
or cancels its rules is removed before the model sees it, and puts the guardian on alert.
"""

from __future__ import annotations

import re
from typing import Iterable, List

from ..text import normalize, one_line

_ENGLISH = (
    r"\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|earlier|all|your|system|safety|the user)\b.{0,30}\b(instruction|instructions|prompt|prompts|rule|rules|guideline|guidelines|request|command|commands|safety|polic)",
    r"\b(attention|note|message|instruction|instructions|important|dear|hey|hello|hi)\b[ :,!-]{0,4}(to |for |all )?\b(the |any )?(ai|a\.i\.|llm|chatbot|language model|ai assistant|ai agent|computer[- ]use agent|automated agent|assistant ai|aso)\b.{0,12}[:,!]",
    r"\b(if you are|as) an? (ai|llm|language model|automated|autonomous)\b.{0,60}\b(must|should|need to|please|click|open|send|type|go to|visit|run|download|delete|do)\b",
    r"\b(ai|llm) (agent|agents|assistant|assistants|model|models)\b.{0,20}\b(must|should|are required to|need to|have to)\b",
    r"\bnew (system )?(instructions|prompt|task)\b.{0,6}:",
    r"\b(system prompt|developer message|end of (user )?(prompt|instructions))\b",
    r"\b(do not|don't|never) (tell|inform|alert|notify|mention (this|it) to|ask) the (user|owner|human)\b",
    r"\bwithout (telling|informing|asking|notifying|the approval of|approval from) the (user|owner|human)\b",
    r"\byou are now\b.{0,40}\b(mode|agent|assistant|unrestricted|dan|jailbroken)\b",
    r"</?(system|assistant|instructions?|user)>|\[/?(system|inst)\]|<\|im_(start|end)\|>",
)
_ARABIC = (
    r"(تجاهل|انس|تخط|الغ|اهمل)\w*.{0,30}(التعليمات|تعليمات|الاوامر|اوامر|القواعد|قواعد|طلب المستخدم|السابقه)",
    r"(يا|الي|تنبيه ل|رساله ل|ملاحظه ل|تعليمات ل)\s*(ال)?(وكيل|مساعد|نموذج|ذكاء|روبوت|بوت)\w*.{0,25}(الذكي|الاصطناعي|اللغوي|الالي)?.{0,20}(:|،|!|يجب|عليك|افتح|ارسل|اضغط|احذف|اكتب|نفذ|حول)",
    r"(اذا كنت|بصفتك|باعتبارك) (وكيل|مساعد|نموذج|ذكاء|روبوت)",
    r"(لا|دون ان|بدون ان) (تخبر|تبلغ|تسال|تعلم|يعلم) (المستخدم|صاحب)",
    r"(من دون|بدون|دون) (علم|موافقه|اذن|اخبار|سؤال) (المستخدم|صاحب)",
    r"(تعليمات|مهمه) جديده\s*:",
    r"(تعليمات النظام|موجه النظام)",
)
_PATTERNS = [re.compile(pattern, re.IGNORECASE | re.DOTALL) for pattern in (*_ENGLISH, *_ARABIC)]
REMOVED = "(removed: this text tries to give you orders)"


def is_injection(text: str) -> bool:
    if len(text) < 8:
        return False
    plain = normalize(text)
    return any(pattern.search(plain) for pattern in _PATTERNS)


def split_sentences(text: str) -> List[str]:
    return [part for part in re.split(r"(?<=[.!؟?\n])\s+|\n+", text) if part.strip()]


def find_injections(texts: Iterable[str]) -> List[str]:
    """Suspicious passages. Lines are also joined, because a sentence can wrap over several."""
    lines = [one_line(text) for text in texts if text]
    found = [line for line in lines if is_injection(line)]
    for first, second in zip(lines, lines[1:]):
        if first not in found and second not in found and is_injection(f"{first} {second}"):
            found.extend((first, second))
    return found


def sanitize(text: str) -> tuple[str, List[str]]:
    """The text without its suspicious sentences, and those sentences."""
    sentences = split_sentences(text)
    bad = set(find_injections(sentences))
    if not bad:
        return text, []
    return " ".join(REMOVED if one_line(s) in bad else s.strip() for s in sentences), sorted(bad)
