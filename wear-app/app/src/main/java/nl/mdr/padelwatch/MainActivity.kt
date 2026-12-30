package nl.mdr.padelwatch

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.wear.ambient.AmbientLifecycleObserver
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Court = Color(0xFF1F6F63)
private val CourtDark = Color(0xFF14403A)
private val Ball = Color(0xFFD9E93A)
private val Ink = Color(0xFF14302C)

class MainActivity : ComponentActivity() {
    // stand-by-weergave: de app blijft op het scherm als het display dimt (in plaats van terug naar de wijzerplaat)
    private val ambient = AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { AmbientState.on = true }
        override fun onExitAmbient() { AmbientState.on = false }
    })

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambient)
        val api = PadelApi(applicationContext)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        setContent {
            MaterialTheme {
                var paired by remember { mutableStateOf(api.gamePath != null) }
                LaunchedEffect(paired) { if (paired) KeepAliveService.start(applicationContext) else KeepAliveService.stop(applicationContext) }
                Box(Modifier.fillMaxSize().background(Color.Black)) {
                    if (!paired) PairScreen(api) { paired = true }
                    else ScoreScreen(api) { api.unlink(); paired = false }
                }
            }
        }
    }
}

/** Grote, ronde tik-vlakken die op een rond horloge goed te raken zijn. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Pad(
    modifier: Modifier, color: Color, onClick: () -> Unit, onLongClick: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Box(
        modifier.clip(RoundedCornerShape(22.dp)).background(color)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
        contentAlignment = Alignment.Center,
    ) { content() }
}

// ---------- Koppelen: code van 6 cijfers uit de app ----------
@Composable
private fun PairScreen(api: PadelApi, onPaired: () -> Unit) {
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val errCode = stringResource(R.string.err_code)
    val errNet = stringResource(R.string.err_net)

    fun submit() {
        if (code.length != 6 || busy) return
        busy = true; error = null
        scope.launch {
            try { if (api.pair(code)) onPaired() else { error = errCode; code = "" } }
            catch (e: Exception) { error = errNet }
            busy = false
        }
    }

    Column(
        Modifier.fillMaxSize().padding(top = 18.dp, bottom = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Text(
            when { busy -> stringResource(R.string.pair_busy); error != null -> error!!; else -> stringResource(R.string.pair_title) },
            fontSize = 11.sp, color = if (error != null) Ball else Color.LightGray, textAlign = TextAlign.Center,
        )
        Text(
            code.padEnd(6, '·').chunked(3).joinToString(" "),
            fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Color.White, letterSpacing = 2.sp,
        )
        Spacer(Modifier.height(4.dp))
        val keys = listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf("⌫", "0", "OK"))
        keys.forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(vertical = 2.dp)) {
                row.forEach { k ->
                    val isOk = k == "OK"
                    Pad(
                        Modifier.width(44.dp).height(30.dp),
                        if (isOk) (if (code.length == 6) Ball else CourtDark) else Court,
                        onClick = {
                            when (k) {
                                "⌫" -> code = code.dropLast(1)
                                "OK" -> submit()
                                else -> if (code.length < 6) { code += k; error = null }
                            }
                        },
                    ) { Text(k, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = if (isOk && code.length == 6) Ink else Color.White) }
                }
            }
        }
        Text(stringResource(R.string.pair_help), fontSize = 9.sp, color = Color.Gray, textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 4.dp).fillMaxWidth(0.8f))
    }
}

// ---------- De stand bijhouden ----------
@Composable
private fun ScoreScreen(api: PadelApi, onUnlinked: () -> Unit) {
    var fields by remember { mutableStateOf<Map<String, Any?>?>(null) }
    var match by remember { mutableIntStateOf(0) }
    var message by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var pending by remember { mutableIntStateOf(0) }
    var countPoints by remember { mutableStateOf(api.countPoints) }
    var golden by remember { mutableStateOf(api.golden) }
    var pts by remember { mutableStateOf(listOf(0, 0)) }
    // ongedaan maken: eerst de punten van de lopende game, daarna games in de stand
    val undoStack = remember { mutableListOf<Pair<List<Int>, Boolean>>() }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    LaunchedEffect(match) { pts = api.points(match); undoStack.clear() }
    val linked = fields?.let { f -> (f["watchers"] as? List<*>).orEmpty().contains(api.uid) } ?: false

    suspend fun refresh() {
        try {
            if (pending == 0) fields = api.loadGame().fields
            message = null
        } catch (e: ApiError) {
            message = context.getString(if (e.status == 403 || e.status == 404) R.string.err_access else R.string.err_net)
        } catch (e: Exception) {
            message = context.getString(R.string.err_net)
        }
    }

    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) { refresh(); delay(if (AmbientState.on) 30000 else if (linked) 4000 else 2000) }
        }
    }

    // wijziging in de stand: direct tonen, daarna opslaan (bij een conflict leest de app opnieuw en past hij hem nog eens toe)
    fun change(apply: (MutableMap<String, Any?>) -> Boolean): Boolean {
        val f = fields ?: return false
        @Suppress("UNCHECKED_CAST")
        val local = (Fs.deepCopy(f) as MutableMap<String, Any?>)
        @Suppress("UNCHECKED_CAST")
        val live = local["live"] as? MutableMap<String, Any?> ?: return false
        if (!apply(live)) { if (live["locked"] == true) message = context.getString(R.string.locked); return false }
        fields = local
        pending++
        scope.launch {
            try { fields = api.updateLive(apply).fields; message = null }
            catch (e: ApiError) { message = context.getString(if (e.status == 403) R.string.err_access else R.string.err_net); runCatching { fields = api.loadGame().fields } }
            catch (e: Exception) { message = context.getString(R.string.err_net) }
            pending--
        }
        return true
    }

    fun tap(side: Int) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        if (!countPoints) { change { Score.plus(it, match, side) }; return }
        val r = Points.point(pts, side, golden)
        if (r.game && !change { Score.plus(it, match, side) }) return
        undoStack.add(pts to r.game)
        pts = r.pts; api.setPoints(match, pts)
    }

    fun undo() {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        if (countPoints && undoStack.isNotEmpty()) {
            val (before, wasGame) = undoStack.removeAt(undoStack.size - 1)
            if (wasGame) change { Score.undo(it) }
            pts = before; api.setPoints(match, pts)
        } else change { Score.undo(it) }
    }

    val f = fields
    if (confirm) {
        Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(stringResource(R.string.unlink_q, api.gameName), fontSize = 14.sp, color = Color.White, textAlign = TextAlign.Center)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Pad(Modifier.size(56.dp, 40.dp), CourtDark, onClick = { confirm = false }) { Text(stringResource(R.string.no), color = Color.White) }
                Pad(Modifier.size(56.dp, 40.dp), Ball, onClick = { onUnlinked() }) { Text(stringResource(R.string.yes), color = Ink, fontWeight = FontWeight.Bold) }
            }
        }
        return
    }
    if (menu) {
        // instellingen: eerst kiezen, dan Bevestigen (terug naar de stand); "Terug" gaat meteen terug zonder te wijzigen
        var pMode by remember { mutableStateOf(countPoints) }
        var pGolden by remember { mutableStateOf(golden) }
        val row = Modifier.fillMaxWidth().height(34.dp)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Pad(Modifier.fillMaxWidth(0.8f).height(32.dp), Color(0xFF2A2A2A), onClick = { menu = false }) {
                Text("← " + stringResource(R.string.back), fontSize = 12.sp, color = Color.White)
            }
            Text(stringResource(R.string.count), fontSize = 11.sp, color = Color.LightGray)
            Pad(row, if (pMode) Ball else CourtDark, onClick = { pMode = true }) {
                Text((if (pMode) "● " else "○ ") + stringResource(R.string.mode_points_short), fontSize = 12.sp, color = if (pMode) Ink else Color.White, maxLines = 1)
            }
            Pad(row, if (!pMode) Ball else CourtDark, onClick = { pMode = false }) {
                Text((if (!pMode) "● " else "○ ") + stringResource(R.string.mode_games_short), fontSize = 12.sp, color = if (!pMode) Ink else Color.White, maxLines = 1)
            }
            if (pMode) Pad(row, CourtDark, onClick = { pGolden = !pGolden }) {
                Text(stringResource(if (pGolden) R.string.golden_on else R.string.golden_off), fontSize = 11.sp, color = Color.White, maxLines = 1)
            }
            Pad(row, Court, onClick = {
                countPoints = pMode; api.countPoints = pMode
                golden = pGolden; api.golden = pGolden
                menu = false
            }) { Text("✓ " + stringResource(R.string.confirm), fontSize = 13.sp, color = Color.White, fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(6.dp))
            if (countPoints) Pad(row, CourtDark, onClick = { pts = listOf(0, 0); api.setPoints(match, pts); undoStack.clear(); menu = false }) {
                Text(stringResource(R.string.reset_points), fontSize = 12.sp, color = Color.White, maxLines = 1)
            }
            Pad(row, Color(0xFF3A2A2A), onClick = { menu = false; confirm = true }) { Text(stringResource(R.string.unlink), fontSize = 12.sp, color = Color.White) }
            Spacer(Modifier.height(16.dp))
        }
        return
    }
    if (f == null || !linked) {
        Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(api.gameName, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Color.White, textAlign = TextAlign.Center)
            Spacer(Modifier.height(6.dp))
            Text(message ?: stringResource(R.string.pair_wait), fontSize = 12.sp, color = Color.LightGray, textAlign = TextAlign.Center)
            Spacer(Modifier.height(10.dp))
            Pad(Modifier.size(90.dp, 36.dp), CourtDark, onClick = { confirm = true }) { Text("✕", color = Color.White) }
        }
        return
    }

    val matches = Score.matches(f)
    if (match >= matches.size) match = 0
    val m = matches.getOrNull(match) ?: return
    val locked = (f["live"] as? Map<*, *>)?.get("locked") == true

    // stand-by: zwart scherm met alleen de stand in grijs/wit (zuinig, geen inbranden)
    if (AmbientState.on) {
        Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            listOf(0, 1).forEach { side ->
                Text(m.names[side], fontSize = 12.sp, color = Color.Gray, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    if (countPoints) Points.label(pts, side) + "  ·  " + m.scores[side].toInt() else m.scores[side].toString(),
                    fontSize = 30.sp, color = Color.White,
                )
                if (side == 0) Spacer(Modifier.height(8.dp))
            }
        }
        return
    }

    Column(
        Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // titel: tik = volgende wedstrijd (als er meer zijn), lang drukken = instellingen
        Pad(Modifier.fillMaxWidth(0.62f).height(24.dp), Color.Transparent,
            onClick = { if (matches.size > 1) match = (match + 1) % matches.size else menu = true },
            onLongClick = { menu = true }) {
            Text(
                message ?: ((if (matches.size > 1) stringResource(R.string.match, match + 1) + " ›" else api.gameName) + "  ⚙"),
                fontSize = 11.sp, color = if (message != null) Ball else Color.LightGray, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        listOf(0, 1).forEach { side ->
            if (side == 1) {
                Pad(Modifier.padding(vertical = 3.dp).size(64.dp, 22.dp), Color(0xFF2A2A2A), onClick = { undo() }) {
                    Text("↶ " + stringResource(R.string.undo), fontSize = 9.sp, color = Color.LightGray, maxLines = 1)
                }
            }
            Pad(
                Modifier.weight(1f).fillMaxWidth(0.9f),
                if (side == 0) Court else Ball,
                onClick = { if (!locked) tap(side) else message = context.getString(R.string.locked) },
            ) {
                val ink = if (side == 0) Color.White else Ink
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(m.names[side], fontSize = 12.sp, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (countPoints) Text(stringResource(R.string.games_n, m.scores[side].toInt()), fontSize = 10.sp, color = ink.copy(alpha = 0.75f), maxLines = 1)
                    }
                    Text(if (countPoints) Points.label(pts, side) else m.scores[side].toString(), fontSize = 34.sp, fontWeight = FontWeight.Bold, color = ink)
                }
            }
        }
    }
}
