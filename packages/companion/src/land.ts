import data from '../atlas/land.json' with { type: 'json' };
import { decodeAtlas } from './atlas.ts';

export const land = decodeAtlas(data);
