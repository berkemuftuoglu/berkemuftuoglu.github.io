"""Builds the scene's earth textures and city-light points from public-domain source data.

Usage:
    python3 build_assets.py --etopo2 ETOPO2v2c_i2_LSB.bin --land ne_50m_land.geojson \
        --places ne_10m_populated_places_simple.geojson --stars bsc5.dat.gz --out ../assets

Sources and licences are listed in ../ASSETS.md.
"""

import argparse
import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ETOPO2_WIDTH = 10800
ETOPO2_HEIGHT = 5400

# The story happens between London, Istanbul and Dubai, so that window gets the full
# source resolution; the rest of the globe only appears from orbit.
REGION = {"west": -40.0, "east": 80.0, "south": 5.0, "north": 65.0, "width": 3600, "height": 1800}
GLOBE = {"west": -180.0, "east": 180.0, "south": -90.0, "north": 90.0, "width": 2048, "height": 1024}

METRES_PER_DEGREE = 111_320.0
# Real slopes are far too gentle to read from orbit; tanh keeps hills visible without clipping peaks.
SLOPE_GAIN = 14.0
COAST_BLUR_PX = 2.2
MASK_SUPERSAMPLE = 3
STAR_MAGNITUDE_LIMIT = 6.5


def load_elevation(path: Path) -> np.ndarray:
    raw = np.fromfile(path, dtype="<i2")
    if raw.size != ETOPO2_WIDTH * ETOPO2_HEIGHT:
        raise SystemExit(f"unexpected ETOPO2 size: {raw.size}")
    return raw.reshape(ETOPO2_HEIGHT, ETOPO2_WIDTH).astype(np.float32)


def crop_elevation(elevation: np.ndarray, window: dict) -> Image.Image:
    left = round((window["west"] + 180.0) / 360.0 * ETOPO2_WIDTH)
    right = round((window["east"] + 180.0) / 360.0 * ETOPO2_WIDTH)
    top = round((90.0 - window["north"]) / 180.0 * ETOPO2_HEIGHT)
    bottom = round((90.0 - window["south"]) / 180.0 * ETOPO2_HEIGHT)
    land_height = np.clip(elevation[top:bottom, left:right], 0.0, None)
    image = Image.fromarray(land_height, mode="F")
    return image.resize((window["width"], window["height"]), Image.Resampling.BOX)


def smooth(values: np.ndarray) -> np.ndarray:
    """One 1-2-1 pass per axis; removes single-cell noise that would sparkle once differentiated."""
    padded = np.pad(values, 1, mode="edge")
    rows = (padded[:-2, 1:-1] + 2.0 * padded[1:-1, 1:-1] + padded[2:, 1:-1]) / 4.0
    padded = np.pad(rows, 1, mode="edge")
    return (padded[1:-1, :-2] + 2.0 * padded[1:-1, 1:-1] + padded[1:-1, 2:]) / 4.0


def build_slopes(height_image: Image.Image, window: dict) -> tuple[np.ndarray, np.ndarray]:
    smoothed = smooth(np.asarray(height_image, dtype=np.float32))
    degrees_per_pixel = (window["east"] - window["west"]) / window["width"]
    latitudes = np.linspace(window["north"], window["south"], window["height"], endpoint=False)
    latitudes = latitudes - degrees_per_pixel / 2.0
    metres_north = degrees_per_pixel * METRES_PER_DEGREE
    metres_east = metres_north * np.clip(np.cos(np.radians(latitudes)), 0.05, None)[:, None]
    # Rows run north to south, so the northward derivative is the negated row derivative.
    d_row, d_col = np.gradient(smoothed)
    slope_east = np.tanh(d_col / metres_east * SLOPE_GAIN)
    slope_north = np.tanh(-d_row / metres_north * SLOPE_GAIN)
    return slope_east, slope_north


def iter_rings(geometry: dict):
    if geometry["type"] == "Polygon":
        yield geometry["coordinates"]
    elif geometry["type"] == "MultiPolygon":
        yield from geometry["coordinates"]


def build_land_mask(land: dict, window: dict) -> Image.Image:
    width = window["width"] * MASK_SUPERSAMPLE
    height = window["height"] * MASK_SUPERSAMPLE
    scale_x = width / (window["east"] - window["west"])
    scale_y = height / (window["north"] - window["south"])

    def project(ring):
        return [((lon - window["west"]) * scale_x, (window["north"] - lat) * scale_y) for lon, lat in ring]

    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    for feature in land["features"]:
        for polygon in iter_rings(feature["geometry"]):
            draw.polygon(project(polygon[0]), fill=255)
            for hole in polygon[1:]:
                draw.polygon(project(hole), fill=0)
    mask = mask.resize((window["width"], window["height"]), Image.Resampling.LANCZOS)
    # The blur turns the hard edge into a ramp the shader thresholds at 0.5, which keeps
    # coastlines sharp at any zoom and gives a distance-to-coast band for the shelf glow.
    return mask.filter(ImageFilter.GaussianBlur(COAST_BLUR_PX))


def save_signed(values: np.ndarray, path: Path) -> None:
    encoded = np.clip(np.rint(values * 127.0 + 128.0), 0, 255).astype(np.uint8)
    Image.fromarray(encoded, mode="L").save(path, "WEBP", quality=82, method=6)


def build_textures(elevation: np.ndarray, land: dict, window: dict, name: str, out: Path) -> None:
    slope_east, slope_north = build_slopes(crop_elevation(elevation, window), window)
    save_signed(slope_east, out / f"{name}-slope-east.webp")
    save_signed(slope_north, out / f"{name}-slope-north.webp")
    build_land_mask(land, window).save(out / f"{name}-land.webp", "WEBP", quality=90, method=6)


def build_city_lights(places: dict, out: Path) -> None:
    """Writes little-endian int16 triples: latitude * 100, longitude * 100, weight 0..255."""
    rng = np.random.default_rng(20261128)
    records: list[tuple[int, int, int]] = []
    for feature in places["features"]:
        properties = feature["properties"]
        population = properties.get("pop_max") or 0
        if population < 60_000:
            continue
        latitude = properties["latitude"]
        longitude = properties["longitude"]
        millions = population / 1_000_000
        core_weight = min(255, round(70 + 60 * math.log10(1 + millions * 9)))
        records.append((round(latitude * 100), round(longitude * 100), core_weight))
        # Big cities become a small cluster so they read as urban sprawl rather than one dot.
        satellites = min(36, int(millions**0.7 * 5))
        spread_km = 5 + 11 * math.sqrt(millions)
        for _ in range(satellites):
            north_km, east_km = rng.normal(0.0, spread_km, size=2)
            lat = latitude + north_km / 111.0
            lon = longitude + east_km / (111.0 * max(0.2, math.cos(math.radians(latitude))))
            lon = (lon + 180.0) % 360.0 - 180.0
            weight = int(rng.integers(40, 110))
            records.append((round(max(-89.9, min(89.9, lat)) * 100), round(lon * 100), weight))
    payload = b"".join(struct.pack("<hhh", *record) for record in records)
    (out / "city-lights.bin").write_bytes(payload)
    print(f"city lights: {len(records)} points, {len(payload)} bytes")


def build_stars(catalogue: Path, out: Path) -> None:
    """Writes little-endian int16 quads: (RA - 180) * 100, Dec * 100, magnitude * 100, B-V * 100."""
    records: list[tuple[int, int, int, int]] = []
    with gzip.open(catalogue, "rt", encoding="latin-1") as lines:
        for line in lines:
            # Fixed-width BSC5 record; entries without a position are novae and other non-stars.
            position = line[75:90]
            magnitude = line[102:107].strip()
            if len(line) < 107 or not position.strip() or not magnitude:
                continue
            right_ascension = (
                int(position[0:2]) + int(position[2:4]) / 60 + float(position[4:8]) / 3600
            ) * 15.0
            sign = -1.0 if position[8] == "-" else 1.0
            declination = sign * (
                int(position[9:11]) + int(position[11:13]) / 60 + int(position[13:15]) / 3600
            )
            if float(magnitude) > STAR_MAGNITUDE_LIMIT:
                continue
            colour = line[109:114].strip()
            records.append(
                (
                    round((right_ascension - 180.0) * 100),
                    round(declination * 100),
                    round(float(magnitude) * 100),
                    round(float(colour) * 100) if colour else 60,
                )
            )
    payload = b"".join(struct.pack("<hhhh", *record) for record in records)
    (out / "stars.bin").write_bytes(payload)
    print(f"stars: {len(records)} points, {len(payload)} bytes")


def main() -> None:
    parser = argparse.ArgumentParser(description="Each input is optional; only what is given is rebuilt.")
    parser.add_argument("--etopo2", type=Path)
    parser.add_argument("--land", type=Path)
    parser.add_argument("--places", type=Path)
    parser.add_argument("--stars", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    arguments = parser.parse_args()

    arguments.out.mkdir(parents=True, exist_ok=True)
    if arguments.etopo2 and arguments.land:
        elevation = load_elevation(arguments.etopo2)
        land = json.loads(arguments.land.read_text(encoding="utf-8"))
        build_textures(elevation, land, REGION, "region", arguments.out)
        build_textures(elevation, land, GLOBE, "globe", arguments.out)
    if arguments.places:
        build_city_lights(json.loads(arguments.places.read_text(encoding="utf-8")), arguments.out)
    if arguments.stars:
        build_stars(arguments.stars, arguments.out)


if __name__ == "__main__":
    main()
