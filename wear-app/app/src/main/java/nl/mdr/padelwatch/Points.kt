package nl.mdr.padelwatch

/**
 * Padeltelling binnen een game: 0, 15, 30, 40 en game (met deuce en voordeel, of met golden point).
 * De punten houdt het horloge zelf bij; pas bij "game" gaat er een game naar de stand in Padel Games.
 *
 * Stand per kant: 0 = 0, 1 = 15, 2 = 30, 3 = 40, 4 = voordeel (AD).
 */
object Points {
    val labels = listOf("0", "15", "30", "40", "AD")

    /** Uitkomst van één punt: de nieuwe punten en of het duo [side] daarmee de game won. */
    data class Result(val pts: List<Int>, val game: Boolean)

    fun point(pts: List<Int>, side: Int, golden: Boolean): Result {
        val me = pts[side]
        val other = pts[1 - side]
        fun set(a: Int, b: Int) = if (side == 0) listOf(a, b) else listOf(b, a)
        return when {
            // 40 en de ander nog niet op 40: game
            me == 3 && other < 3 -> Result(listOf(0, 0), true)
            // 40-40 met golden point: wie het punt maakt, wint de game
            me == 3 && other == 3 && golden -> Result(listOf(0, 0), true)
            // 40-40 (deuce): voordeel
            me == 3 && other == 3 -> Result(set(4, 3), false)
            // voordeel en nog een punt: game
            me == 4 -> Result(listOf(0, 0), true)
            // de ander had voordeel: terug naar deuce
            other == 4 -> Result(set(3, 3), false)
            else -> Result(set(me + 1, other), false)
        }
    }

    fun label(pts: List<Int>, side: Int): String = labels[pts[side].coerceIn(0, 4)]
}
