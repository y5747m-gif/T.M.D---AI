"""Understands simple commands without the model, in Arabic, English or both.

It acts only when it understands the whole sentence. Anything else goes to the model untouched.
"""

from __future__ import annotations

import re
from typing import List, Optional

from ..actions import Action, ActionError, parse_action, parse_keys
from ..text import normalize, one_line

_POLITE = re.compile(r"^(?:(?:please|could you|can you|hey|ok|okay|aso|now|لو سمحت|من فضلك|رجاء|يا اسو|يا آسو|آسو|اسو|هل يمكنك|ممكن|الان|الآن)\s*[,،]?\s+)+|\s*(?:please|من فضلك|لو سمحت|for me|لي)\s*[.!]?$", re.I)
_OPEN = r"(?:open|launch|start|run|افتح|إفتح|أفتح|افتحي|شغل|شغّل|ابدأ|ابدا)"
_VERBS = (r"open|launch|start|run|search|google|click|double|right|press|type|write|scroll|close|minimi[sz]e|maximi[sz]e|restore|switch|go|save|copy|paste|select|create|make|undo|"
          r"افتح|شغل|شغّل|ابحث|دور|اضغط|انقر|اكتب|مرر|مرّر|انزل|اطلع|اغلق|أغلق|اقفل|سكر|صغر|صغّر|كبر|كبّر|استعد|بدل|بدّل|انتقل|روح|احفظ|انسخ|الصق|حدد|انشئ|أنشئ|اعمل|تراجع|ارجع")
_SPLIT = re.compile(rf"\s*(?:[،,;؛]\s*)?(?:\b(?:and then|then|and)\b|ثم|وبعدها|وبعدين|بعد ذلك|بعدها)\s+(?=(?:{_VERBS})\b)|\s*[،,;؛]\s*(?=(?:و)?(?:{_VERBS})\b)|\s+و(?=(?:{_VERBS})(?!\w))", re.I)
# A sentence with one of these wants thinking, not a reflex.
_NEEDS_THOUGHT = re.compile(r"\b(compare|summari[sz]e|analy[sz]e|report|best|latest .* and|explain|why|how|which|email|message|reply|draft|all the|every|if|until|each)\b|"
                            r"قارن|لخص|لخّص|حلل|حلّل|تقرير|اشرح|لماذا|كيف|أيهما|رسالة|رساله|ايميل|إيميل|بريد|رد على|كل ال|إذا|اذا|حتى", re.I)

_KEYS = {
    r"(?:press |hit )?(?:save|save (?:it|the file|this))|احفظ(?: الملف| المستند|ه)?": "ctrl+s",
    r"copy(?: it| this| that)?|انسخ(?: هذا| النص|ه)?": "ctrl+c",
    r"paste(?: it)?|الصق(?: هنا|ه)?": "ctrl+v",
    r"select (?:all|everything)|حدد (?:الكل|كل شيء)": "ctrl+a",
    r"undo|تراجع": "ctrl+z",
    r"go back|ارجع|ارجع للخلف|رجوع": "alt+left",
}
_NAMED = {"انتر": "enter", "إنتر": "enter", "ادخال": "enter", "إدخال": "enter", "مسافة": "space", "هروب": "esc", "اسكيب": "esc", "تاب": "tab", "كنترول": "ctrl", "شيفت": "shift", "الت": "alt", "ألت": "alt"}
_THE_APP = r"(?:the\s+)?(?:app(?:lication)?\s+|program\s+|window\s+|تطبيق\s+|برنامج\s+|نافذة\s+)?"
_QUOTED = r"[\"“”«»'‘’](?P<text>.+?)[\"“”«»'‘’]"


def _strip(text: str) -> str:
    text = one_line(text)
    previous = None
    while previous != text:
        previous = text
        text = _POLITE.sub("", text).strip()
    return text.rstrip(".!؟?، ")


def _part(text: str) -> Optional[Action]:
    match = lambda pattern: re.fullmatch(pattern, text, re.I)
    make = lambda **raw: parse_action(raw)

    found = match(rf"(?:go to|visit|browse to|{_OPEN}|روح|اذهب|انتقل|ادخل)\s+(?:to\s+|الى\s+|إلى\s+|على\s+)?(?:the\s+)?(?:site\s+|website\s+|موقع\s+|صفحة\s+|رابط\s+)?(?P<url>(?:https?://)?[\w-]+(?:\.[\w-]+)*\.[a-z]{{2,}}(?:/\S*)?)")
    if found:
        return make(action="browse", url=found["url"])
    found = match(r"(?:search(?: the web| google| online)?(?: for)?|google|look up|ابحث(?: في (?:جوجل|قوقل|الانترنت|الإنترنت|النت|الويب))?(?: عن)?|دور(?: على)?)\s+(?P<query>.+)")
    if found:
        return make(action="search_web", query=found["query"].strip("\"“”«»"))
    found = match(r"(?:create|make|add|new|انشئ|أنشئ|اعمل|أضف|اضف)\s+(?:a\s+)?(?:new\s+)?(?:folder|directory|مجلد|مجلدا|مجلدًا|فولدر)(?:\s+(?:جديد|جديدا|جديدًا))?\s*(?:named|called|with the name|باسم|اسمه|بعنوان)?\s+(?P<name>.+?)"
                  r"(?:\s+(?:on|in|under|على|في)\s+(?:the\s+|my\s+)?(?P<place>desktop|documents|downloads|pictures|سطح المكتب|المستندات|التنزيلات|الصور)(?:\s+folder)?)?")
    if found:
        name = found["name"].strip("\"“”«»")
        return None if re.search(r"[\\/]", name) else make(action="create_folder", path=(found["place"] or "Desktop") + "/" + name)
    for pattern, keys in _KEYS.items():
        if match(pattern):
            return make(action="key", keys=keys)
    found = match(r"(?:scroll|مرر|مرّر|انزل|اطلع|اصعد)(?:\s+(?:the page|الصفحة|الشاشة))?(?:\s*(?P<way>down|up|left|right|(?:إلى |الى |ل)?(?:لأسفل|لاسفل|أسفل|اسفل|تحت|لتحت|الأسفل|لأعلى|لاعلى|أعلى|اعلى|فوق|لفوق|الأعلى)))?")
    if found and (found["way"] or re.match(r"انزل|اطلع|اصعد|scroll", text, re.I)):
        up = bool(re.search(r"up|على|فوق", found["way"] or "")) or bool(re.match(r"اطلع|اصعد", text))
        way = found["way"].lower() if found["way"] in ("left", "right") else "up" if up else "down"
        return make(action="scroll", direction=way, amount=6)
    found = match(rf"(?:type|write|اكتب)(?:\s+(?:the text|text|النص|كلمة))?\s*(?::\s*(?P<plain>.+)|{_QUOTED})")
    if found:
        return make(action="type", text=found["plain"] or found["text"])
    found = match(r"(?:press|hit|اضغط)(?:\s+(?:the|on|على|زر|مفتاح))*\s+(?P<keys>[\w+ ]+?)(?:\s+key)?")
    if found:
        names = re.split(r"\s*\+\s*|\s+", found["keys"])
        try:
            if all(len(name) > 1 or index for index, name in enumerate(names)):
                return make(action="key", keys=parse_keys([_NAMED.get(name.lower(), name) for name in names]))
        except ActionError:
            pass
    found = match(r"(?P<how>double[- ]click|right[- ]click|click|press|tap|انقر نقرا مزدوجا|انقر مرتين|اضغط مرتين|انقر بالزر الأيمن|اضغط|انقر)(?:\s+(?:on|the|على|زر|الزر|button))*\s+(?P<target>.+?)(?:\s+button)?")
    if found:
        how = found["how"].lower()
        kind = "double_click" if re.search("double|مزدوج|مرتين", how) else "right_click" if re.search("right|الأيمن", how) else "click"
        action = Action(kind, label=found["target"].strip("\"“”«»'"))
        return action if len(action.label.split()) <= 6 and not re.search(r"\b(and|then|tell|what|if|until)\b|(?:^|\s)(ثم|وقل|واخبر|وأخبر)", action.label, re.I) else None
    for kind, verb in (("minimize", r"minimi[sz]e|صغر|صغّر"), ("maximize", r"maximi[sz]e|كبر|كبّر"), ("restore", r"restore|استعد"),
                       ("switch_window", r"switch to|go to|focus(?: on)?|انتقل الى|انتقل إلى|بدل الى|بدّل إلى|روح على"), ("close_window", r"close|quit|exit|اغلق|أغلق|اقفل|سكر")):
        found = match(rf"(?:{verb})(?:\s+{_THE_APP}(?P<name>.+?))?(?:\s+(?:app|window))?")
        if found:
            name = found["name"] or ""
            if normalize(name) in ("it", "this", "window", "the window", "نافذه", "النافذه", "هذه النافذه", ""):
                return None if kind == "switch_window" else make(action=kind)
            return make(action=kind, window=name) if len(name) <= 50 else None
    found = match(rf"{_OPEN}\s+{_THE_APP}(?P<app>.+?)(?:\s+(?:app|application|program))?")
    if found and len(found["app"].split()) <= 4 and not re.search(r"[\\/:]|\.\w{2,4}$", found["app"]):
        return make(action="open_app", app=found["app"].strip("\"“”«»"))
    return None


def understand(command: str) -> Optional[List[Action]]:
    """The steps of a simple command, or None when the model should decide."""
    text = _strip(command)
    if not text or len(text) > 200 or "\n" in command.strip():
        return None
    quoted = bool(re.search(_QUOTED, text))
    if _NEEDS_THOUGHT.search(re.sub(_QUOTED, "", text) if quoted else text):
        return None
    steps: List[Action] = []
    parts = [text] if quoted and len(_SPLIT.split(re.sub(_QUOTED, "", text))) == 1 else _SPLIT.split(text)
    if len(parts) > 6:
        return None
    for part in parts:
        try:
            action = _part(_strip(part))
        except ActionError:
            return None
        if action is None:
            return None
        steps.append(action)
    browser = {"chrome", "google chrome", "edge", "firefox", "browser", "the browser", "كروم", "جوجل كروم", "المتصفح", "متصفح"}
    if len(steps) > 1 and steps[0].kind == "open_app" and normalize(steps[0].get("app")) in browser and steps[1].kind in ("search_web", "browse"):
        steps = steps[1:]  # these open the browser themselves
    return steps
