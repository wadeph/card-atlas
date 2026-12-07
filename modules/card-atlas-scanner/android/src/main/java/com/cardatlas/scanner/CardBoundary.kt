package com.cardatlas.scanner

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Finds one well-supported quadrilateral in a small, orientation-corrected preview. */
internal object CardBoundary {
  data class Point(val x: Int, val y: Int) {
    fun distanceTo(other: Point) = hypot((x - other.x).toDouble(), (y - other.y).toDouble())
  }

  fun find(pixels: IntArray, width: Int, height: Int): List<Point>? {
    if (width < 40 || height < 40) return null
    val edges = detectEdges(pixels, width, height)
    val visited = BooleanArray(edges.size)
    val component = IntArray(edges.size)
    var largestArea = width * height * 0.2
    var best: List<Point>? = null

    for (start in edges.indices) {
      if (!edges[start] || visited[start]) continue
      component[0] = start
      visited[start] = true
      var count = 1
      var index = 0
      var minX = width
      var minY = height
      var maxX = 0
      var maxY = 0
      while (index < count) {
        val pixel = component[index++]
        val x = pixel % width
        val y = pixel / width
        minX = min(minX, x)
        minY = min(minY, y)
        maxX = max(maxX, x)
        maxY = max(maxY, y)
        // Allow two pixels of edge interruption in the downscaled preview.
        for (nextY in max(1, y - 2)..min(height - 2, y + 2)) {
          for (nextX in max(1, x - 2)..min(width - 2, x + 2)) {
            val next = nextY * width + nextX
            if (edges[next] && !visited[next]) {
              visited[next] = true
              component[count++] = next
            }
          }
        }
      }
      if ((maxX - minX) * (maxY - minY) < largestArea) continue

      val hull = convexHull(List(count) { Point(component[it] % width, component[it] / width) })
      if (hull.size < 4) continue
      val corners = largestQuadrilateral(hull)
      val area = polygonArea(corners)
      if (area <= largestArea || area >= width * height * 0.97 || area < polygonArea(hull) * 0.86) continue
      if (corners.any { it.x < 3 || it.y < 3 || it.x >= width - 3 || it.y >= height - 3 }) continue
      if (!matchesCardShape(corners) || !hasContinuousEdges(corners, edges, width, height)) continue
      largestArea = area
      val topLeft = corners.indices.minBy { corners[it].x + corners[it].y }
      best = List(4) { corners[(topLeft + it) % 4] }
    }
    return best
  }

  private fun detectEdges(pixels: IntArray, width: Int, height: Int): BooleanArray {
    val luma = IntArray(pixels.size) { index ->
      val rgb = pixels[index]
      val red = rgb shr 16 and 0xff
      val green = rgb shr 8 and 0xff
      val blue = rgb and 0xff
      (red * 77 + green * 150 + blue * 29) shr 8
    }
    val edges = BooleanArray(pixels.size)
    for (y in 1 until height - 1) for (x in 1 until width - 1) {
      val index = y * width + x
      val top = index - width
      val bottom = index + width
      val horizontal = luma[top + 1] - luma[top - 1] + 2 * (luma[index + 1] - luma[index - 1]) + luma[bottom + 1] - luma[bottom - 1]
      val vertical = luma[bottom - 1] - luma[top - 1] + 2 * (luma[bottom] - luma[top]) + luma[bottom + 1] - luma[top + 1]
      edges[index] = abs(horizontal) + abs(vertical) >= 135
    }
    return edges
  }

  private fun convexHull(points: List<Point>): List<Point> {
    val sorted = points.sortedWith(compareBy<Point> { it.x }.thenBy { it.y })
    val lower = hullChain(sorted)
    val upper = hullChain(sorted.asReversed())
    return lower.dropLast(1) + upper.dropLast(1)
  }

  private fun hullChain(points: List<Point>): List<Point> {
    val chain = mutableListOf<Point>()
    for (point in points) {
      while (chain.size > 1 && cross(chain[chain.size - 2], chain.last(), point) <= 0) {
        chain.removeAt(chain.lastIndex)
      }
      chain.add(point)
    }
    return chain
  }

  private fun largestQuadrilateral(hull: List<Point>): List<Point> {
    val vertices = hull.toMutableList()
    // Bound the search on noisy contours while preserving the outline's major corners.
    while (vertices.size > 20) {
      val smallestCorner = vertices.indices.minBy { i ->
        abs(cross(vertices[(i + vertices.size - 1) % vertices.size], vertices[i], vertices[(i + 1) % vertices.size]))
      }
      vertices.removeAt(smallestCorner)
    }
    var best = vertices.take(4)
    var bestArea = 0
    for (a in 0 until vertices.size - 3) for (b in a + 1 until vertices.size - 2) {
      for (c in b + 1 until vertices.size - 1) for (d in c + 1 until vertices.size) {
        val area = cross(vertices[a], vertices[b], vertices[c]) + cross(vertices[a], vertices[c], vertices[d])
        if (area > bestArea) {
          bestArea = area
          best = listOf(vertices[a], vertices[b], vertices[c], vertices[d])
        }
      }
    }
    return best
  }

  private fun matchesCardShape(corners: List<Point>): Boolean {
    val sides = corners.indices.map { index -> corners[index].distanceTo(corners[(index + 1) % 4]) }
    val horizontal = max(sides[0], sides[2])
    val vertical = max(sides[1], sides[3])
    if (min(horizontal, vertical) < 24 || max(horizontal, vertical) / min(horizontal, vertical) !in 1.18..2.65) return false
    return corners.indices.all { i ->
      val before = corners[(i + 3) % 4]
      val current = corners[i]
      val after = corners[(i + 1) % 4]
      val dot = (before.x - current.x) * (after.x - current.x) + (before.y - current.y) * (after.y - current.y)
      abs(dot) < 0.72 * sides[(i + 3) % 4] * sides[i]
    }
  }

  private fun hasContinuousEdges(corners: List<Point>, edges: BooleanArray, width: Int, height: Int): Boolean =
    corners.indices.all { index ->
      val from = corners[index]
      val to = corners[(index + 1) % 4]
      val covered = (1..20).count { step ->
        val fraction = step / 21.0
        val x = (from.x + (to.x - from.x) * fraction).roundToInt()
        val y = (from.y + (to.y - from.y) * fraction).roundToInt()
        (max(1, y - 4)..min(height - 2, y + 4)).any { nearY ->
          (max(1, x - 4)..min(width - 2, x + 4)).any { nearX -> edges[nearY * width + nearX] }
        }
      }
      covered >= 16
    }

  private fun cross(a: Point, b: Point, c: Point): Int = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

  private fun polygonArea(points: List<Point>): Double = abs(points.indices.sumOf { i ->
    val next = points[(i + 1) % points.size]
    points[i].x * next.y - next.x * points[i].y
  }) / 2.0
}
