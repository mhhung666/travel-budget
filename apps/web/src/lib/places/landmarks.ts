// Explicit, typed gazetteer supplements. The bounds below are rejection guards,
// never a source of coordinates or identity by proximity. Pins keep their pick.
// See docs/design/TRAVEL_MAP.md for the boundary, airport and locality sources.
import type { PlaceRef, PlaceType } from '../../types/common/location.ts';

type Entry = PlaceRef & {
  type: PlaceType;
  region: string;
  cityId?: string;
  aliases: string[];
  bounds: [number, number, number, number];
};
function entry(
  id: string,
  region: string,
  type: PlaceType,
  bounds: Entry['bounds'],
  [zh, cn, en, jp]: string[],
  aliases: string[] = [],
  cityId?: string
): Entry {
  return {
    id,
    region,
    type,
    name: zh,
    names: { zh, 'zh-CN': cn, en, jp },
    bounds,
    aliases,
    cityId,
  };
}
// Only areas with an explicit representative point may be selected without
// an existing trip pick. Never derive that point from the rejection bounds.
function area([lat, lon]: [number, number], ...args: Parameters<typeof entry>) {
  return { ...entry(...args), lat, lon };
}
export const dayAreas = [
  area(
    [22.465, 120.4383],
    'tw:10013030',
    'TW-PIF',
    'town',
    [120.416, 22.415, 120.54, 22.53],
    ['東港鎮', '东港镇', 'Donggang Township', '東港鎮'],
    ['東港', '东港', 'Donggang', 'Tungkang', 'Tungkang Township']
  ),
  area(
    [22.44824, 120.47367],
    'tw:dapeng-bay',
    'TW-PIF',
    'water',
    [120.447, 22.419, 120.512, 22.474],
    ['大鵬灣', '大鹏湾', 'Dapeng Bay', '大鵬湾'],
    ['大鵬灣潟湖', '大鹏湾潟湖', 'Dapeng Bay Lagoon', 'Ta-peng Bay']
  ),
  area(
    [37.656, 140.09],
    'jp:urabandai',
    'JP-07',
    'district',
    [139.98, 37.61, 140.16, 37.76],
    ['裏磐梯', '里磐梯', 'Urabandai', '裏磐梯'],
    [
      '裡磐梯',
      '裏磐梯高原',
      '里磐梯高原',
      '裡磐梯高原',
      '裏磐梯地区',
      'Urabandai Highlands',
      'Ura-Bandai',
      'うらばんだい',
    ]
  ),
  area(
    [37.6557, 139.9374],
    'jp:07402',
    'JP-07',
    'town',
    [139.9, 37.6, 140.17, 37.81],
    ['北鹽原村', '北盐原村', 'Kitashiobara Village', '北塩原村'],
    ['北鹽原', '北盐原', '北塩原', 'Kitashiobara', 'Kitashiobara-mura', 'きたしおばらむら']
  ),
  area(
    [34.8867, 136.8324],
    'jp:23216',
    'JP-23',
    'city',
    [136.78, 34.81, 136.93, 35],
    ['常滑市', '常滑市', 'Tokoname', '常滑市']
  ),
  area(
    [35.51, 139.87],
    'jp:tokyo-bay',
    'JP',
    'water',
    [139.55, 35.1, 140.14, 35.71],
    ['東京灣', '东京湾', 'Tokyo Bay', '東京湾']
  ),
  area(
    [36.698, 137.862],
    'jp:20485',
    'JP-20',
    'town',
    [137.66, 36.58, 137.97, 36.86],
    ['白馬村', '白马村', 'Hakuba', '白馬村'],
    ['白馬', '白马', 'Hakuba Village']
  ),
  area(
    [36.503, 137.852],
    'jp:20212',
    'JP-20',
    'city',
    [137.45, 36.35, 138.04, 36.67],
    ['大町市', '大町市', 'Omachi', '大町市'],
    ['Ōmachi', 'Omachi City']
  ),
  area(
    [35.4601, 138.8479],
    'jp:19424',
    'JP-19',
    'town',
    [138.78, 35.4, 138.93, 35.53],
    ['忍野村', '忍野村', 'Oshino', '忍野村'],
    ['Oshino Village']
  ),
  area(
    [35.4973, 138.7549],
    'jp:19430',
    'JP-19',
    'town',
    [138.53, 35.32, 138.84, 35.59],
    ['富士河口湖町', '富士河口湖町', 'Fujikawaguchiko', '富士河口湖町'],
    ['Fujikawaguchiko Town']
  ),
  area(
    [35.4053, 133.8636],
    'jp:31364',
    'JP-31',
    'town',
    [133.76, 35.2, 134.08, 35.47],
    ['三朝町', '三朝町', 'Misasa', '三朝町'],
    ['Misasa Town']
  ),
  area(
    [34.5737, 135.4831],
    'jp:27140',
    'JP-27',
    'city',
    [135.39, 34.41, 135.61, 34.64],
    ['堺市', '堺市', 'Sakai', '堺市'],
    ['Sakai City']
  ),
  area(
    [24.78, 110.49],
    'cn:450321',
    'CN-GX',
    'district',
    [110.17, 24.62, 110.76, 25.1],
    ['陽朔縣', '阳朔县', 'Yangshuo County', '陽朔県'],
    ['陽朔', '阳朔', 'Yangshuo'],
    'ne:1159150821'
  ),
  area(
    [22.385, 114.19],
    'hk:sha-tin',
    'HK',
    'district',
    [114.15, 22.35, 114.27, 22.45],
    ['沙田', '沙田', 'Sha Tin', '沙田'],
    ['沙田區', '沙田区', 'Sha Tin District', 'Shatin', 'Shatin District'],
    'ne:1159151629'
  ),
  area(
    [22.278, 114.175],
    'hk:wan-chai',
    'HK',
    'district',
    [114.15, 22.25, 114.22, 22.3],
    ['灣仔', '湾仔', 'Wan Chai', '湾仔'],
    ['灣仔區', '湾仔区', 'Wan Chai District', 'Wanchai'],
    'ne:1159151629'
  ),
  area(
    [22.44, 114.02],
    'hk:yuen-long',
    'HK',
    'district',
    [113.93, 22.34, 114.13, 22.53],
    ['元朗', '元朗', 'Yuen Long', '元朗'],
    ['元朗區', '元朗区', 'Yuen Long District'],
    'ne:1159151629'
  ),
  area(
    [22.16, 113.55],
    'mo:taipa',
    'MO',
    'district',
    [113.52, 22.135, 113.6, 22.18],
    ['氹仔', '氹仔', 'Taipa', 'タイパ'],
    ['凼仔', 'Ilha da Taipa'],
    'ne:1159149085'
  ),
];

// Border-crossing rail stations share an identity between a geocoded pin
// and the rail ticket. Short district names are for explicit journeys only.
export const railStations = [
  {
    ...area(
      [22.30361, 114.165],
      'station:HK:hongkongwestkowloon',
      'HK',
      'poi',
      [114.158, 22.297, 114.171, 22.31],
      ['香港西九龍站', '香港西九龙站', 'Hong Kong West Kowloon', '香港西九龍駅'],
      [
        '香港西九龍高鐵站',
        '香港西九龙高铁站',
        '西九龍高鐵站',
        '高鐵香港西九龍站',
        'West Kowloon Station',
        'Hong Kong West Kowloon Station',
        '西九龍站',
        '西九龙站',
      ],
      'ne:1159151629'
    ),
    routeAliases: ['香港西九龍', 'West Kowloon', '西九龍'],
  },
  {
    ...area(
      [22.61194, 114.02389],
      'station:CN:shenzhennorth',
      'CN-GD',
      'poi',
      [114.018, 22.605, 114.032, 22.62],
      ['深圳北站', '深圳北站', 'Shenzhen North', '深圳北駅'],
      ['深圳北高鐵站', '深圳北高铁站', '高鐵深圳北站', 'Shenzhen North Station'],
      'ne:1159151215'
    ),
    routeAliases: ['深圳北'],
  },
];

export const landmarks = [
  ...dayAreas,
  ...railStations,
  entry(
    'iata:CTU',
    'CN-SC',
    'airport',
    [103.915, 30.535, 103.989, 30.612],
    [
      '成都雙流國際機場',
      '成都双流国际机场',
      'Chengdu Shuangliu International Airport',
      '成都双流国際空港',
    ],
    [
      '成都雙流機場',
      '成都双流机场',
      '雙流國際機場',
      '双流国际机场',
      '雙流機場',
      '双流机场',
      'Chengdu Shuangliu Airport',
      'Shuangliu International Airport',
      'Chengdu Shuangliu International Airport (CTU)',
      'CTU',
    ],
    'ne:1159151533'
  ),
  entry(
    'iata:BKK',
    'TH-11',
    'airport',
    [100.7, 13.64, 100.81, 13.75],
    ['素萬那普國際機場', '素万那普国际机场', 'Suvarnabhumi Airport', 'スワンナプーム国際空港'],
    [
      '素萬那普機場',
      '素万那普机场',
      '蘇凡納布機場',
      '蘇凡納布國際機場',
      '曼谷素萬那普國際機場',
      '曼谷素万那普国际机场',
      'Suvarnabhumi Airport (BKK)',
      'Suvarnabhumi International Airport',
      'ท่าอากาศยานสุวรรณภูมิ',
      'สนามบินสุวรรณภูมิ',
      'BKK',
    ]
  ),
  entry(
    'iata:TPE',
    'TW-TAO',
    'airport',
    [121.2, 25.045, 121.27, 25.11],
    [
      '臺灣桃園國際機場',
      '台湾桃园国际机场',
      'Taiwan Taoyuan International Airport',
      '台湾桃園国際空港',
    ],
    [
      '桃園國際機場',
      '桃园国际机场',
      '桃園機場',
      '桃园机场',
      'Taoyuan International Airport',
      'TPE',
      '桃機',
      '臺灣桃園機場',
    ]
  ),
  entry(
    'hk:regal-airport-hotel',
    'HK',
    'poi',
    [113.925, 22.312, 113.944, 22.327],
    ['富豪機場酒店', '富豪机场酒店', 'Regal Airport Hotel', 'リーガル エアポート ホテル'],
    [
      '香港富豪機場酒店',
      '香港富豪机场酒店',
      'Regal Airport Hotel Hong Kong',
      'Hong Kong Regal Airport Hotel',
      '富豪機場酒店 Regal Airport Hotel',
      'Regal Airport Hotel 富豪機場酒店',
    ],
    'ne:1159151629'
  ),
  entry(
    'iata:HKG',
    'HK',
    'airport',
    [113.88, 22.29, 113.95, 22.34],
    ['香港國際機場', '香港国际机场', 'Hong Kong International Airport', '香港国際空港'],
    [
      '香港機場',
      '香港机场',
      '香港空港',
      'Hong Kong Airport',
      '赤鱲角機場',
      'Chek Lap Kok Airport',
      'HKG',
    ],
    'ne:1159151629'
  ),
  entry(
    'iata:KIX',
    'JP-27',
    'airport',
    [135.2, 34.4, 135.28, 34.47],
    ['關西國際機場', '关西国际机场', 'Kansai International Airport', '関西国際空港'],
    [
      'KIX',
      '關西機場',
      '关西机场',
      '大阪關西國際機場',
      '大阪关西国际机场',
      '大阪關西機場',
      '大阪关西机场',
      '関西空港',
      '関空',
      'Kansai Airport',
      'Osaka Kansai Airport',
      'Osaka Kansai International Airport',
      'Kansai International Airport (KIX)',
      '關西國際機場（KIX）',
      '关西国际机场（KIX）',
      '関西国際空港（KIX）',
    ]
  ),
  entry(
    'iata:ITM',
    // The airfield spans Osaka and Hyogo. Do not force a single prefecture.
    'JP',
    'airport',
    [135.42, 34.76, 135.46, 34.81],
    ['大阪國際機場', '大阪国际机场', 'Osaka International Airport', '大阪国際空港'],
    [
      'ITM',
      '伊丹機場',
      '伊丹机场',
      '大阪伊丹機場',
      '大阪伊丹机场',
      '伊丹空港',
      '大阪国際空港（伊丹空港）',
      '大阪國際機場（伊丹機場）',
      'Osaka Itami International Airport',
      'Itami Airport',
      'Osaka International Airport (ITM)',
    ]
  ),
  entry(
    'iata:NGO',
    'JP-23',
    'airport',
    [136.77, 34.82, 136.85, 34.91],
    ['中部國際機場', '中部国际机场', 'Chubu Centrair International Airport', '中部国際空港'],
    [
      'NGO',
      '名古屋中部國際機場',
      '名古屋中部国际机场',
      '名古屋中部機場',
      '名古屋中部机场',
      '中部機場',
      '中部机场',
      '名古屋機場（NGO）',
      '名古屋中部國際機場（NGO）',
      '名古屋中部国际机场（NGO）',
      'Chubu International Airport',
      'Central Japan International Airport',
      'Central Japan International Airport (NGO)',
      'Centrair',
      '中部國際機場 新特麗亞',
    ],
    'jp:23216'
  ),
  entry(
    'hk:sha-tin-racecourse',
    'HK',
    'attraction',
    [114.18, 22.38, 114.23, 22.44],
    ['沙田馬場', '沙田马场', 'Sha Tin Racecourse', '沙田競馬場'],
    ['Shatin Racecourse', '沙田賽馬場'],
    'ne:1159151629'
  ),
];
