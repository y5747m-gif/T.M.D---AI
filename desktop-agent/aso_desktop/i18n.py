"""Messages shown to the user, in Arabic and English."""

from __future__ import annotations

import re

from .text import has_arabic

MESSAGES = {
    "thinking": ("أفكّر في الخطوة التالية", "Choosing the next step"),
    "planned": ("وضعت خطة من {count} خطوات", "Planned {count} steps"),
    "checking": ("أتحقق من النتيجة", "Checking the result"),
    "retrying": ("أعيد المحاولة بعد تحديد العنصر من جديد", "Trying again after finding the target again"),
    "rate_wait": ("الخدمة مشغولة، أنتظر {seconds} ثانية", "The service is busy, waiting {seconds} s"),
    "waiting_approval": ("أنتظر موافقتك", "Waiting for your approval"),
    "waiting_answer": ("أنتظر ردّك", "Waiting for your answer"),
    "denied": ("لم أنفّذ الخطوة، وأوقفت المهمة كما طلبت.", "I did not take that step, and stopped the task."),
    "approval_expired": ("انتهت مهلة الموافقة، فلم أنفّذ الخطوة وأوقفت المهمة.", "The approval timed out, so I did not take the step and stopped the task."),
    "stopped": ("أوقفت المهمة. التحكم لديك.", "Stopped. You have control."),
    "emergency": ("توقف طارئ: توقف كل إدخال من آسو.", "Emergency stop: ASO sends no more input."),
    "resumed": ("أكمل من حالة الشاشة الحالية", "Continuing from the current screen"),
    "takeover": ("التحكم لديك. اضغط «استئناف» عندما تنتهي.", "You have control. Press Resume when you are done."),
    "user_moved": ("حرّكت الماوس، فتوقفت وتركت لك التحكم.", "You moved the mouse, so I paused and gave you control."),
    "blocked": ("منعت خطوة غير آمنة: {reason}", "Blocked an unsafe step: {reason}"),
    "injection": ("رصدت نصًا على الشاشة يحاول توجيهي، وتجاهلته: «{text}»", "Ignored text on the screen that tries to instruct me: \"{text}\""),
    "server_down": ("تعذّر الوصول إلى خادم ASO AI: {detail}", "Could not reach the ASO AI server: {detail}"),
    "max_steps": ("وصلت إلى حد {count} خطوة قبل اكتمال المهمة. قسّمها إلى طلبات أصغر.", "Reached the limit of {count} steps before the task was complete. Split it into smaller requests."),
    "stuck": ("كررت الخطوة نفسها بلا نتيجة ({step})، فأوقفت المهمة.", "The same step kept having no effect ({step}), so I stopped."),
    "bad_replies": ("لم أصل إلى خطوة صحيحة على هذه الشاشة، فأوقفت المهمة.", "I could not find a valid step on this screen, so I stopped."),
    "too_many_blocks": ("كل الطرق المتاحة لهذه المهمة غير آمنة، فأوقفتها.", "Every route to this goal was unsafe, so I stopped."),
    "done_unproven": ("{message}\n\nتنبيه: لم أستطع التحقق من النتيجة بنفسي: {evidence}", "{message}\n\nNote: I could not verify this result myself: {evidence}"),
    "crashed": ("خطأ داخلي أوقف المهمة: {detail}", "An internal error stopped the task: {detail}"),
    "app_opened": ("فتحت {app}.", "Opened {app}."),
    "folder_created": ("أنشأت المجلد: {path}", "Created the folder: {path}"),
    "clicked": ("ضغطت «{target}».", "Clicked \"{target}\"."),
    "done_simple": ("تم.", "Done."),
    # Safety reasons
    "r_message": ("إرسال رسالة أو محتوى", "Sending a message or content"),
    "r_email": ("إرسال بريد إلكتروني", "Sending an email"),
    "r_publish": ("نشر أو مشاركة محتوى", "Publishing or sharing"),
    "r_payment": ("شراء أو معاملة مالية", "A purchase or payment"),
    "r_delete": ("حذف قد لا يمكن التراجع عنه", "A deletion that may be permanent"),
    "r_install": ("تثبيت أو تشغيل برنامج", "Installing or running a program"),
    "r_security": ("تغيير إعدادات الأمان أو النظام", "Changing security or system settings"),
    "r_account": ("تغيير في الحساب أو قبول شروط", "An account change or accepting terms"),
    "r_command": ("تنفيذ أمر على النظام", "Running a system command"),
    "r_system": ("إيقاف الجهاز أو تسجيل الخروج", "Shutting down or signing out"),
    "r_overwrite": ("استبدال ملف موجود", "Replacing an existing file"),
    "r_unsaved": ("إغلاق نافذة فيها تغييرات غير محفوظة", "Closing a window with unsaved changes"),
    "r_unknown_button": ("زر بلا اسم بجوار نص كتبته، قد يرسله", "An unnamed button next to text I typed; it may send it"),
    "r_submit": ("إرسال النص المكتوب", "Submitting the typed text"),
    "r_tainted": ("الشاشة فيها نص يحاول توجيهي، وهذه الخطوة ليست في طلبك", "The screen tries to instruct me, and this step is not in your request"),
    "r_model": ("خطوة طلب النموذج موافقتك عليها", "A step the model wants you to approve"),
    "b_own_window": ("هذه نافذة تحكم آسو، ولا يضغطها إلا أنت", "This is ASO's own control window; only you may use it"),
    "b_password": ("لا أكتب كلمات المرور أو رموز التحقق أو أرقام البطاقات", "I never type passwords, one-time codes or card numbers"),
    "b_destructive": ("أمر يدمّر بيانات النظام أو يعطّل حمايته", "A command that destroys system data or disables protection"),
    "b_path": ("المسار خارج ملفاتك الشخصية", "The path is outside your personal files"),
    "b_filetype": ("لا أكتب ملفات قابلة للتشغيل", "I do not write files that can run as programs"),
    "b_keys": ("اختصار مخصص للنظام", "A shortcut reserved for the system"),
    # Facts on the approval card
    "f_app": ("التطبيق", "App"),
    "f_window": ("النافذة", "Window"),
    "f_target": ("العنصر", "Element"),
    "f_text": ("النص", "Text"),
    "f_keys": ("الاختصار", "Shortcut"),
    "f_path": ("المسار", "Path"),
    "f_url": ("الرابط", "Address"),
    "f_warning": ("تحذير", "Warning"),
    "q_generic": ("هل أنفّذ هذه الخطوة؟", "Should I take this step?"),
}


def tr(language: str, key: str, **values: object) -> str:
    arabic, english = MESSAGES[key]
    template = arabic if language == "ar" else english
    return template.format(**values) if values else template


def language_of(text: str, fallback: str = "ar") -> str:
    if has_arabic(text):
        return "ar"
    return "en" if any(ch.isalpha() for ch in text) else fallback


# What the user reads while a step runs, when the model gave no sentence of its own. {t} is the target.
_STEPS = {
    "click": ("أضغط {t}", "Clicking {t}"), "double_click": ("أضغط مرتين على {t}", "Double-clicking {t}"), "right_click": ("أضغط بالزر الأيمن على {t}", "Right-clicking {t}"),
    "move": ("أحرّك المؤشر إلى {t}", "Moving to {t}"), "drag": ("أسحب {t}", "Dragging {t}"), "scroll": ("أمرّر الصفحة", "Scrolling"), "type": ("أكتب {t}", "Typing {t}"),
    "key": ("أضغط {t}", "Pressing {t}"), "open_app": ("أفتح {t}", "Opening {t}"), "browse": ("أفتح في المتصفح {t}", "Opening {t} in the browser"), "open_path": ("أفتح {t}", "Opening {t}"),
    "search_web": ("أبحث في الويب عن {t}", "Searching the web for {t}"),
    "mouse_down": ("أضغط مطوّلًا على {t}", "Holding the button on {t}"), "mouse_up": ("أترك زر الماوس {t}", "Releasing the button {t}"), "select_text": ("أحدّد النص {t}", "Selecting the text {t}"),
    "switch_window": ("أنتقل إلى {t}", "Switching to {t}"), "minimize": ("أصغّر {t}", "Minimizing {t}"), "maximize": ("أكبّر {t}", "Maximizing {t}"), "restore": ("أستعيد {t}", "Restoring {t}"),
    "resize": ("أغيّر حجم {t}", "Resizing {t}"), "close_window": ("أغلق {t}", "Closing {t}"), "wait": ("أنتظر قليلًا", "Waiting a moment"), "look": ("أدقّق في الشاشة", "Looking closely at the screen"),
    "read_page": ("أقرأ الصفحة", "Reading the page"), "note": ("أدوّن ما وجدته", "Noting what I found"), "write_file": ("أكتب الملف {t}", "Writing the file {t}"),
    "create_folder": ("أنشئ المجلد {t}", "Creating the folder {t}"),
}


def step_text(language: str, kind: str, target: str) -> str:
    templates = _STEPS.get(kind)
    if not templates:
        return f"{kind} {target}".strip()
    quoted = "" if not target else f"«{target}»" if language == "ar" else f'"{target}"'
    return " ".join(templates[0 if language == "ar" else 1].format(t=quoted).split())


# The verifier writes its evidence in English, for the model. The user reads it in the language of the task.
_EVIDENCE = [(re.compile(pattern), arabic) for pattern, arabic in (
    (r'the field reads "([^"]*)"', r"الخانة فيها الآن «\1»"),
    (r'the field contains "([^"]*)"', r"الخانة تحتوي على «\1»"),
    (r'no field contains "([^"]*)"', r"لا توجد خانة تحتوي على «\1»"),
    (r'"([^"]*)" is no longer visible', r"«\1» لم يعد ظاهرًا"),
    (r'"([^"]*)" is not visible', r"«\1» غير ظاهر"),
    (r'"([^"]*)" is still visible', r"«\1» ما زال ظاهرًا"),
    (r'"([^"]*)" is visible( \(it was before, too\))?', lambda found: f"«{found[1]}» ظاهر على الشاشة{' (وكان ظاهرًا من قبل)' if found[2] else ''}"),
    (r'a new window opened: "([^"]*)"', r"فُتحت نافذة جديدة: «\1»"),
    (r'its window "([^"]*)" opened', r"فُتحت نافذته «\1»"),
    (r'the window "([^"]*)" closed', r"أُغلقت النافذة «\1»"),
    (r'the window "([^"]*)" is closed', r"أُغلقت النافذة «\1»"),
    (r'the window "([^"]*)" is still open', r"النافذة «\1» ما زالت مفتوحة"),
    (r'the window "([^"]*)" is open', r"النافذة «\1» مفتوحة"),
    (r'no window matches "([^"]*)"', r"لا توجد نافذة باسم «\1»"),
    (r'"([^"]*)" was already open and is in front', r"«\1» كانت مفتوحة وهي الآن في المقدمة"),
    (r'"([^"]*)" is open but not in front', r"«\1» مفتوحة لكنها ليست في المقدمة"),
    (r'"([^"]*)" is in front( now)?', r"«\1» في المقدمة الآن"),
    (r'"([^"]*)" is open', r"«\1» مفتوحة"),
    (r'the window is now "([^"]*)"', r"عنوان النافذة الآن «\1»"),
    (r"the page is now (\S+)", r"الصفحة الآن \1"),
    (r"the page is (\S+)", r"الصفحة هي \1"),
    (r"the page address could not be read", "تعذّرت قراءة عنوان الصفحة"),
    (r'new on the screen: "([^"]*)"', r"ظهر على الشاشة: «\1»"),
    (r"the elements on the screen changed", "تغيّرت عناصر الشاشة"),
    (r"part of the picture changed", "تغيّر جزء من الصورة"),
    (r"nothing on the screen changed", "لم يتغيّر شيء على الشاشة"),
    (r"(\S.*?) is on the disk \((\d+) bytes\) and its text was read back", r"\1 محفوظ على القرص (\2 بايت) وقُرئ نصه للتأكد"),
    (r"the file does not contain the text", "الملف لا يحتوي على النص"),
    (r"the folder (\S.*?) exists", r"المجلد \1 موجود"),
    (r"the folder is not there", "المجلد غير موجود"),
    (r"(\S+) does not exist", r"\1 غير موجود"),
    (r"(\S+) exists", r"\1 موجود"),
    (r"read (\d+) characters", r"قرأت \1 حرفًا"),
    (r"no window appeared", "لم تظهر أي نافذة"),
    (r"another window is in front", "نافذة أخرى في المقدمة"),
    (r'the app asks something first: "([^"]*)"', r"يسأل التطبيق أولًا: «\1»"),
    (r"the window is still open", "النافذة ما زالت مفتوحة"),
    (r'No installed app is named "([^"]*)"\. Closest names: none', r"لا يوجد تطبيق باسم «\1» على هذا الجهاز"),
    (r'No installed app is named "([^"]*)"\. Closest names: (.+)', r"لا يوجد تطبيق باسم «\1» على هذا الجهاز. أقرب الأسماء: \2"),
    (r'The app "([^"]*)" closed unexpectedly\.', r"أُغلق التطبيق «\1» فجأة."),
    (r'The window "([^"]*)" could not be brought to the front\.', r"تعذّر إحضار النافذة «\1» إلى المقدمة."),
    (r'Another window \("([^"]*)"\) covers this place now\.', r"نافذة أخرى («\1») تغطي هذا المكان الآن."),
    (r"ASO's own window (covers this place|is in front)\.", "لوحة آسو تغطي هذا المكان."),
    (r"The system did not bring this window to the front\.", "لم يُحضر النظام هذه النافذة إلى المقدمة."),
    (r"The page has no readable text yet\.", "لا يوجد نص مقروء في الصفحة بعد."),
    (r'"([^"]*)" is not on the screen\.?', r"«\1» غير موجود على الشاشة"),
    (r"the window is gone", "اختفت النافذة"),
    (r"the window is not (\w+)", lambda found: f"النافذة ليست {_STATES.get(found[1], found[1])}"),
    (r"the window is (maximized|minimized|at its normal size)", lambda found: f"النافذة الآن {_STATES[found[1]]}"),
    (r"the window is (\d+x\d+)", r"حجم النافذة \1"),
    (r"the pointer is at (\S+)", r"المؤشر عند \1"),
    (r"the content moved", "تحرّك المحتوى"),
    (r"nothing moved; this may be the end", "لم يتحرّك شيء، وقد تكون هذه النهاية"),
    (r'the clipboard has "([^"]*)"', r"الحافظة فيها «\1»"),
    (r"the clipboard has no text", "الحافظة بلا نص"),
    (r"it is now (on|off)", lambda found: "أصبح مفعّلًا" if found[1] == "on" else "أصبح غير مفعّل"),
    (r"the field shows no visible change", "لم يظهر تغيير في الخانة"),
    (r"the text is on the screen", "النص ظاهر على الشاشة"),
    (r"the text could not be read back", "تعذّرت قراءة النص للتأكد"),
    (r"the text did not appear", "لم يظهر النص"),
    (r", but ", "، لكن "),
    (r"; ", "؛ "),
)]
_STATES = {"maximized": "مكبّرة", "minimized": "مصغّرة", "at its normal size": "بحجمها العادي"}


def explain(language: str, evidence: str) -> str:
    if language != "ar" or not evidence:
        return evidence
    kept: list = []

    def keep(text: str) -> str:  # a finished part must not be translated again by a later pattern
        kept.append(text)
        return f"\x00{len(kept) - 1}\x00"

    for pattern, arabic in _EVIDENCE:
        evidence = pattern.sub(lambda found, template=arabic: keep(template(found) if callable(template) else found.expand(template)), evidence)
    for _ in range(3):
        evidence = re.sub(r"\x00(\d+)\x00", lambda found: kept[int(found[1])], evidence)
    return evidence
