package com.cardatlas.scanner

import com.cardatlas.scanner.CardBoundary.Point
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CardBoundaryTest {
  private val width = 360
  private val height = 270
  private val background = 0xff35373b.toInt()
  private val paper = 0xffeeeeee.toInt()

  @Test
  fun findsPerspectiveCornersInClockwiseOrder() {
    val expected = listOf(Point(65, 50), Point(318, 70), Point(295, 210), Point(42, 190))
    val card = render { x, y ->
      expected.indices.all { i ->
        val start = expected[i]
        val end = expected[(i + 1) % 4]
        (end.x - start.x) * (y - start.y) - (end.y - start.y) * (x - start.x) >= 0
      }
    }

    val corners = CardBoundary.find(card, width, height)
    assertNotNull(corners)
    corners!!.zip(expected).forEach { (actual, target) ->
      assertTrue("Expected $target, found $actual", actual.distanceTo(target) <= 4.0)
    }
  }

  @Test
  fun ignoresImagesWithoutABoundedCard() {
    assertNull(CardBoundary.find(render { _, _ -> false }, width, height))
    assertNull(CardBoundary.find(render { x, y -> x < 180 && y in 30..240 }, width, height))
  }

  @Test
  fun ignoresRoundedNonCardObjects() {
    val ellipse = render { x, y ->
      val dx = (x - 180) / 131.0
      val dy = (y - 135) / 80.0
      dx * dx + dy * dy <= 1
    }
    assertNull(CardBoundary.find(ellipse, width, height))
  }

  private fun render(isPaper: (Int, Int) -> Boolean): IntArray = IntArray(width * height) { index ->
    if (isPaper(index % width, index / width)) paper else background
  }
}
