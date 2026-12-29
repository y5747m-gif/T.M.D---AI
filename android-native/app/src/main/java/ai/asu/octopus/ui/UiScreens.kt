package ai.asu.octopus.ui

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.asu.octopus.Controller
import ai.asu.octopus.bubble.BubbleService
import ai.asu.octopus.control.AsuPhase
import kotlinx.coroutines.delay

private enum class Tab(val label: String) {
    HOME("الرئيسية"), MAP("خريطة الشاشة"), GUIDE("الأوامر"), SETTINGS("الإعدادات")
}

/** Two states: onboarding (once) then the main shell. Arabic-first, RTL. */
@Composable
fun AsuRoot(controller: Controller) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        val context = LocalContext.current
        val prefs = remember {
            context.getSharedPreferences("asu_octopus_settings", android.content.Context.MODE_PRIVATE)
        }
        var onboardingDone by remember { mutableStateOf(prefs.getBoolean("onboarding_done", false)) }

        if (!onboardingDone) {
            OnboardingScreen(
                controller = controller,
                onFinished = {
                    prefs.edit().putBoolean("onboarding_done", true).apply()
                    onboardingDone = true
                }
            )
        } else {
            var tab by remember { mutableStateOf(Tab.HOME) }
            Scaffold(
                containerColor = Abyss.Bg,
                bottomBar = {
                    NavigationBar(containerColor = Abyss.Panel) {
                        Tab.entries.forEach { t ->
                            NavigationBarItem(
                                selected = tab == t,
                                onClick = { tab = t },
                                colors = NavigationBarItemDefaults.colors(
                                    selectedIconColor = Abyss.Teal,
                                    selectedTextColor = Abyss.Teal,
                                    unselectedIconColor = Abyss.TextMuted,
                                    unselectedTextColor = Abyss.TextMuted,
                                    indicatorColor = Abyss.PanelSoft
                                ),
                                icon = {
                                    Icon(
                                        when (t) {
                                            Tab.HOME -> Icons.Filled.Mic
                                            Tab.MAP -> Icons.Filled.List
                                            Tab.GUIDE -> Icons.Filled.Info
                                            Tab.SETTINGS -> Icons.Filled.Settings
                                        },
                                        contentDescription = t.label
                                    )
                                },
                                label = { Text(t.label, fontSize = 12.sp) }
                            )
                        }
                    }
                }
            ) { padding ->
                Box(Modifier.fillMaxSize().padding(padding)) {
                    when (tab) {
                        Tab.HOME -> HomeScreen(controller)
                        Tab.MAP -> ScreenMapScreen(controller)
                        Tab.GUIDE -> CommandsGuideScreen()
                        Tab.SETTINGS -> SettingsScreen(controller)
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

@Composable
private fun OnboardingScreen(controller: Controller, onFinished: () -> Unit) {
    val context = LocalContext.current
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) { delay(1000); tick++ } // live permission states
    }
    val tickNow = tick // re-read every second so permission states refresh
    @Suppress("UNUSED_VARIABLE") val unusedTick = tickNow

    val micLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { tick++ }

    val a11yOk = Perms.isAccessibilityEnabled(context)
    val micOk = Perms.isMicGranted(context)
    val overlayOk = Perms.isOverlayGranted(context)

    Column(
        Modifier.fillMaxSize().background(Abyss.Bg).verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        OctopusBadge(96.dp)
        Text(
            "أهلًا بيك في آسو 🐙",
            color = Abyss.Teal, fontSize = 26.sp, fontWeight = FontWeight.Bold,
            modifier = Modifier.align(Alignment.CenterHorizontally)
        )
        Text(
            "آسو الأخطبوط بيسمعك بالعربي المصري وبيقرا الشاشة ويدوس ويكتب ويبعت… من غير إنترنت ومن غير أي فلوس. كل حاجة على موبايلك وبس.",
            color = Abyss.TextMuted, fontSize = 15.sp, textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth()
        )

        StepCard(
            done = a11yOk,
            title = "١) فعّل خدمة الوصول",
            body = "دي اللي بتخلي آسو يقرا الشاشة ويدوس بالنيابة عنك. لو مش لاقي الزر ويندوز مقفول: افتح إعدادات أندويد ← التطبيقات ← آسو ← ⋮ ← «السماح بالإعدادات المقيدة»، وبعدين فعّل الخدمة.",
            buttonText = "فتح إعدادات الوصول",
            onClick = { Perms.openAccessibilitySettings(context) }
        )
        StepCard(
            done = micOk,
            title = "٢) اسمح بالميكروفون",
            body = "عشان آسو يسمع أوامرك. آسو مابيفتحش المايك لوحده أبدًا — بس لما تدوس البابل.",
            buttonText = "السماح بالميكروفون",
            onClick = { micLauncher.launch(Manifest.permission.RECORD_AUDIO) }
        )
        StepCard(
            done = overlayOk,
            title = "٣) اسمح بالظهور فوق التطبيقات",
            body = "عشان بابل آسو الأخطبوطي يفضل باين فوق أي تطبيق. البابل بياخد لمساته هو بس، ومش بيمنعك تدوس في التطبيق اللي تحت.",
            buttonText = "السماح بالظهور فوق التطبيقات",
            onClick = { Perms.openOverlaySettings(context) }
        )

        Card(
            colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("٤) اختبار سريع", color = Abyss.Green, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                Text("قول: «افتح واتساب» — لو فتح، يبقى كل حاجة تمام.", color = Abyss.TextMuted, fontSize = 14.sp)
                if (!micOk) {
                    Text("فعّل الميكروفون فوق الأول.", color = Abyss.Danger, fontSize = 13.sp)
                }
                Button(
                    onClick = { controller.startListeningSession() },
                    enabled = micOk,
                    colors = ButtonDefaults.buttonColors(containerColor = Abyss.Teal, contentColor = Color(0xFF00251C)),
                    modifier = Modifier.fillMaxWidth()
                ) { Text("🎙 جرّب دلوقتي", fontWeight = FontWeight.Bold) }
            }
        }

        Spacer(Modifier.weight(1f))
        Button(
            onClick = onFinished,
            enabled = a11yOk && micOk,
            colors = ButtonDefaults.buttonColors(
                containerColor = Abyss.Teal, contentColor = Color(0xFF00251C),
                disabledContainerColor = Abyss.PanelSoft, disabledContentColor = Abyss.TextMuted
            ),
            modifier = Modifier.fillMaxWidth().height(54.dp),
            shape = RoundedCornerShape(16.dp)
        ) {
            Text(
                if (a11yOk && micOk) "يلا نبدأ" else "فعّل الخطوتين ١ و٢ الأول",
                fontSize = 18.sp, fontWeight = FontWeight.Bold
            )
        }
        if (!overlayOk) {
            Text(
                "تقدر تفعّل خطوة ٣ بعدين من الإعدادات — البابل مش هيظهر من غيرها.",
                color = Abyss.TextMuted, fontSize = 12.sp, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun StepCard(done: Boolean, title: String, body: String, buttonText: String, onClick: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().border(1.dp, if (done) Abyss.Green else Color.Transparent, RoundedCornerShape(16.dp))
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (done) {
                    Icon(Icons.Filled.Check, contentDescription = "تم", tint = Abyss.Green)
                    Spacer(Modifier.size(6.dp))
                }
                Text(title, color = Abyss.Teal, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            }
            Text(body, color = Abyss.TextMuted, fontSize = 14.sp)
            OutlinedButton(
                onClick = onClick,
                border = androidx.compose.foundation.BorderStroke(1.dp, Abyss.Teal),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Abyss.Teal),
                modifier = Modifier.fillMaxWidth()
            ) { Text(buttonText, fontWeight = FontWeight.Bold) }
        }
    }
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

@Composable
private fun HomeScreen(controller: Controller) {
    val context = LocalContext.current
    val state by controller.state.collectAsState()
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1500); tick++ } }
    val tickNow = tick // re-read every second so permission states refresh
    @Suppress("UNUSED_VARIABLE") val unusedTick = tickNow

    val a11yOk = Perms.isAccessibilityEnabled(context)
    val micOk = Perms.isMicGranted(context)
    val overlayOk = Perms.isOverlayGranted(context)
    var bubbleOn by remember { mutableStateOf(BubbleService.isRunning) }

    val micLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { tick++ }

    Column(
        Modifier.fillMaxSize().background(Abyss.Bg).verticalScroll(rememberScrollState()).padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        OctopusBadge(110.dp)

        // Status chip
        val phaseColor = when (state.phase) {
            AsuPhase.READY -> Abyss.Green
            AsuPhase.LISTENING -> Abyss.Teal
            AsuPhase.READING -> Abyss.Green
            AsuPhase.ACTING -> Abyss.Gold
            AsuPhase.SPEAKING -> Color(0xFFB8FFF0)
        }
        Box(
            Modifier.clip(CircleShape).background(Abyss.Panel)
                .border(2.dp, phaseColor, CircleShape).padding(horizontal = 22.dp, vertical = 8.dp)
        ) {
            Text("● ${state.phase.arabicLabel}", color = phaseColor, fontSize = 17.sp, fontWeight = FontWeight.Bold)
        }

        if (state.partialText.isNotBlank()) {
            Text("«${state.partialText}»", color = Abyss.TextMuted, fontSize = 15.sp)
        }

        // Big mic button
        Box(
            Modifier.size(132.dp).clip(CircleShape)
                .clickable {
                    if (!micOk) micLauncher.launch(Manifest.permission.RECORD_AUDIO) else controller.onBubbleTap()
                }
                .background(Brush.radialGradient(listOf(Abyss.Teal, Color(0xFF0E5B53)))),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                if (state.sessionActive) Icons.Filled.Stop else Icons.Filled.Mic,
                contentDescription = "ميكروفون آسو",
                tint = Color(0xFF00251C),
                modifier = Modifier.size(56.dp)
            )
        }
        Text(
            if (state.sessionActive) "دوس تاني للإيقاف — أو قول «قف»" else "دوس الميكروفون وقول أمرك بالعربي",
            color = Abyss.TextMuted, fontSize = 14.sp
        )

        if (!a11yOk) {
            Card(
                colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("⚠️ خدمة الوصول متوقفة", color = Abyss.Danger, fontWeight = FontWeight.Bold)
                    Text("آسو مش هيقدر يقرا الشاشة ولا يدوس من غيرها.", color = Abyss.TextMuted, fontSize = 13.sp)
                    Button(
                        onClick = { Perms.openAccessibilitySettings(context) },
                        colors = ButtonDefaults.buttonColors(containerColor = Abyss.Danger, contentColor = Color.White),
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("تفعيل خدمة الوصول", fontWeight = FontWeight.Bold) }
                }
            }
        }

        // Bubble toggle
        Card(
            colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
            shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                Modifier.padding(14.dp).fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(Modifier.weight(1f)) {
                    Text("بابل آسو الأخطبوطي 🐙", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(
                        if (overlayOk) "بيطفو فوق أي تطبيق. دوسه = سماع، دوسة مطولة = اللوحة، مسحة سريعة لفوق = قراءة الشاشة أو إيقاف."
                        else "محتاج إذن «الظهور فوق التطبيقات» الأول.",
                        color = Abyss.TextMuted, fontSize = 12.sp
                    )
                }
                Switch(
                    checked = bubbleOn,
                    onCheckedChange = { want ->
                        if (want) {
                            if (!overlayOk) { Perms.openOverlaySettings(context) }
                            else { BubbleService.start(context); bubbleOn = true }
                        } else {
                            BubbleService.stop(context); bubbleOn = false
                        }
                    },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = Color(0xFF00251C), checkedTrackColor = Abyss.Teal,
                        uncheckedThumbColor = Abyss.TextMuted, uncheckedTrackColor = Abyss.PanelSoft
                    )
                )
            }
        }

        // Last command / result
        Card(
            colors = CardDefaults.cardColors(containerColor = Abyss.Panel),
            shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("آخر أمر", color = Abyss.Teal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                Text(state.lastCommand.ifBlank { "لسه مفيش أوامر" }, color = Color.White, fontSize = 15.sp)
                Text("آخر نتيجة", color = Abyss.Teal, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                Text(state.lastResult.ifBlank { "—" }, color = Abyss.TextMuted, fontSize = 15.sp)
            }
        }

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = { if (micOk) controller.readScreenNow() else micLauncher.launch(Manifest.permission.RECORD_AUDIO) },
                border = androidx.compose.foundation.BorderStroke(1.dp, Abyss.Green),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Abyss.Green),
                modifier = Modifier.weight(1f)
            ) { Text("اقرا الشاشة دلوقتي", fontWeight = FontWeight.Bold) }
            Button(
                onClick = { controller.stopAll() },
                colors = ButtonDefaults.buttonColors(containerColor = Abyss.Danger, contentColor = Color.White),
                modifier = Modifier.weight(1f)
            ) { Text("إيقاف فوري", fontWeight = FontWeight.Bold) }
        }
    }
}

// ---------------------------------------------------------------------------
// Octopus badge (drawn, no assets needed)
// ---------------------------------------------------------------------------

@Composable
fun OctopusBadge(size: androidx.compose.ui.unit.Dp) {
    Canvas(Modifier.size(size)) {
        val cx = this.size.width / 2
        val cy = this.size.height / 2
        val r = minOf(this.size.width, this.size.height) * 0.30f
        // arms
        val armColors = listOf(Abyss.Teal, Abyss.Green, Color(0xFF2ED9A7), Abyss.Teal)
        val angles = listOf(-45.0, 45.0, 135.0, 225.0)
        angles.forEachIndexed { idx, deg ->
            val rad = Math.toRadians(deg)
            val dx = kotlin.math.cos(rad).toFloat(); val dy = kotlin.math.sin(rad).toFloat()
            val path = Path().apply {
                moveTo(cx + dx * r * 0.8f, cy + dy * r * 0.8f)
                quadraticBezierTo(
                    cx + dx * r * 1.4f - dy * r * 0.3f, cy + dy * r * 1.4f + dx * r * 0.3f,
                    cx + dx * r * 1.1f, cy + dy * r * 1.1f
                )
            }
            drawPath(path, armColors[idx], style = Stroke(width = 8f))
        }
        // body
        drawCircle(Abyss.Panel, radius = r, center = Offset(cx, cy))
        drawCircle(Abyss.Teal, radius = r, center = Offset(cx, cy), style = Stroke(width = 3f))
        // eyes
        drawCircle(Abyss.Teal, radius = r * 0.11f, center = Offset(cx - r * 0.34f, cy - r * 0.3f))
        drawCircle(Abyss.Teal, radius = r * 0.11f, center = Offset(cx + r * 0.34f, cy - r * 0.3f))
        // golden star
        val starR = r * 0.42f
        val scy = cy + r * 0.18f
        val star = Path()
        for (i in 0 until 16) {
            val a = (Math.PI / 2.0) * i / 8.0 - Math.PI / 2.0 + Math.PI / 8.0
            val rr = if (i % 2 == 0) starR else starR * 0.38f
            val x = cx + (kotlin.math.cos(a) * rr).toFloat()
            val y = scy + (kotlin.math.sin(a) * rr).toFloat()
            if (i == 0) star.moveTo(x, y) else star.lineTo(x, y)
        }
        star.close()
        drawPath(star, Abyss.Gold)
    }
}
