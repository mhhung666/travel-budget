// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { placeSearchInput, prepareSearch, searchResults } from '@/lib/places/placeSearch';
import { resolveLocation } from '@/lib/places/resolve';

const beijing = {
  name: '华尔道夫酒店',
  display_name: '华尔道夫酒店, 金鱼胡同, 东城区, 北京市, 中国',
  address: { city: '北京市', country_code: 'cn', state: '北京' },
  category: 'tourism',
  type: 'hotel',
  osm_type: 'way',
  osm_id: 11,
  lat: '39.91',
  lon: '116.41',
};
const chengdu = {
  ...beijing,
  osm_id: 22,
  lat: '30.57',
  lon: '104.06',
  address: { city: '成都市', state: '四川省', country_code: 'cn', 'ISO3166-2-lvl4': 'CN-SC' },
  namedetails: {
    name: '成都华尔道夫酒店',
    'name:en': 'Waldorf Astoria Chengdu',
    'name:zh-Hant': '成都華爾道夫酒店',
  },
  display_name: '成都华尔道夫酒店, 天府大道北段, 成都市, 四川省, 中国',
};
const search = (query: string, city?: string) =>
  prepareSearch(placeSearchInput.parse({ query, city }));
describe('single place searches', () => {
  it.each([
    ['华尔道夫酒店 成都', undefined],
    ['成都 华尔道夫酒店', undefined],
    ['成都华尔道夫酒店', undefined],
    ['華爾道夫酒店，成都市', undefined],
    ['華爾道夫酒店（成都）', undefined],
    ['華爾道夫酒店【成都】', undefined],
    ['Waldorf Astoria (Chengdu)', undefined],
    ['Waldorf Astoria Chengdu', undefined],
    ['華爾道夫酒店', 'Chengdu'],
    ['华尔道夫酒店', '成都'],
  ])('rejects Beijing when the user searches %s in %s', (query, city) => {
    const s = search(query, city);
    expect(s.params.get('bounded')).toBe('1');
    expect(s.params.get('countrycodes')).toBe('cn');
    const [west, north, east, south] = s.params.get('viewbox')!.split(',').map(Number);
    expect(west < 104.06 && east > 104.06 && south < 30.57 && north > 30.57 && east < 116.41).toBe(
      true
    );
    expect(searchResults([beijing], s)).toMatchObject({ places: [] });
    const { places } = searchResults([beijing, chengdu, chengdu], s);
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({
      name: '成都華爾道夫酒店',
      display_name: chengdu.display_name,
      lat: 30.57,
      lon: 104.06,
      country_code: 'CN',
      names: { en: 'Waldorf Astoria Chengdu' },
      picker: { osm: 'way:22', kind: 'hotel', city: '成都市', regionCode: 'CN-SC' },
    });
    expect(resolveLocation(places[0])?.place).toMatchObject({
      id: 'osm:way:22',
      type: 'poi',
      city: { name: '成都市' },
    });
  });
  it('preserves a city inside a CJK business name and sends a separate qualifier just once', () => {
    expect(search('成都华尔道夫酒店').params.get('q')).toBe('成都华尔道夫酒店');
    expect(search('成都', '成都市').params.get('q')).toBe('成都');
    expect(search('华尔道夫酒店（成都）').params.get('q')).toBe('华尔道夫酒店, 成都');
    expect(search('华尔道夫酒店 成都').params.toString()).toBe(
      search('华尔道夫酒店', '成都').params.toString()
    );
  });
  it('never offers a branch whose province or country conflicts with its coordinates', () => {
    const conflicting = (changes: object) => ({
      ...chengdu,
      address: { ...chengdu.address, ...changes },
    });
    for (const row of [
      conflicting({ 'ISO3166-2-lvl4': 'CN-BJ' }),
      conflicting({ country_code: 'jp' }),
    ]) {
      expect(searchResults([row], search('酒店')).places).toEqual([]);
      expect(searchResults([row], search('酒店', '成都')).places).toEqual([]);
    }
  });
  it('requires both the right locality and plausible geography, even for a misleading name', () => {
    const wrongCity = { ...chengdu, address: beijing.address };
    const wrongPoint = { ...beijing, address: chengdu.address };
    const missing = { ...chengdu, address: { country_code: 'cn' } };
    expect(searchResults([wrongCity, wrongPoint, missing], search('成都 华尔道夫')).places).toEqual(
      []
    );
    expect(searchResults([beijing], search('华尔道夫酒店', '別的地方')).places).toEqual([]);
    expect(searchResults([chengdu], search('成都华尔道夫酒店', '北京')).places).toEqual([]);
  });
  it('keeps genuine alternatives without a city, and does not reinterpret city-only or partial words', () => {
    const s = search('华尔道夫酒店');
    expect(s.city).toBeUndefined();
    expect(searchResults([beijing, chengdu], s).places).toHaveLength(2);
    for (const q of ['成都', '成都市', 'New York', 'Yorkshire', '臺北市'])
      expect(search(q).city).toBeUndefined();
    expect(search('Bistro, New York').city).toBe('New York');
  });
  it('will not accept client geodata, malformed rows or a bad response as a successful empty search', () => {
    for (const q of [
      '',
      'x',
      'x'.repeat(161),
      'abc\ndef',
      '订位代码：F1234',
      'ＰＮＲ：Ｘ１２３４',
      'booking code: XY-12',
      'me@example.invalid',
    ])
      expect(placeSearchInput.safeParse({ query: q }).success).toBe(false);
    expect(placeSearchInput.safeParse({ query: '旅館', lat: 0, lon: 0 }).success).toBe(false);
    const s = search('Hotel');
    for (const items of [
      null,
      { error: 'unexpected' },
      [{ ...chengdu, lat: '23x' }],
      [{ ...chengdu, osm_type: 'notosm' }],
    ]) {
      expect(() => searchResults(items, s)).toThrow();
    }
    expect(searchResults([], s).places).toEqual([]);
    expect(searchResults([{ ...chengdu, lon: 181 }, beijing], s).places).toHaveLength(1);
  });
});
