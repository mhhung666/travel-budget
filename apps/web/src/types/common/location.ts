/**
 * 各語言的在地化地名（key 為 app locale：en / zh / zh-CN / jp）。
 * 建立旅行時從 Nominatim 的 namedetails 一次抓齊並存下，
 * 顯示時直接挑當前語言，免再打 API。缺的語言由呼叫端 fallback。
 */
export type LocalizedNames = Record<string, string>;

/**
 * 地點資訊（用於地圖顯示）
 */
export interface Location {
  /** 地點名稱（顯示用） */
  name: string;
  /** 各語言在地化地名（建立時抓存，顯示時依 locale 挑） */
  names?: LocalizedNames;
  /** 完整地址 */
  display_name: string;
  /** 緯度 */
  lat: number;
  /** 經度 */
  lon: number;
  /** 國家 */
  country?: string;
  /** 國家代碼 */
  country_code?: string;
  picker?: LocationPicker;
  /** Server-resolved. A review never supplies a grouping key. */
  place?: CanonicalPlace;
  placeReview?: PlaceReview;
  /** Member-only preview. Never persisted or accepted as a picker input. */
  reviewInfo?: PlaceReviewInfo;
}

export const placeTypes = [
  'country',
  'admin1',
  'city',
  'town',
  'district',
  'airport',
  'attraction',
  'water',
  'poi',
] as const;
export const placeLevels = ['country', 'admin1', 'city', 'locality', 'poi'] as const;
export type PlaceType = (typeof placeTypes)[number];
export type PlaceLevel = (typeof placeLevels)[number];

export interface PlaceRef {
  id: string;
  name: string;
  names: LocalizedNames;
}
export interface CanonicalPlace extends PlaceRef {
  originalName: string;
  level: PlaceLevel;
  type: PlaceType;
  parentId: string | null;
  countryCode: string;
  admin1?: PlaceRef;
  city?: PlaceRef;
  lat: number;
  lon: number;
}

/** OSM object identity survives locale changes and Nominatim re-indexes. */
export interface LocationPicker {
  osm: string;
  kind: string;
  category?: string;
  original?: string;
  regionCode?: string;
  region?: string;
  city?: string;
}
export type PlaceReview = 'unresolved' | 'ambiguous' | 'conflict' | 'invalid';

export interface PlaceReviewInfo {
  fingerprint: string;
  countryCode?: string;
  type?: PlaceType;
  choices: CanonicalPlace[];
}
