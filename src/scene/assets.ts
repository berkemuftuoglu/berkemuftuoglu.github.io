import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RedFormat,
  TextureLoader,
} from 'three';
import type { Texture } from 'three';

export interface ReliefTextures {
  land: Texture;
  slopeEast: Texture;
  slopeNorth: Texture;
}

export interface EarthTextures {
  globe: ReliefTextures;
  region: ReliefTextures;
}

export interface CityLight {
  latitude: number;
  longitude: number;
  /** Relative brightness, 0..1. */
  weight: number;
}

export interface Star {
  /** Degrees, 0..360. */
  rightAscension: number;
  declination: number;
  /** Apparent visual magnitude: lower is brighter. */
  magnitude: number;
  /** B-V colour index: negative is blue, large is red. */
  colourIndex: number;
}

/**
 * The window the high-resolution textures cover, as a rectangle in the globe texture's UV space.
 * Must match REGION in tools/build_assets.py: 40°W to 80°E, 5°N to 65°N.
 */
export const REGION_UV = { u: 140 / 360, v: 95 / 180, width: 120 / 360, height: 60 / 180 } as const;

const URLS = {
  globe: {
    land: new URL('./assets/globe-land.webp', import.meta.url),
    slopeEast: new URL('./assets/globe-slope-east.webp', import.meta.url),
    slopeNorth: new URL('./assets/globe-slope-north.webp', import.meta.url),
  },
  region: {
    land: new URL('./assets/region-land.webp', import.meta.url),
    slopeEast: new URL('./assets/region-slope-east.webp', import.meta.url),
    slopeNorth: new URL('./assets/region-slope-north.webp', import.meta.url),
  },
  cityLights: new URL('./assets/city-lights.bin', import.meta.url),
  stars: new URL('./assets/stars.bin', import.meta.url),
} as const;

const BYTES_PER_CITY_LIGHT = 6;
const BYTES_PER_STAR = 8;

const loadDataTexture = async ({
  loader,
  url,
  anisotropy,
}: {
  loader: TextureLoader;
  url: URL;
  anisotropy: number;
}): Promise<Texture> => {
  const texture = await loader.loadAsync(url.href);
  // Greyscale data, not colour: one channel on the GPU is a quarter of the memory of RGBA.
  texture.format = RedFormat;
  texture.colorSpace = NoColorSpace;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  return texture;
};

const loadRelief = async ({
  loader,
  urls,
  anisotropy,
}: {
  loader: TextureLoader;
  urls: { land: URL; slopeEast: URL; slopeNorth: URL };
  anisotropy: number;
}): Promise<ReliefTextures> => {
  const [land, slopeEast, slopeNorth] = await Promise.all([
    loadDataTexture({ loader, url: urls.land, anisotropy }),
    loadDataTexture({ loader, url: urls.slopeEast, anisotropy }),
    loadDataTexture({ loader, url: urls.slopeNorth, anisotropy }),
  ]);
  return { land, slopeEast, slopeNorth };
};

export const loadEarthTextures = async ({
  anisotropy,
}: {
  anisotropy: number;
}): Promise<EarthTextures> => {
  const loader = new TextureLoader();
  const [globe, region] = await Promise.all([
    loadRelief({ loader, urls: URLS.globe, anisotropy }),
    loadRelief({ loader, urls: URLS.region, anisotropy }),
  ]);
  return { globe, region };
};

export const disposeEarthTextures = ({ globe, region }: EarthTextures): void => {
  [globe, region].forEach((relief) => {
    relief.land.dispose();
    relief.slopeEast.dispose();
    relief.slopeNorth.dispose();
  });
};

const loadRecords = async ({
  url,
  bytesPerRecord,
}: {
  url: URL;
  bytesPerRecord: number;
}): Promise<{ view: DataView; offsets: number[] }> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request for ${url.pathname} failed with status ${response.status}`);
  }
  const view = new DataView(await response.arrayBuffer());
  const count = Math.floor(view.byteLength / bytesPerRecord);
  return {
    view,
    offsets: Array.from({ length: count }, (_unused, index) => index * bytesPerRecord),
  };
};

/** Decodes the little-endian int16 triples written by tools/build_assets.py. */
export const loadCityLights = async (): Promise<CityLight[]> => {
  const { view, offsets } = await loadRecords({
    url: URLS.cityLights,
    bytesPerRecord: BYTES_PER_CITY_LIGHT,
  });
  return offsets.map((offset) => ({
    latitude: view.getInt16(offset, true) / 100,
    longitude: view.getInt16(offset + 2, true) / 100,
    weight: view.getInt16(offset + 4, true) / 255,
  }));
};

/** Decodes the little-endian int16 quads written by tools/build_assets.py. */
export const loadStars = async (): Promise<Star[]> => {
  const { view, offsets } = await loadRecords({ url: URLS.stars, bytesPerRecord: BYTES_PER_STAR });
  return offsets.map((offset) => ({
    rightAscension: view.getInt16(offset, true) / 100 + 180,
    declination: view.getInt16(offset + 2, true) / 100,
    magnitude: view.getInt16(offset + 4, true) / 100,
    colourIndex: view.getInt16(offset + 6, true) / 100,
  }));
};
