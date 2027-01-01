// Exact, coextensive administrative areas with a city identity in our atlas.
// These are roll-up keys, never evidence for a new city visit on their own.
export const bangkok = { area: 'admin:TH-10', city: 'ne:1159151509' } as const;
export const cityForArea = new Map([
  [bangkok.area, bangkok.city],
  ['country:HK', 'ne:1159151629'],
  ['country:MO', 'ne:1159149085'],
]);
