package ai.asu.octopus.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.asu.octopus.Controller
import ai.asu.octopus.screen.ItemSource
import ai.asu.octopus.screen.ItemType
import ai.asu.octopus.screen.ScreenItem

// ---------------------------------------------------------------------------
// Screen Map debug view (must-have for testing)
// ---------------------------------------------------------------------------

@Composable
fun ScreenMapScreen(controller: Controller) {
    val state by controller.state.collectAsState()
    val map = state.lastMap
    var filter by remember { mutableStateOf("الكل") }

    val items = remember(map, filter) {
        val list = map?.items.orEmpty()
        when (filter) {
            "بنص" -> list.filter { it.label.isNotBlank() }
            "قابل للدوس" -> list.filter { it.isClickable || it.isEditable }
            else -> list
        }
    }

    Column(Modifier.fillMaxSize().background(Abyss.Bg).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("خريطة الشاشة 🗺", color = Abyss.Teal, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text(
            "دي القراءة الحية اللي آسو بيبني عليها قراراته: القراءة الداخلية أولًا، والعين (OCR) عند الحاجة، وبعدين الدمج.",
            color = Abyss.TextMuted, fontSize = 13.sp
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            Button(
                onClick = { controller.refreshMap(fused = false) },
                colors = ButtonDefaults.buttonColors(containerColor = Abyss.Teal, contentColor = Color(0xFF00251C)),
                modifier = Modifier.weight(1f)
            ) { Text("قراءة داخلية", fontWeight = FontWeight.Bold) }
            Button(
                onClick = { controller.refreshMap(fused = true) },
                colors = ButtonDefaults.buttonColors(containerColor = Abyss.Green, contentColor = Color(0xFF00251C)),
                modifier = Modifier.weight(1f)
            ) { Text("قراءة بالعين OCR", fontWeight = FontWeight.Bold) }
        }

        if (map != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                StatChip("العناصر: ${map.items.size}", Modifier.weight(1f))
                StatChip("بنص: ${map.labeledCount}", Modifier.weight(1f))
                StatChip(if (map.usedOcr) "OCR: شغال" else "OCR: مش مستخدم", Modifier.weight(1f))
            }
            Text("التطبيق الحالي: ${map.packageName ?: "—"}", color = Abyss.TextMuted, fontSize = 12.sp)
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("الكل", "بنص", "قابل للدوس").forEach { f ->
                val selected = filter == f
                Box(
                    Modifier.clip(CircleShape)
                        .background(if (selected) Abyss.Teal else Abyss.Panel)
                        .border(1.dp, Abyss.Teal, CircleShape)
                        .padding(horizontal = 14.dp, vertical = 6.dp)
                ) {
                    Text(f, color = if (selected) Color(0xFF00251C) else Abyss.Teal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
            }
        }

        if (map == null) {
            Text(
                "لسه مفيش قراءة. افتح أي تطبيق وبعدين دوس «قراءة داخلية» أو «قراءة بالعين».",
                color = Abyss.TextMuted, fontSize = 15.sp, modifier = Modifier.padding(top = 24.dp)
            )
        } else if (items.isEmpty()) {
            Text("مفيش عناصر مطابقة للفلتر ده.", color = Abyss.TextMuted, fontSize = 15.sp, modifier = Modifier.padding(top = 24.dp))
        } else {
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(bottom = 16.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(items, key = { it.label + it.bounds.left + "," + it.bounds.top }) { item ->
                    ScreenItemRow(item)
                }
            }
        }
    }
}

@Composable
private fun StatChip(text: String, modifier: Modifier = Modifier) {
    Box(
        modifier.clip(RoundedCornerShape(10.dp)).background(Abyss.Panel).padding(vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(text, color = Abyss.Teal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun ScreenItemRow(item: ScreenItem) {
    val (sourceText, sourceColor) = when (item.source) {
        ItemSource.ACCESSIBILITY -> "الوصول" to Abyss.Teal
        ItemSource.OCR -> "العين OCR" to Abyss.Gold
        ItemSource.MERGED -> "مدمج" to Abyss.Green
    }
    val typeText = when (item.type) {
        ItemType.BUTTON -> "زر"
        ItemType.INPUT -> "إدخال"
        ItemType.TEXT -> "نص"
        ItemType.ICON -> "أيقونة"
        ItemType.SCROLLABLE -> "قابل للسحب"
        ItemType.OTHER -> "عنصر"
    }
    Card(
        colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
        shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text(
                    item.label.ifBlank { "(بدون نص)" },
                    color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                Box(
                    Modifier.clip(CircleShape).background(sourceColor.copy(alpha = 0.18f))
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Text(sourceText, color = sourceColor, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("الثقة: ${item.confidence}%", color = if (item.confidence >= 85) Abyss.Green else Abyss.Gold, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                Text("النوع: $typeText", color = Abyss.TextMuted, fontSize = 13.sp)
                if (item.isClickable) Text("قابل للدوس", color = Abyss.Teal, fontSize = 13.sp)
                if (item.isEditable) Text("قابل للكتابة", color = Abyss.Teal, fontSize = 13.sp)
            }
            Text(
                "الحدود: (${item.bounds.left}, ${item.bounds.top}) ${item.bounds.width}×${item.bounds.height} • المركز (${item.centerX.toInt()}, ${item.centerY.toInt()})",
                color = Abyss.TextMuted, fontSize = 11.sp
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Commands guide
// ---------------------------------------------------------------------------

@Composable
fun CommandsGuideScreen() {
    val scroll = rememberScrollState()
    Column(
        Modifier.fillMaxSize().background(Abyss.Bg).padding(16.dp).verticalScroll(scroll),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("تقول إيه لآسو؟ 🎙", color = Abyss.Teal, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text(
            "آسو بيفهم قصدك بالعامية المصرية مش الكلمات الحرفية — «دوس» و«اضغط» و«اختار» زي بعض، و«ابعت» هي «إرسال».",
            color = Abyss.TextMuted, fontSize = 14.sp
        )
        GuideSection(
            "فتح التطبيقات",
            listOf("افتح واتساب" to "يفتح واتساب", "شغل فيسبوك" to "يفتح فيسبوك", "افتحلي الكاميرا" to "يفتح الكاميرا")
        )
        GuideSection(
            "الدوس والاختيار",
            listOf(
                "دوس إرسال" to "يدوس زر الإرسال بعد ما يسألك «أبعت؟»",
                "دوس على تشغيل" to "هيلاقي «تشغيل» ويدوسها — أو هيقولك مش شايفها",
                "فين زر التالي؟" to "بيعلّم عليه بدايرة مضيئة من غير ما يدوس",
                "دوس مطول على الصورة" to "ضغطة طويلة",
                "دوس مرتين على اللايك" to "ضغطتين ورا بعض"
            )
        )
        GuideSection(
            "الكتابة والإرسال",
            listOf(
                "اكتب أنا جاي في الطريق" to "بيكتب الرسالة في خانة الكتابة",
                "افتح واتساب وابعت لأحمد أنا جاي في الطريق" to "سلسلة كاملة: يفتح، يدور على أحمد، يكتب، ويسألك «أبعت؟» قبل الإرسال",
                "ابعت" to "يأكد ويدوس إرسال في الشات الحالي"
            )
        )
        GuideSection(
            "التنقل والسكرول",
            listOf(
                "انزل" to "سكرول لتحت", "اطلع" to "سكرول لفوق",
                "ارجع" to "زر الرجوع", "اخرج" to "يرجع خطوة",
                "روح الصفحة الرئيسية" to "زر الهوم"
            )
        )
        GuideSection(
            "قراءة الشاشة",
            listOf(
                "اقرا الشاشة" to "يقرا كل اللي شايفه من فوق لتحت بصوت عالي — صور وألعاب بالعين OCR",
                "ايه اللي قدامي؟" to "نفس الحاجة بلغة تانية"
            )
        )
        Card(colors = CardDefaults.cardColors(containerColor = Abyss.Panel), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("🛡 قواعد الأمان", color = Abyss.Gold, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                listOf(
                    "قبل أي إرسال أو حذف أو دفع بيسألك بصوته: «أبعت؟» — رد بـ «أيوه» أو «تمام».",
                    "لو مش شايف العنصر أو ثقته قليلة، مش بيدوس عشوائي أبدًا — بيقولك هو شايف إيه.",
                    "قول «قف» أو «استنى» في أي لحظة، أو دوس البابل — كل حاجة بتوقف فورًا.",
                    "الشاشات المحمية (بنوك وغيرها) بيقولك إنه مش قادر يقراها."
                ).forEach { Text("• $it", color = Abyss.TextMuted, fontSize = 13.sp) }
            }
        }
        Spacer(Modifier.size(8.dp))
    }
}

@Composable
private fun GuideSection(title: String, examples: List<Pair<String, String>>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, color = Abyss.Green, fontSize = 17.sp, fontWeight = FontWeight.Bold)
        examples.forEach { (cmd, desc) ->
            Card(colors = CardDefaults.cardColors(containerColor = Abyss.Panel), shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Text("«$cmd»", color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text(desc, color = Abyss.TextMuted, fontSize = 13.sp)
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

@Composable
fun SettingsScreen(controller: Controller) {
    val context = LocalContext.current
    val settings = controller.settings
    val rate by settings.speakRate.collectAsState()
    val confirm by settings.confirmBeforeSend.collectAsState()
    val battery by settings.batterySaver.collectAsState()
    val ocr by settings.ocrFallback.collectAsState()
    val bubble by settings.bubbleScale.collectAsState()
    val fuzzy by settings.fuzzyThreshold.collectAsState()

    Column(
        Modifier.fillMaxSize().background(Abyss.Bg).padding(16.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("الإعدادات ⚙", color = Abyss.Teal, fontSize = 22.sp, fontWeight = FontWeight.Bold)

        SettingsCard("سرعة الصوت", "سرعة كلام آسو بالعربي") {
            Slider(
                value = rate, onValueChange = { settings.setSpeakRate(it) },
                valueRange = 0.7f..1.3f, steps = 5,
                colors = SliderDefaults.colors(thumbColor = Abyss.Teal, activeTrackColor = Abyss.Teal, inactiveTrackColor = Abyss.PanelSoft)
            )
            Text(String.format("%.1f×", rate), color = Abyss.TextMuted, fontSize = 13.sp)
        }

        SettingsSwitchCard(
            "التأكيد قبل الإرسال",
            "آسو يسألك «أبعت؟» قبل أي إرسال — رد «أيوه» عشان يبعت.",
            confirm, { settings.setConfirmBeforeSend(it) }
        )
        SettingsSwitchCard(
            "العين الاحتياطية (OCR)",
            "لو القراءة الداخلية ملقتش العنصر، آسو بيصور الشاشة وبيقراها بالعين. الصورة بتتعالج في الذاكرة وبس، وبتتمسح فورًا.",
            ocr, { settings.setOcrFallback(it) }
        )
        SettingsSwitchCard(
            "وضع توفير البطارية",
            "الـOCR بيشتغل بس لما الشاشة تبقى فاضية خالص تقريبًا، مش كل مرة.",
            battery, { settings.setBatterySaver(it) }
        )

        SettingsCard("حجم بابل الأخطبوط", "كبّر أو صغّر البابل العائم") {
            Slider(
                value = bubble, onValueChange = { settings.setBubbleScale(it) },
                valueRange = 0.8f..1.4f, steps = 5,
                colors = SliderDefaults.colors(thumbColor = Abyss.Teal, activeTrackColor = Abyss.Teal, inactiveTrackColor = Abyss.PanelSoft)
            )
            Text(String.format("%.1f×", bubble), color = Abyss.TextMuted, fontSize = 13.sp)
        }

        SettingsCard("حساسية المطابقة الضبابية", "أعلى قيمة = آسو حذر أكتر ومش بيدوس غير لما يتأكد. ٧٠ متوازن.") {
            Slider(
                value = fuzzy.toFloat(), onValueChange = { settings.setFuzzyThreshold(it.toInt()) },
                valueRange = 55f..90f, steps = 34,
                colors = SliderDefaults.colors(thumbColor = Abyss.Gold, activeTrackColor = Abyss.Gold, inactiveTrackColor = Abyss.PanelSoft)
            )
            Text("$fuzzy%", color = Abyss.TextMuted, fontSize = 13.sp)
        }

        SettingsCard("الأذونات", "اختصارات لصفحات النظام لو حاجة اتقفلت") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedButton(onClick = { Perms.openAccessibilitySettings(context) }, modifier = Modifier.fillMaxWidth()) {
                    Text("خدمة الوصول", color = Abyss.Teal, fontWeight = FontWeight.Bold)
                }
                OutlinedButton(onClick = { Perms.openOverlaySettings(context) }, modifier = Modifier.fillMaxWidth()) {
                    Text("الظهور فوق التطبيقات", color = Abyss.Teal, fontWeight = FontWeight.Bold)
                }
                OutlinedButton(onClick = { Perms.openAppPermissionSettings(context) }, modifier = Modifier.fillMaxWidth()) {
                    Text("أذونات التطبيق (المايك…)", color = Abyss.Teal, fontWeight = FontWeight.Bold)
                }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = Abyss.Panel), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("الخصوصية 🔒", color = Abyss.Green, fontWeight = FontWeight.Bold)
                Text(
                    "آسو مجاني ١٠٠٪ — من غير سيرفر ومن غير اشتراكات ومن غير إنترنت. مفيش أي حاجة بتتبعت برّه موبايلك: الصوت والشاشة والصور كلها بتتعالج على الجهاز نفسه.",
                    color = Abyss.TextMuted, fontSize = 13.sp
                )
                Text("Aso — Aso the Octopus Arms 🐙", color = Abyss.Teal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.size(8.dp))
    }
}

@Composable
private fun SettingsCard(title: String, subtitle: String, content: @Composable () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Abyss.Panel), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Text(subtitle, color = Abyss.TextMuted, fontSize = 13.sp)
            content()
        }
    }
}

@Composable
private fun SettingsSwitchCard(title: String, subtitle: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Abyss.Panel), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(14.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                Text(subtitle, color = Abyss.TextMuted, fontSize = 13.sp)
            }
            Switch(
                checked = value, onCheckedChange = onChange,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Color(0xFF00251C), checkedTrackColor = Abyss.Teal,
                    uncheckedThumbColor = Abyss.TextMuted, uncheckedTrackColor = Abyss.PanelSoft
                )
            )
        }
    }
}
