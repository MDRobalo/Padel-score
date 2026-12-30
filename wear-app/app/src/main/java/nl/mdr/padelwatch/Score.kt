package nl.mdr.padelwatch

/**
 * Dezelfde telling als de web-app (app.js: duoPlus, de extra wedstrijden en undoLast), op de live stand:
 *  - teamScores[i] +1 voor het duo, en +1 bij beide spelers van dat duo in scores;
 *  - in de geschiedenis "team:i" (wedstrijd 1) of "x:j:i" (extra wedstrijd j), zodat Ongedaan maken overal werkt.
 */
@Suppress("UNCHECKED_CAST")
object Score {
    private fun num(v: Any?): Long = (v as? Number)?.toLong() ?: 0L

    private fun list(m: MutableMap<String, Any?>, k: String): MutableList<Any?> =
        (m[k] as? MutableList<Any?>) ?: mutableListOf<Any?>().also { m[k] = it }

    private fun map(m: MutableMap<String, Any?>, k: String): MutableMap<String, Any?> =
        (m[k] as? MutableMap<String, Any?>) ?: LinkedHashMap<String, Any?>().also { m[k] = it }

    fun members(duo: Any?): List<String> =
        ((duo as? Map<*, *>)?.get("members") as? List<*>)?.mapNotNull { it as? String } ?: emptyList()

    private fun bump(ts: MutableList<Any?>, side: Int, by: Long) {
        while (ts.size < 2) ts.add(0L)
        ts[side] = maxOf(0L, num(ts[side]) + by)
    }

    /** +1 game voor duo [side] (0 of 1) in wedstrijd [match] (0 = de eerste). */
    fun plus(live: MutableMap<String, Any?>, match: Int, side: Int): Boolean {
        if (live["locked"] == true) return false
        val scores = map(live, "scores")
        if (match == 0) {
            val duo = list(live, "duos").getOrNull(side) ?: return false
            bump(list(live, "teamScores"), side, 1)
            members(duo).forEach { scores[it] = num(scores[it]) + 1 }
            list(live, "history").add("team:$side")
        } else {
            val m = list(live, "extra").getOrNull(match - 1) as? MutableMap<String, Any?> ?: return false
            val duo = (m["duos"] as? List<*>)?.getOrNull(side) ?: return false
            bump(list(m, "teamScores"), side, 1)
            members(duo).forEach { scores[it] = num(scores[it]) + 1 }
            list(live, "history").add("x:${match - 1}:$side")
        }
        return true
    }

    /** Laatste tik terugdraaien (zoals Ongedaan maken in de app). */
    fun undo(live: MutableMap<String, Any?>): Boolean {
        if (live["locked"] == true) return false
        val history = list(live, "history")
        if (history.isEmpty()) return false
        val n = history.removeAt(history.size - 1) as? String ?: return true
        val scores = map(live, "scores")
        fun down(pids: List<String>) = pids.forEach { if (num(scores[it]) > 0) scores[it] = num(scores[it]) - 1 }
        when {
            n.startsWith("x:") -> {
                val parts = n.split(":")
                val j = parts.getOrNull(1)?.toIntOrNull() ?: return true
                val i = parts.getOrNull(2)?.toIntOrNull() ?: return true
                val m = list(live, "extra").getOrNull(j) as? MutableMap<String, Any?> ?: return true
                val ts = list(m, "teamScores")
                if (num(ts.getOrNull(i)) > 0) { bump(ts, i, -1); down(members((m["duos"] as? List<*>)?.getOrNull(i))) }
            }
            n.startsWith("team:") -> {
                val i = n.removePrefix("team:").toIntOrNull() ?: return true
                val ts = list(live, "teamScores")
                if (num(ts.getOrNull(i)) > 0) { bump(ts, i, -1); down(members(list(live, "duos").getOrNull(i))) }
            }
            n.startsWith("pt{") -> Unit // padeltelling (punten 15-30-40) staat in de app uit
            else -> if (num(scores[n]) > 0) scores[n] = num(scores[n]) - 1
        }
        return true
    }

    /** Wat het horloge laat zien: per wedstrijd de twee duo-namen en de stand. */
    data class Match(val names: List<String>, val scores: List<Long>)

    fun matches(fields: Map<String, Any?>): List<Match> {
        val live = fields["live"] as? Map<*, *> ?: return emptyList()
        val names = (fields["players"] as? List<*>)?.mapNotNull { it as? Map<*, *> }
            ?.associate { (it["id"] as? String ?: "") to (it["name"] as? String ?: "?") } ?: emptyMap()
        fun duoName(d: Any?) = members(d).joinToString(" & ") { names[it] ?: "?" }.ifEmpty { "?" }
        fun ts(v: Any?) = (v as? List<*>).orEmpty().let { l -> listOf(num(l.getOrNull(0)), num(l.getOrNull(1))) }
        val first = (live["duos"] as? List<*>).orEmpty()
        val out = mutableListOf(Match(listOf(duoName(first.getOrNull(0)), duoName(first.getOrNull(1))), ts(live["teamScores"])))
        (live["extra"] as? List<*>).orEmpty().forEach { m ->
            val mm = m as? Map<*, *> ?: return@forEach
            val d = (mm["duos"] as? List<*>).orEmpty()
            out += Match(listOf(duoName(d.getOrNull(0)), duoName(d.getOrNull(1))), ts(mm["teamScores"]))
        }
        return out
    }
}
