package nl.mdr.padelwatch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

@Suppress("UNCHECKED_CAST")
class ScoreTest {
    private fun live(): MutableMap<String, Any?> = Fs.deepCopy(mapOf(
        "duos" to listOf(mapOf("members" to listOf("a", "b")), mapOf("members" to listOf("c", "d"))),
        "scores" to mapOf("a" to 0L, "b" to 0L, "c" to 0L, "d" to 0L, "e" to 0L, "f" to 0L, "g" to 0L, "h" to 0L),
        "teamScores" to listOf(0L, 0L), "history" to emptyList<Any?>(), "locked" to false,
        "extra" to listOf(mapOf("duos" to listOf(mapOf("members" to listOf("e", "f")), mapOf("members" to listOf("g", "h"))), "teamScores" to listOf(0L, 0L))),
    )) as MutableMap<String, Any?>

    @Test fun plusEnUndoZoalsDeApp() {
        val l = live()
        Score.plus(l, 0, 0); Score.plus(l, 0, 0); Score.plus(l, 0, 1); Score.plus(l, 1, 1)
        assertEquals(listOf(2L, 1L), l["teamScores"])
        val s = l["scores"] as Map<String, Any?>
        assertEquals(2L, s["a"]); assertEquals(1L, s["d"]); assertEquals(1L, s["h"])
        assertEquals(listOf("team:0", "team:0", "team:1", "x:0:1"), l["history"])
        Score.undo(l)
        assertEquals(0L, s["h"]); assertEquals(listOf(0L, 0L), ((l["extra"] as List<*>)[0] as Map<*, *>)["teamScores"])
        Score.undo(l)
        assertEquals(listOf(2L, 0L), l["teamScores"]); assertEquals(0L, s["c"])
    }

    @Test fun vastgezetTeltNiet() {
        val l = live(); l["locked"] = true
        assertFalse(Score.plus(l, 0, 0))
        assertEquals(listOf(0L, 0L), l["teamScores"])
    }

    @Test fun namenPerWedstrijd() {
        val f = mapOf("players" to listOf("a", "b", "c", "d", "e", "f", "g", "h").map { mapOf("id" to it, "name" to it.uppercase()) }, "live" to live())
        val m = Score.matches(f)
        assertEquals(2, m.size)
        assertEquals(listOf("A & B", "C & D"), m[0].names)
        assertEquals(listOf("E & F", "G & H"), m[1].names)
    }
}

class PointsTest {
    private fun play(seq: String, golden: Boolean = false): Pair<List<Int>, List<Int>> {
        var pts = listOf(0, 0); val games = mutableListOf<Int>()
        seq.forEach { c -> val r = Points.point(pts, if (c == 'a') 0 else 1, golden); pts = r.pts; if (r.game) games += if (c == 'a') 0 else 1 }
        return pts to games
    }
    @org.junit.Test fun gewoneGame() {
        val (pts, games) = play("aaaa"); org.junit.Assert.assertEquals(listOf(0, 0), pts); org.junit.Assert.assertEquals(listOf(0), games)
        org.junit.Assert.assertEquals("30", Points.label(play("aab").first.let { listOf(it[0], it[1]) }, 0))
    }
    @org.junit.Test fun deuceEnVoordeel() {
        val (pts, games) = play("aaabbb" + "a")          // 40-40, dan voordeel a
        org.junit.Assert.assertEquals(listOf(4, 3), pts); org.junit.Assert.assertEquals(emptyList<Int>(), games)
        val (pts2, _) = play("aaabbb" + "a" + "b")        // terug naar deuce
        org.junit.Assert.assertEquals(listOf(3, 3), pts2)
        val (_, g3) = play("aaabbb" + "b" + "b")          // voordeel b en game b
        org.junit.Assert.assertEquals(listOf(1), g3)
    }
    @org.junit.Test fun goldenPoint() {
        val (pts, games) = play("aaabbb" + "b", golden = true)
        org.junit.Assert.assertEquals(listOf(0, 0), pts); org.junit.Assert.assertEquals(listOf(1), games)
    }
}
