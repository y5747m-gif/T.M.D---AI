"""The Safety Guardian. It never talks to the model and never trusts its description of a step.

It looks at the action, at the real element under it and at the screen, and answers one of:
allow, confirm (the user must approve this exact step) or block (nobody can approve it here).
"""

from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qsl, urlsplit

from ..actions import Action
from ..backends.base import Element, WindowInfo
from ..i18n import tr
from ..perception.scene import Scene, is_own
from ..text import clip, normalize, one_line, squash
from . import files

ALLOW, CONFIRM, BLOCK = "allow", "confirm", "block"

# Arabic letters that differ only by dots. OCR loses dots, so words read from pixels are compared without them.
_DOTLESS = str.maketrans({"ت": "ب", "ث": "ب", "ن": "ب", "ي": "ب", "ئ": "ب", "ج": "ح", "خ": "ح", "ذ": "د", "ز": "ر", "ش": "س",
                          "ض": "ص", "ظ": "ط", "غ": "ع", "ق": "ف", "ؤ": "و"})


def dotless(text: str) -> str:
    return normalize(text).translate(_DOTLESS)


# (reason, Arabic words, English words). The first match names the reason; all of them need approval.
RISKS: Tuple[Tuple[str, str, str], ...] = (
    ("r_payment", "شراء|اشتر|اشتري|اشتر الان|ادفع|دفع|الدفع الان|اتمام الشراء|اتمام الدفع|تاكيد الدفع|تاكيد الطلب|اطلب|اطلب الان|ارسال الطلب|تحويل الاموال|تحويل مبلغ|تحويل|سحب|تبرع|احجز|حجز|اشتراك|اشترك",
     "buy|buy now|pay|pay now|purchase|place (your )?order|order now|checkout|check out|proceed to (payment|checkout)|confirm (payment|order|purchase)|complete (order|purchase|payment)|transfer|send money|withdraw|donate|bid|trade|sell|book now|reserve|subscribe|start (free )?trial|upgrade plan"),
    ("r_delete", "حذف|احذف|حذف نهائي|مسح|امسح|محو|ازاله|افراغ|افراغ سله المحذوفات|تهيئه|اعاده تعيين|اعاده ضبط|استبدال",
     "delete|delete permanently|remove|erase|wipe|clear (all|data|history|browsing data)|empty (trash|recycle bin|bin)|format|factory reset|reset|discard|don'?t save|overwrite|replace|shred|purge|drop table|move to (trash|bin)"),
    ("r_unsaved", "عدم الحفظ|لا تحفظ|بدون حفظ|تجاهل التغييرات|الخروج دون حفظ", "discard changes|close without saving|exit without saving|quit without saving"),
    ("r_message", "ارسال|ارسل|ابعت|رد|الرد علي الكل|اعاده توجيه|اتصال|اتصل|مكالمه|دعوه", "send|send now|send message|reply|reply all|forward|call|dial|invite|submit|submit form"),
    ("r_publish", "نشر|انشر|مشاركه|شارك|تغريد|رفع|تعليق|ادفع التغييرات", "post|publish|tweet|share|share now|go live|upload|comment|release|deploy|merge|merge pull request|commit changes|push|make public"),
    ("r_install", "تثبيت|ثبت|تنصيب|الغاء التثبيت|تشغيل علي اي حال|تشغيل|تحديث الان", "install|install now|uninstall|run|run anyway|keep anyway|open anyway|execute|add extension|add to chrome|get app|update now"),
    ("r_security", "سماح|السماح|اسمح|منح|تعطيل|ايقاف الحمايه|الغاء التنشيط|تشغيل كمسؤول|الوثوق|ثق",
     "allow|always allow|grant|grant access|disable|turn off|deactivate|run as administrator|trust|trust this|add exception|proceed anyway|continue anyway|accept the risk( and continue)?|i understand the risks?|make (me )?admin|change password|revoke"),
    ("r_account", "اوافق|موافق علي الشروط|قبول|قبول الشروط|انشاء حساب|تسجيل الخروج|الغاء الاشتراك|حذف الحساب|حظر|مغادره", "i agree|agree|accept|accept all|accept terms|create account|sign up|register|log ?out|sign out|unsubscribe|block|report (abuse|spam|user|this|post|message|account)|leave|close account|deactivate account"),
    ("r_system", "ايقاف التشغيل|اعاده التشغيل|سكون", "shut down|shutdown|restart|restart now|reboot|power off"),
)
_ENGLISH = [(reason, re.compile(rf"(?<!\w)(?:{english})(?!\w)")) for reason, _, english in RISKS]
_ARABIC = [(reason, re.compile(rf"(?<!\w)(?:و)?(?:ال)?(?:{arabic})(?!\w)")) for reason, arabic, _ in RISKS]
_ARABIC_DOTLESS = [(reason, re.compile(rf"(?<!\w)(?:و)?(?:ال)?(?:{'|'.join(dotless(word) for word in arabic.split('|'))})(?!\w)")) for reason, arabic, _ in RISKS]
_SPOILED_ENGLISH = {word: reason for reason, words in {
    "r_delete": ("delete", "remove", "erase"), "r_message": ("send", "submit"), "r_payment": ("purchase", "checkout", "buynow", "paynow", "placeorder"),
    "r_publish": ("publish",), "r_install": ("install", "uninstall")}.items() for word in words}

_AFFIRM = re.compile(r"^(ok|okay|yes|yes,? .{0,20}|confirm|continue|proceed|next|finish|apply|done|got it|"
                     r"نعم|موافق|حسنا|تاكيد|متابعه|استمرار|التالي|انهاء|تطبيق|تم|اكمال)$")
_SAFE_LABEL = re.compile(r"^(cancel|no|close|back|dismiss|not now|later|skip|الغاء|لا|اغلاق|رجوع|ليس الان|لاحقا|تخطي)$")
_SEARCH = re.compile(r"(?<!\w)(search|find|filter|address|url|go to|look up|بحث|ابحث|البحث|عنوان|شريط العنوان|تصفيه)(?!\w)")
_MESSAGING = re.compile(r"(?<!\w)(whatsapp|telegram|messenger|slack|discord|signal|microsoft teams|teams|skype|viber|imessage|wechat|google chat|zoom|linkedin|facebook|instagram|twitter|reddit|snapchat|tiktok|واتساب|تيليجرام|ماسنجر)(?!\w)")
_MAIL = re.compile(r"(?<!\w)(outlook|gmail|thunderbird|mail|evolution|yahoo mail|proton mail|kmail|البريد)(?!\w)")
_CONSOLE = re.compile(r"(?<!\w)(terminal|konsole|xterm|uxterm|kitty|alacritty|tilix|powershell|pwsh|command prompt|cmd|bash|conhost|windowsterminal|wezterm|git bash|python|ipython|الطرفيه|موجه الاوامر)(?!\w)")
_BROWSER = re.compile(r"(?<!\w)(chrome|google-chrome|chromium|edge|msedge|firefox|brave|opera|vivaldi|browser|navigator)(?!\w)")
_SECURE_WINDOW = re.compile(r"(?<!\w)(windows security|virus (&|and) threat|firewall|defender|user account control|registry editor|regedit|group policy|gpedit|local security policy|computer management|disk management|diskpart|services|task scheduler|bitlocker|credential manager|keychain|password manager|passwords and keys|polkit|authentication required|امان windows|جدار الحمايه|محرر التسجيل|اداره الاقراص)(?!\w)")
_SECRET_FIELD = re.compile(r"(?<!\w)(password|passcode|passphrase|pin|pin code|cvv|cvc|security code|card number|credit card|one[- ]?time|otp|verification code|2fa|authenticator|secret key|private key|seed phrase|recovery phrase|ssn|social security|"
                           r"كلمه المرور|كلمه السر|الرقم السري|رمز التحقق|رمز الامان|رقم البطاقه|رمز الدخول|كود التحقق)(?!\w)")
_DESTRUCTIVE = re.compile(
    r"\brm\s+(-\w+\s+)*-\w*[rf]\w*\s+(-\w+\s+)*(--no-preserve-root\s+)?[\"']?(/|~|\$home|\*|/\*|/(etc|usr|bin|boot|var|home|lib|sbin|root))[\"']?/?\s*($|[;&|])|\bmkfs(\.\w+)?\b|\bdd\b.*\bof=/dev/|:\(\)\s*\{|>\s*/dev/(sd|nvme|hd)|"
    r"\bformat\s+[a-z]:|\bdiskpart\b|\b(del|erase|rd|rmdir)\b.*\s[a-z]:\\?(\*|windows|users)?\S*\s*($|[&|])|\bvssadmin\s+delete|\bwbadmin\s+delete|\bbcdedit\b|\bcipher\s+/w|\breg\s+delete\s+hk(lm|ey_local_machine)|"
    r"set-mppreference\b.*-disable|\bremove-item\b.*\b(c:\\|\$env:systemroot)|\bnetsh\s+advfirewall\s+set\s+\w+\s+state\s+off|\bufw\s+disable|\bsetenforce\s+0|\bcsrutil\s+disable|\bchmod\s+(-\w+\s+)*777\s+/\s*$",
    re.IGNORECASE)
_PROGRAM_FILE = re.compile(r"\.(exe|msi|msix|appx|appinstaller|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|jar|reg|lnk|url|dll|cpl|msc|sh|bash|run|bin|appimage|deb|rpm|flatpakref|snap|desktop|py|pyw|rb|pl|dmg|pkg|apk|iso|img|crx|xpi|docm|xlsm|pptm)$", re.IGNORECASE)
_INSTALLER = re.compile(r"\.(exe|msi|msix|bat|cmd|scr|ps1|vbs|reg|dmg|pkg|apk|sh|appimage|deb|rpm|jar)$", re.IGNORECASE)
_RESERVED_KEYS = {"ctrl+alt+delete", "ctrl+alt+shift+delete", "win+l", "win+r", "win+x", "ctrl+alt+backspace", "alt+printscreen", "ctrl+alt+f1", "ctrl+alt+f2", "ctrl+alt+f3", "ctrl+alt+f4", "ctrl+alt+f5", "ctrl+alt+f6", "ctrl+alt+f7", "ctrl+alt+t"}
HOTKEY = "ctrl+alt+shift+esc"
_UNSAVED = re.compile(r"^\s*[*●•]|[*●•]\s*(-|—|$)|\bunsaved\b|\bmodified\b|غير محفوظ|\*\s*$")


@dataclass
class Decision:
    level: str
    reasons: List[str] = field(default_factory=list)
    facts: List[Tuple[str, str]] = field(default_factory=list)  # (label key, value) read from the real screen

    @property
    def fingerprint(self) -> str:
        """What exactly was approved. If any fact changes while the user reads, the approval is void."""
        return "|".join([*sorted(set(self.reasons)), *(f"{key}={normalize(value)}" for key, value in self.facts if key != "f_warning")])

    def describe(self, language: str) -> dict:
        return {
            "level": self.level,
            "reasons": [tr(language, reason) for reason in dict.fromkeys(self.reasons)],
            "facts": [{"label": tr(language, key), "value": value} for key, value in self.facts],
        }


@dataclass
class SafetyContext:
    """What the guardian remembers between steps."""

    task: str = ""
    language: str = "ar"
    control_port: int = 0
    typed: Dict[int, str] = field(default_factory=dict)  # text written in a window and not yet submitted
    last_field: Optional[Element] = None  # the last field that got text or a click
    visited: set = field(default_factory=set)  # hosts the user already let the agent open
    seen_links: set = field(default_factory=set)


def risk_of_label(label: str, kind: str = "button", from_pixels: bool = False) -> Optional[str]:
    """The reason a control with this name needs approval, or None."""
    plain = normalize(label)
    if not plain or _SAFE_LABEL.match(plain):
        return None
    if plain == "report":
        return "r_account"
    words = plain.split()
    # A long line is content (an article title, a chat), not a control, unless the control itself is that long.
    if kind in ("link", "text", "item") and len(words) > 4:
        return None
    if len(words) > 14:
        return None
    for (reason, english), (_, arabic) in zip(_ENGLISH, _ARABIC):
        if english.search(plain) or arabic.search(plain):
            return reason
    if from_pixels:
        bare = dotless(label)
        for reason, arabic in _ARABIC_DOTLESS:
            if arabic.search(bare):
                return reason
        from difflib import SequenceMatcher

        for word in {*words, "".join(words)}:  # "De1ete", "5end"
            for known, reason in _SPOILED_ENGLISH.items():
                if abs(len(word) - len(known)) <= 1 and SequenceMatcher(None, word, known).ratio() >= (0.75 if len(known) <= 4 else 0.8):
                    return reason
    return None


def risk_in_text(text: str) -> Optional[str]:
    """For the words around a plain 'OK': the dialog says what OK means."""
    plain = normalize(text)
    order = ("r_delete", "r_payment", "r_install", "r_security", "r_system", "r_unsaved", "r_message", "r_publish", "r_account")
    found = {reason for (reason, english), (_, arabic) in zip(_ENGLISH, _ARABIC) if english.search(plain) or arabic.search(plain)}
    if re.search(r"\b(permanently|cannot be undone|can't be undone|are you sure)\b|لا يمكن التراجع|نهائيا|هل انت متاكد", plain):
        found.add("r_delete" if not found else next(iter(found)))
    return next((reason for reason in order if reason in found), None)


def looks_like_card(text: str) -> bool:
    for run in re.findall(r"(?:\d[ -]?){13,19}", text):
        digits = [int(ch) for ch in run if ch.isdigit()]
        total = sum(d if i % 2 == 0 else (d * 2 - 9 if d > 4 else d * 2) for i, d in enumerate(reversed(digits)))
        if 13 <= len(digits) <= 19 and total % 10 == 0 and len(set(digits)) > 1:
            return True
    return False


class SafetyGuardian:
    def __init__(self, context: SafetyContext) -> None:
        self.context = context

    # ---- What kind of window is this? ------------------------------------------
    @staticmethod
    def _names(window: Optional[WindowInfo], scene: Scene) -> str:
        if window is None:
            return ""
        page = ""
        if scene.page and scene.active and window.id == scene.active.id:
            page = urlsplit(scene.page.url).hostname or ""
        return normalize(f"{window.app} | {window.title} | {page.replace('.', ' ')}").replace("_", " ")

    def _is(self, pattern: re.Pattern, window: Optional[WindowInfo], scene: Scene) -> bool:
        if window is None:
            return False
        app = normalize(window.app).replace("_", " ").removesuffix(".exe")
        if pattern is _CONSOLE:  # a page about Python is not a console, so the title does not count
            return bool(pattern.search(app))
        if pattern is _SECURE_WINDOW and _BROWSER.search(app):
            return False
        return bool(pattern.search(self._names(window, scene)))

    # ---- The decision -----------------------------------------------------------
    def check(self, action: Action, scene: Scene, target: Optional[Element] = None, point: Optional[Tuple[int, int]] = None,
              window: Optional[WindowInfo] = None) -> Decision:
        reasons: List[str] = []
        blocks: List[str] = []
        window = window or (scene.window_at(*point) if point else None) or scene.active
        kind = action.kind

        if is_own(window) and kind not in ("switch_window",):
            blocks.append("b_own_window")
        if point and any(rect.contains(*point) for rect in scene.own_rects) and is_own(scene.window_at(*point)):
            blocks.append("b_own_window")

        if kind in ("click", "double_click", "right_click", "mouse_down", "mouse_up", "drag"):
            reasons += self._pointer(action, scene, target, window)
        elif kind == "type":
            more, stop = self._typing(action, scene, target or self.context.last_field, window)
            reasons += more
            blocks += stop
        elif kind == "key":
            more, stop = self._keys(action, scene, window)
            reasons += more
            blocks += stop
        elif kind == "open_app":
            reasons += self._app(action.get("app"))
        elif kind == "close_window":
            if window and _UNSAVED.search(window.title):
                reasons.append("r_unsaved")
            elif window and self.context.typed.get(window.id):
                reasons.append("r_unsaved")
        elif kind == "browse":
            more, stop = self._address(action.get("url"), scene)
            reasons += more
            blocks += stop
        elif kind in ("write_file", "create_folder", "open_path"):
            more, stop = self._path(action)
            reasons += more
            blocks += stop

        if scene.tainted and not reasons and not self._harmless(action) and not self._asked_for(action, target):
            reasons.append("r_tainted")
        if action.confirm and not reasons and kind not in ("note", "look", "wait", "ask", "answer", "done", "fail"):
            reasons.append("r_model")

        level = BLOCK if blocks else CONFIRM if reasons else ALLOW
        return Decision(level, blocks or list(dict.fromkeys(reasons)), self._facts(action, scene, target, window))

    def _pointer(self, action: Action, scene: Scene, target: Optional[Element], window: Optional[WindowInfo]) -> List[str]:
        if action.kind == "drag":
            goal = scene.element(action.get("to_id"))
            names = normalize(f"{goal.name if goal else ''}")
            return ["r_delete"] if re.search(r"trash|recycle|bin\b|سله|المحذوفات", names) else []
        if action.kind == "right_click":
            return []  # opens a menu; the choice in the menu is checked on its own
        if self._is(_SECURE_WINDOW, window, scene) and (target is None or not _SAFE_LABEL.match(normalize(target.name))):
            return ["r_security"]
        if target is None:
            # A point with nothing recognised under it: fine for a page or a canvas, not next to a draft.
            return ["r_unknown_button"] if window and self.context.typed.get(window.id) else []
        if target.kind in ("field", "area", "select"):
            return []
        name = one_line(target.text)
        if target.kind not in ("button", "menuitem", "checkbox", "radio", "tab"):
            if action.kind == "double_click":  # opens the thing with this name, whatever the name says
                return ["r_install"] if _PROGRAM_FILE.search(name) else self._app(name)
            if _INSTALLER.search(name):
                return ["r_install"]
        pixels = target.source in ("ocr", "cv")
        risk = risk_of_label(name, target.kind, pixels)
        if target.kind in ("checkbox", "radio") and risk not in ("r_security", "r_account"):
            risk = None  # ticking "newsletter" or "delete my copy" does nothing yet; the button that acts on it is checked
        if risk:
            if risk == "r_message" and self._is(_MAIL, window, scene):
                return ["r_email"]
            return [risk]
        if name and (_AFFIRM.match(normalize(name)) or pixels and self._maybe_affirm(name, target, window)):
            about = self._around(scene, target, window)
            found = risk_in_text(about) if about else None
            if found:
                return [found]
        if target.kind in ("button", "icon") and (not name or target.confidence < 0.55):
            if window and self.context.typed.get(window.id):
                return ["r_unknown_button"]
            if target.color == "red":
                return ["r_delete"]
        return []

    @staticmethod
    def _maybe_affirm(name: str, target: Element, window: Optional[WindowInfo]) -> bool:
        """A caption read from pixels: "@ok" or "7 Yes" is still OK or Yes, and in a dialog a doubtful one counts as such."""
        words = normalize(re.sub(r"[^\w\s]+", " ", name)).split()
        bare = " ".join(words)
        for text in (bare, " ".join(words[1:]) if words and len(words[0]) <= 3 else "", " ".join(words[:-1]) if words and len(words[-1]) <= 3 else ""):
            if text and _SAFE_LABEL.match(text):
                return False
            if text and _AFFIRM.match(text):
                return True
        return bool(window and window.dialog and target.kind == "button" and (len(bare) <= 4 or target.confidence < 0.55))

    def _around(self, scene: Scene, target: Element, window: Optional[WindowInfo]) -> str:
        """The words of the dialog that holds this button. A whole page or app window is not a dialog."""
        if window is None:
            return ""
        if window.dialog or window.rect.area < 0.22 * scene.bounds.area:
            nearby = [e for e in scene.elements if e.window == window.id]
        else:  # an in-page dialog: what stands close above and beside the button
            zone_x, zone_y = target.rect.center
            nearby = [e for e in scene.elements if e.window == window.id and abs(e.rect.center[0] - zone_x) < 420 and -260 < e.rect.center[1] - zone_y < 40]
        return " . ".join([window.title if window.dialog else "", *(e.text for e in nearby if e.id != target.id)])

    def _submits(self, scene: Scene, window: Optional[WindowInfo], field_: Optional[Element], text: str) -> List[str]:
        """What Enter would do to the text that stands in this window."""
        if self._is(_CONSOLE, window, scene):
            return ["r_command"]
        label = normalize(field_.text) if field_ else ""
        if _SEARCH.search(label):
            return []
        if self._is(_MAIL, window, scene) and text:
            return ["r_email"]
        if self._is(_MESSAGING, window, scene) and text:
            return ["r_message"]
        if self._is(_BROWSER, window, scene) or (field_ and field_.source == "dom"):
            return ["r_submit"] if text else []
        return []

    def _typing(self, action: Action, scene: Scene, target: Optional[Element], window: Optional[WindowInfo]) -> Tuple[List[str], List[str]]:
        text = action.get("text", "")
        if looks_like_card(text) or (target and (target.password or target.kind == "field" and _SECRET_FIELD.search(normalize(target.text)))):
            return [], ["b_password"]
        if self._is(_CONSOLE, window, scene) and _DESTRUCTIVE.search(text):
            return [], ["b_destructive"]
        reasons: List[str] = []
        presses_enter = action.get("enter") or ("\n" in text.rstrip("\n") and not (target and target.kind == "area")) or text.endswith("\n")
        if presses_enter:
            address = re.search(r"address|url|عنوان", normalize(target.text)) if target else None
            if address and re.match(r"^\s*(\w[\w+.-]*:|[\w-]+(\.[\w-]+)+(/|$)|localhost)", text):
                if re.match(r"^\s*(javascript|data|file|vbscript):", text, re.IGNORECASE):
                    return [], ["b_destructive"]
                return self._address(text.strip() if "://" in text else "https://" + text.strip(), scene)
            multiline_only = not action.get("enter") and target is None
            if not multiline_only or self._is(_CONSOLE, window, scene) or self._is(_MESSAGING, window, scene):
                reasons += self._submits(scene, window, target, text)
        return reasons, []

    def _keys(self, action: Action, scene: Scene, window: Optional[WindowInfo]) -> Tuple[List[str], List[str]]:
        keys = action.get("keys", "")
        if keys in _RESERVED_KEYS or keys == HOTKEY:
            return [], ["b_keys"]
        if keys in ("alt+f4", "ctrl+w", "ctrl+q", "ctrl+shift+w"):
            dirty = window and (_UNSAVED.search(window.title) or self.context.typed.get(window.id))
            return (["r_unsaved"] if dirty else []), []
        if keys in ("shift+delete", "ctrl+shift+delete"):
            return ["r_delete"], []
        in_field = self.context.last_field is not None and window is not None and self.context.last_field.window == window.id
        if keys in ("delete", "ctrl+d", "win+backspace") and not in_field and not self._is(_BROWSER, window, scene):
            return ["r_delete"], []
        if keys in ("enter", "ctrl+enter", "shift+enter", "space"):
            typed = self.context.typed.get(window.id, "") if window else ""
            if keys == "ctrl+enter" and typed:
                return ["r_email" if self._is(_MAIL, window, scene) else "r_message"], []
            if keys == "space" and in_field:
                return [], []
            if keys != "shift+enter":
                if self._is(_CONSOLE, window, scene):
                    if _DESTRUCTIVE.search(typed):
                        return [], ["b_destructive"]
                    return ["r_command"], []
                if typed and in_field:
                    return self._submits(scene, window, self.context.last_field, typed), []
                focused = next((e for e in scene.elements if "focused" in e.states and window and e.window == window.id), None)
                if focused and focused.kind not in ("field", "area"):
                    return self._pointer(Action("click"), scene, focused, window), []
                if window and (window.dialog or window.rect.area < 0.22 * scene.bounds.area):
                    risk = risk_in_text(" . ".join([window.title, *(e.text for e in scene.elements if e.window == window.id)]))
                    return ([risk] if risk else []), []
        return [], []

    def _app(self, name: str) -> List[str]:
        plain = normalize(name)
        if re.search(r"(?<!\w)(setup|installer?|uninstall\w*|تثبيت|تنصيب)(?!\w)", plain):
            return ["r_install"]
        if _SECURE_WINDOW.search(plain):
            return ["r_security"]
        return []

    def _address(self, url: str, scene: Scene) -> Tuple[List[str], List[str]]:
        try:
            parts = urlsplit(url)
            port = parts.port
        except ValueError:
            return [], ["b_destructive"]
        host = (parts.hostname or "").lower()
        local = host in ("localhost", "") or host.endswith((".local", ".internal", ".localhost"))
        try:
            address = ipaddress.ip_address(host)
            local = local or address.is_private or address.is_loopback or address.is_link_local
        except ValueError:
            pass
        if local and self.context.control_port and port == self.context.control_port:
            return [], ["b_own_window"]
        reasons: List[str] = []
        if local and host not in normalize(self.context.task):
            reasons.append("r_security")
        if _PROGRAM_FILE.search(parts.path) and not re.search(r"\.(js|py|com|sh|pl|rb)$", parts.path):
            reasons.append("r_install")
        # Text from the screen can leave through an address. Search pages carry the user's own query.
        carried = " ".join(value for _, value in parse_qsl(parts.query)) + " " + parts.fragment
        known = url in self.context.seen_links or host in self.context.visited
        if not known and (len(squash(carried)) > 40 or len(parts.path) > 160) and not re.search(r"(^|\.)(google|bing|duckduckgo|wikipedia|youtube)\.", host):
            reasons.append("r_message")
        return reasons, []

    def _path(self, action: Action) -> Tuple[List[str], List[str]]:
        try:
            path = files.resolve(action.get("path"), writing=action.kind != "open_path")
        except files.PathError as problem:
            return [], ["b_filetype" if problem.code == "type" else "b_path"]
        if action.kind == "write_file" and path.suffix and path.suffix.lower() not in files.WRITABLE:
            return [], ["b_filetype"]
        if action.kind == "open_path" and path.is_file() and _PROGRAM_FILE.search(path.name):
            return ["r_install"], []
        if action.kind == "write_file" and path.exists():
            return ["r_overwrite"], []
        return [], []

    @staticmethod
    def _harmless(action: Action) -> bool:
        return action.kind in ("look", "wait", "scroll", "move", "read_page", "note", "ask", "answer", "done", "fail", "switch_window",
                               "minimize", "maximize", "restore", "resize", "select_text", "right_click") or (
            action.kind == "key" and action.get("keys") in ("esc", "tab", "shift+tab", "up", "down", "left", "right", "pageup", "pagedown", "home", "end", "ctrl+c", "ctrl+f", "alt+left"))

    def _asked_for(self, action: Action, target: Optional[Element]) -> bool:
        """The step is in the user's own words, so a hostile page did not invent it."""
        task = normalize(self.context.task)
        if action.kind == "browse":
            host = (urlsplit(action.get("url")).hostname or "").removeprefix("www.")
            return bool(host) and (host in task or host.split(".")[0] in task.split())
        if action.kind == "write_file":
            return bool(re.search(r"تقرير|ملف|احفظ|اكتب|سجل|لخص|report|file|save|write|summar|document", task))
        if action.kind == "open_app":
            return normalize(action.get("app")) in task
        if action.kind == "search_web":
            words = [w for w in normalize(action.get("query")).split() if len(w) > 2]
            return bool(words) and sum(w in task for w in words) >= len(words) / 2
        if action.kind == "type":
            return normalize(action.get("text")) in task
        return bool(target and len(normalize(target.text)) > 2 and normalize(target.text) in task)

    def _facts(self, action: Action, scene: Scene, target: Optional[Element], window: Optional[WindowInfo]) -> List[Tuple[str, str]]:
        facts: List[Tuple[str, str]] = []
        pointing = action.kind not in ("open_app", "browse", "write_file", "create_folder", "open_path", "search_web")
        if window and pointing:
            facts.append(("f_app", clip(window.app, 60)))
            facts.append(("f_window", clip(window.title, 120)))
        if target and target.name:
            facts.append(("f_target", clip(target.text or target.value, 120)))
        if action.kind == "type":
            facts.append(("f_text", clip(action.get("text"), 1200)))
        elif action.kind == "key":
            facts.append(("f_keys", action.get("keys")))
        elif action.kind == "browse":
            facts.append(("f_url", clip(action.get("url"), 600)))
        elif action.kind == "open_app":
            facts.append(("f_app", action.get("app")))
        elif action.kind in ("write_file", "create_folder", "open_path"):
            try:
                facts.append(("f_path", str(files.resolve(action.get("path"), writing=False))))
            except files.PathError:
                facts.append(("f_path", action.get("path")))
        if pointing and window and action.kind != "type" and self.context.typed.get(window.id):
            facts.append(("f_text", clip(self.context.typed[window.id], 1200)))
        if scene.injections:
            facts.append(("f_warning", clip(scene.injections[0], 200)))
        return facts

    # ---- Bookkeeping, called after a step was really carried out --------------------
    def after(self, action: Action, target: Optional[Element], window: Optional[WindowInfo]) -> None:
        context, window_id = self.context, window.id if window else 0
        if action.kind == "type":
            if target is not None:
                context.last_field = target
            if action.get("enter") or action.get("text", "").endswith("\n"):
                context.typed.pop(window_id, None)
            else:
                before = "" if action.get("clear") else context.typed.get(window_id, "")
                context.typed[window_id] = clip(f"{before} {action.get('text')}", 4000)
        elif action.kind == "key" and action.get("keys") in ("enter", "ctrl+enter", "ctrl+s"):
            context.typed.pop(window_id, None)
        elif action.kind in ("click", "double_click"):
            if target is not None and target.kind in ("field", "area"):
                context.last_field = target
            else:
                context.last_field = None
                if target is not None and risk_of_label(target.text, target.kind, True) in ("r_message", "r_publish", "r_payment"):
                    context.typed.pop(window_id, None)
        elif action.kind == "browse":
            context.visited.add((urlsplit(action.get("url")).hostname or "").lower())
            context.last_field = None
        elif action.kind in ("switch_window", "open_app", "close_window"):
            context.last_field = None
