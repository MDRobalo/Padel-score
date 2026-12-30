package nl.mdr.padelwatch

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Fout van de server, met HTTP-status (bijv. 403 = geen toegang, 400 FAILED_PRECONDITION = iemand anders was sneller). */
class ApiError(val status: Int, val body: String) : Exception("HTTP $status: ${body.take(200)}")

/**
 * Praat met Firebase via gewone HTTPS-aanroepen (REST), zonder extra bibliotheken:
 * - Firebase Auth: anoniem inloggen en het token verversen;
 * - Firestore: documenten lezen en de live stand opslaan met een versiecontrole (updateTime),
 *   zodat een gelijktijdige wijziging op de telefoon nooit wordt overschreven.
 */
class PadelApi(context: Context) {
    private val prefs = context.getSharedPreferences("padel", Context.MODE_PRIVATE)
    private val docs = "https://firestore.googleapis.com/v1/projects/${Config.PROJECT_ID}/databases/(default)/documents"

    var gamePath: String?
        get() = prefs.getString("path", null)
        set(v) = prefs.edit().putString("path", v).apply()
    var gameName: String
        get() = prefs.getString("name", "") ?: ""
        set(v) = prefs.edit().putString("name", v).apply()
    val uid: String? get() = prefs.getString("uid", null)

    fun unlink() { prefs.edit().remove("path").remove("name").apply(); clearPoints() }

    // ---------- Instellingen en punten (15-30-40) op het horloge ----------
    /** true = tellen met 15, 30, 40 en game; false = elke tik is een game */
    var countPoints: Boolean
        get() = prefs.getBoolean("countPoints", true)
        set(v) = prefs.edit().putBoolean("countPoints", v).apply()
    /** golden point: bij 40-40 beslist één punt de game (anders deuce en voordeel) */
    var golden: Boolean
        get() = prefs.getBoolean("golden", false)
        set(v) = prefs.edit().putBoolean("golden", v).apply()

    fun points(match: Int): List<Int> {
        val v = prefs.getString("pts_${gamePath}_$match", "0,0") ?: "0,0"
        return v.split(",").mapNotNull { it.toIntOrNull() }.let { if (it.size == 2) it else listOf(0, 0) }
    }
    fun setPoints(match: Int, pts: List<Int>) = prefs.edit().putString("pts_${gamePath}_$match", pts.joinToString(",")).apply()
    fun clearPoints() { val e = prefs.edit(); prefs.all.keys.filter { it.startsWith("pts_") }.forEach { e.remove(it) }; e.apply() }

    // ---------- Inloggen (anoniem) ----------
    private suspend fun token(): String {
        val now = System.currentTimeMillis()
        val tok = prefs.getString("idToken", null)
        if (tok != null && prefs.getLong("expires", 0) > now + 60_000) return tok
        val refresh = prefs.getString("refresh", null)
        val res = if (refresh == null) {
            http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${Config.API_KEY}",
                JSONObject().put("returnSecureToken", true).toString(), null)
                .let { JSONObject(it) }
                .let { Triple(it.getString("idToken"), it.getString("refreshToken"), it.getString("localId")) to it.optString("expiresIn", "3600") }
        } else {
            http("POST", "https://securetoken.googleapis.com/v1/token?key=${Config.API_KEY}",
                "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8"), null, form = true)
                .let { JSONObject(it) }
                .let { Triple(it.getString("id_token"), it.getString("refresh_token"), it.getString("user_id")) to it.optString("expires_in", "3600") }
        }
        val (ids, expiresIn) = res
        val (id, r, u) = ids
        prefs.edit().putString("idToken", id).putString("refresh", r).putString("uid", u)
            .putLong("expires", now + (expiresIn.toLongOrNull() ?: 3600L) * 1000).apply()
        return id
    }

    // ---------- Koppelen met de code uit de app ----------
    /** Zoekt de code (gewone app, daarna testversie), zet de eigen uid erin en onthoudt het spel. */
    suspend fun pair(code: String): Boolean {
        val tok = token()
        for (base in listOf("watchlinks", "testenv/v1/watchlinks")) {
            val doc = try { JSONObject(http("GET", "$docs/$base/$code", null, tok)) } catch (e: ApiError) {
                if (e.status == 404 || e.status == 403) continue else throw e
            }
            val f = Fs.decodeFields(doc.optJSONObject("fields"))
            val expires = (f["expires"] as? Number)?.toLong() ?: 0L
            if (expires < System.currentTimeMillis() || f.containsKey("watchUid")) return false
            val write = JSONObject()
                .put("update", JSONObject().put("name", doc.getString("name")).put("fields", JSONObject().put("watchUid", Fs.encode(uid))))
                .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("watchUid")))
                .put("currentDocument", JSONObject().put("exists", true))
            http("POST", "$docs:commit", JSONObject().put("writes", JSONArray().put(write)).toString(), tok)
            gamePath = f["path"] as? String
            gameName = (f["name"] as? String) ?: ""
            return gamePath != null
        }
        return false
    }

    // ---------- Spel lezen en de live stand opslaan ----------
    class Game(val fields: Map<String, Any?>, val updateTime: String, val fullName: String)

    suspend fun loadGame(): Game {
        val tok = token()
        val doc = JSONObject(http("GET", "$docs/$gamePath", null, tok))
        return Game(Fs.decodeFields(doc.optJSONObject("fields")), doc.getString("updateTime"), doc.getString("name"))
    }

    /**
     * Past de live stand aan met [change] en slaat hem op, alleen als niemand er intussen iets aan veranderde.
     * Anders opnieuw lezen en nog eens (hoogstens 5 keer). Geeft het spel na opslaan terug.
     */
    suspend fun updateLive(change: (MutableMap<String, Any?>) -> Boolean): Game {
        repeat(5) {
            val g = loadGame()
            @Suppress("UNCHECKED_CAST")
            val live = Fs.deepCopy(g.fields["live"] ?: emptyMap<String, Any?>()) as MutableMap<String, Any?>
            if (!change(live)) return g
            val now = System.currentTimeMillis()
            val write = JSONObject()
                .put("update", JSONObject().put("name", g.fullName)
                    .put("fields", JSONObject().put("live", Fs.encode(live)).put("updated", Fs.encode(now))))
                .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("live").put("updated")))
                .put("currentDocument", JSONObject().put("updateTime", g.updateTime))
            try {
                http("POST", "$docs:commit", JSONObject().put("writes", JSONArray().put(write)).toString(), token())
                return loadGame()
            } catch (e: ApiError) {
                if (e.status == 400 && e.body.contains("FAILED_PRECONDITION")) return@repeat // iemand anders was sneller
                if (e.status == 409) return@repeat
                throw e
            }
        }
        throw ApiError(409, "te veel gelijktijdige wijzigingen")
    }

    // ---------- HTTP ----------
    private suspend fun http(method: String, url: String, body: String?, token: String?, form: Boolean = false): String =
        withContext(Dispatchers.IO) {
            val c = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 10_000; readTimeout = 15_000
                setRequestProperty("Content-Type", if (form) "application/x-www-form-urlencoded" else "application/json")
                token?.let { setRequestProperty("Authorization", "Bearer $it") }
                if (body != null) { doOutput = true; outputStream.use { it.write(body.toByteArray()) } }
            }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            c.disconnect()
            if (code !in 200..299) throw ApiError(code, text)
            text
        }
}

/** Omzetten tussen Firestore-waarden ({"integerValue": "3"}, …) en gewone Kotlin-waarden (Long, String, Map, List). */
object Fs {
    fun decodeFields(o: JSONObject?): MutableMap<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        o?.keys()?.forEach { k -> m[k] = decode(o.getJSONObject(k)) }
        return m
    }

    fun decode(v: JSONObject): Any? = when {
        v.has("integerValue") -> v.getString("integerValue").toLong()
        v.has("doubleValue") -> v.getDouble("doubleValue")
        v.has("stringValue") -> v.getString("stringValue")
        v.has("booleanValue") -> v.getBoolean("booleanValue")
        v.has("nullValue") -> null
        v.has("timestampValue") -> v.getString("timestampValue")
        v.has("arrayValue") -> {
            val arr = v.getJSONObject("arrayValue").optJSONArray("values") ?: JSONArray()
            MutableList(arr.length()) { decode(arr.getJSONObject(it)) }
        }
        v.has("mapValue") -> decodeFields(v.getJSONObject("mapValue").optJSONObject("fields"))
        else -> null
    }

    fun encode(v: Any?): JSONObject = when (v) {
        null -> JSONObject().put("nullValue", JSONObject.NULL)
        is Boolean -> JSONObject().put("booleanValue", v)
        is Int, is Long -> JSONObject().put("integerValue", v.toString())
        is Number -> JSONObject().put("doubleValue", v.toDouble())
        is String -> JSONObject().put("stringValue", v)
        is List<*> -> JSONObject().put("arrayValue", JSONObject().put("values", JSONArray().also { a -> v.forEach { a.put(encode(it)) } }))
        is Map<*, *> -> JSONObject().put("mapValue", JSONObject().put("fields", JSONObject().also { o -> v.forEach { (k, x) -> o.put(k.toString(), encode(x)) } }))
        else -> JSONObject().put("stringValue", v.toString())
    }

    fun deepCopy(v: Any?): Any? = when (v) {
        is Map<*, *> -> LinkedHashMap<String, Any?>().also { m -> v.forEach { (k, x) -> m[k.toString()] = deepCopy(x) } }
        is List<*> -> v.map { deepCopy(it) }.toMutableList()
        else -> v
    }
}
