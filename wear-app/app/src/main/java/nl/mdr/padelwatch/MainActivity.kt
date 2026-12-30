package nl.mdr.padelwatch

import android.os.Bundle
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
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val api = PadelApi(applicationContext)
        setContent {
            MaterialTheme {
                var paired by remember { mutableStateOf(api.gamePath != null) }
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
    var confirm by remember { mutableStateOf(false) }
    var pending by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle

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

    // stand ophalen zolang de app open en zichtbaar is (zo zie je ook tikken van de telefoon)
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) { refresh(); delay(if (linked) 4000 else 2000) }
        }
    }

    // tik direct tonen, daarna opslaan (bij een conflict leest de app opnieuw en past hij de tik nog eens toe)
    fun change(apply: (MutableMap<String, Any?>) -> Boolean) {
        val f = fields ?: return
        @Suppress("UNCHECKED_CAST")
        val local = (Fs.deepCopy(f) as MutableMap<String, Any?>)
        @Suppress("UNCHECKED_CAST")
        val live = local["live"] as? MutableMap<String, Any?> ?: return
        if (!apply(live)) { if (live["locked"] == true) message = context.getString(R.string.locked); return }
        fields = local
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        pending++
        scope.launch {
            try { fields = api.updateLive(apply).fields; message = null }
            catch (e: ApiError) { message = context.getString(if (e.status == 403) R.string.err_access else R.string.err_net); runCatching { fields = api.loadGame().fields } }
            catch (e: Exception) { message = context.getString(R.string.err_net) }
            pending--
        }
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

    Column(
        Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // titel: tik = volgende wedstrijd (als er meer zijn), lang drukken = ontkoppelen
        Pad(Modifier.fillMaxWidth(0.62f).height(24.dp), Color.Transparent,
            onClick = { if (matches.size > 1) match = (match + 1) % matches.size },
            onLongClick = { confirm = true }) {
            Text(
                message ?: if (matches.size > 1) stringResource(R.string.match, match + 1) + " ›" else api.gameName,
                fontSize = 11.sp, color = if (message != null) Ball else Color.LightGray, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        listOf(0, 1).forEach { side ->
            if (side == 1) {
                // ongedaan maken tussen de twee duo's
                Pad(Modifier.padding(vertical = 3.dp).size(64.dp, 22.dp), Color(0xFF2A2A2A), onClick = { change { Score.undo(it) } }) {
                    Text("↶ " + stringResource(R.string.undo), fontSize = 9.sp, color = Color.LightGray, maxLines = 1)
                }
            }
            Pad(
                Modifier.weight(1f).fillMaxWidth(if (side == 0) 0.9f else 0.9f),
                if (side == 0) Court else Ball,
                onClick = { if (!locked) change { Score.plus(it, match, side) } else message = context.getString(R.string.locked) },
            ) {
                val ink = if (side == 0) Color.White else Ink
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Text(m.names[side], fontSize = 12.sp, color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f))
                    Text(m.scores[side].toString(), fontSize = 34.sp, fontWeight = FontWeight.Bold, color = ink)
                }
            }
        }
    }
}
