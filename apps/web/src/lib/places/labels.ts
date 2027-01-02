import type { Location } from '../../types/common/location.ts';

// Providers sometimes supply the same simplified name for zh and zh-Hant.
// Limit substitutions to common geographic/venue characters. In particular,
// avoid context-dependent conversions such as 里, 后 and 台 in proper names.
const variants = new Map<string, string>(
  (
    '达達 农農 击擊 馆館 尔爾 顿頓 园園 双雙 机機 场場 际際 华華 广廣 饭飯 厅廳 湾灣 岛島 桥橋 观觀 车車 庙廟 体體 国國 门門 线線 楼樓 边邊 温溫 ' +
    '汤湯 济濟 奥奧 丽麗 马馬 风風 纪紀 艺藝 术術 乐樂 运運 东東 万萬 镇鎮 县縣 乌烏 庄莊 来來 兴興 红紅 统統 龙龍 莱萊 ' +
    '阳陽 结結 图圖 兰蘭 辉輝 区區 冈岡 长長 岭嶺 亚亞 开開 罗羅 贝貝 苏蘇 韦韋 鹏鵬 盐鹽 庆慶 铁鐵 轨軌 码碼 ' +
    '头頭 购購 货貨 书書 宾賓 关關 历歷 览覽 宽寬 宝寶 寳寶 别別 ' +
    '陕陝 维維 内內 肃肅 云雲 辽遼 宁寧 壮壯 贵貴 锦錦 临臨 韩韓 伦倫 陆陸 滨濱 鲁魯 齐齊 汉漢 郑鄭 萨薩 银銀 乡鄉 连連 ' +
    '厦廈 旧舊 烟煙 无無 锡錫 绵綿 盘盤 鸡雞 张張 荆荊 顺順 泽澤 义義 芜蕪 鹤鶴 黄黃 库庫 铜銅 绥綏 丰豐 宫宮 扬揚'
  )
    .split(' ')
    .map((pair) => [pair[0], pair[1]])
);
const simplified = new RegExp('[' + [...variants.keys()].join('') + ']', 'gu');
export function traditionalPlaceName(name: string) {
  return name.replace(simplified, (char) => variants.get(char)!);
}

// Shared with the daily area catalogue. Keep display spellings and stored
// provider fields intact, including 台 in proper names.
export function placeSearchKey(text: string) {
  return traditionalPlaceName(text.normalize('NFKC').toLowerCase())
    .replaceAll('台', '臺')
    .replace(/[裡裏]/gu, '里')
    .replace(/[\s,、()·-]+/gu, '');
}

export function placeLabel(ref: Pick<Location, 'name' | 'names'>, locale: string) {
  const localized = ref.names?.[locale];
  const name = typeof localized === 'string' && localized ? localized : ref.name;
  return locale === 'zh' && typeof name === 'string' ? traditionalPlaceName(name) : name;
}

// Present the verified feature, never the municipality stored as a picker
// shortcut. Forms keep the original provider fields alongside the label.
export function locationName(point: Location, locale: string) {
  return placeLabel(point.place ?? point, locale);
}

export function activityLocationName(
  activity: { from_location?: Location | null; location?: Location | null; location_name?: string },
  locale: string
) {
  if (!activity.location) return activity.location_name;
  const to = locationName(activity.location, locale);
  return activity.from_location ? locationName(activity.from_location, locale) + ' → ' + to : to;
}

export function locationCountry(point: Location) {
  if (point.place) return point.place.countryCode;
  if (point.reviewInfo) return point.reviewInfo.countryCode;
  return point.country_code;
}

// Read-only annotations, suggestions and reconciliation receipts are never
// submitted by editors. The server uses the same allowlist for new picks.
export function pickerFields(p: Location): Location {
  const { name, names, display_name, lat, lon, country, country_code, picker } = p;
  const source: Location = {
    name,
    display_name,
    lat,
    lon,
    ...(names ? { names } : {}),
    ...(country ? { country } : {}),
    ...(country_code ? { country_code } : {}),
    ...(picker ? { picker } : {}),
  };
  return source;
}
