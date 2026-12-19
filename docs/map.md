# The map

Geography comes from [Natural Earth](https://www.naturalearthdata.com/) in two levels:

- **Overview (1:50m)** loads with the page and draws the whole globe.
- **Detail (1:10m, the finest Natural Earth publishes)** loads in the
  background (about 2.6 MB compressed) and takes over when you come close:
  coastlines, small islands, lakes, rivers, country borders and state or
  province lines. Points are stored to about 11 m; shapes are simplified by at most
  about 150 m, which is under one screen pixel at the closest zoom.

Close up, the land fill is redrawn from the detail polygons for just the
region in view, so land and coastline stay sharp and agree with each other.
Names come from the same source: 242 countries, about 7,300 towns and
cities, seas and oceans, and landforms such as ranges and deserts. More
appear as you come closer, and a name is left out rather than drawn over
another. Towns are open rings so they are never mistaken for stations.

Ice sheets, glaciers and the Antarctic ice shelves (Natural Earth 1:50m) are
tinted paler than the land. Sunlight glints off open water facing the sun,
and the stars behind the globe are decoration, not a star chart.

The day/night line uses the Astronomical Almanac's solar position formula
(good to about a hundredth of a degree). Station positions are whatever the
directory lists; some are a city or region centre rather than the studio.
