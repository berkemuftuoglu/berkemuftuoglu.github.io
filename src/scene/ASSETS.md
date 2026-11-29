# Scene assets

Derived from public-domain data. No third-party textures or models are shipped.

| Files                                     | Source                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `*-slope-east.webp`, `*-slope-north.webp` | [NOAA ETOPO2v2](https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2/ETOPO2v2-2006/), US Government work                  |
| `*-land.webp`                             | [Natural Earth](https://www.naturalearthdata.com/) 1:50m land                                                           |
| `city-lights.bin`                         | Natural Earth 1:10m populated places                                                                                    |
| `stars.bin`                               | [Yale Bright Star Catalogue](http://tdc-www.harvard.edu/catalogs/bsc5.html) (Hoffleit & Warren, 1991), to magnitude 6.5 |

`globe-*` covers the whole Earth; `region-*` covers 40°W–80°E, 5°N–65°N at higher resolution.

## Formats

- Slopes: `tanh`-compressed 8-bit grey, 128 = flat.
- Land: blurred mask, thresholded in the shader for sharp coasts.
- `city-lights.bin`: little-endian `int16` triples of latitude × 100, longitude × 100, weight 0–255.
- `stars.bin`: little-endian `int16` quads of (RA − 180°) × 100, declination × 100, magnitude × 100, B−V × 100.
