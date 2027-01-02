import type { PlaceRef, PlaceType } from '@/types/common/location';

export type RoutePoint = PlaceRef & {
  lat: number;
  lon: number;
  countryCode: string;
  type: PlaceType;
  cityId?: string;
  approximate?: boolean;
};

export type RouteLeg = {
  id: string;
  /** Adjacent leg at a different terminal in the same area. No journey is inferred. */
  transferFrom?: string;
  day: number;
  endDayOffset: number | null;
  time?: string;
  endTime?: string;
  title: string;
  service?: string;
  /** Other activities for this exact scheduled flight, retained for display and search. */
  sameFlightTitles?: string[];
  mode: 'flight' | 'ground_transport';
  from: RoutePoint;
  to: RoutePoint;
};
export type RouteStay = { day: number; point: RoutePoint };
type IssuePoint = Pick<PlaceRef, 'name' | 'names'> & { code?: string };
export type RouteIssue = {
  kind: 'area' | 'arrival' | 'missing' | 'endpoints' | 'multiple' | 'offset' | 'conflict';
  day: number;
  fromDay?: number;
  title?: string;
  from?: IssuePoint;
  to?: IssuePoint;
  /** Missing keys agree. Null means a ticket endpoint could not be identified. */
  alternativeFrom?: IssuePoint | null;
  alternativeTo?: IssuePoint | null;
  /** Chronological slot among the confirmed legs. Never a drawable edge. */
  pendingLeg?: Pick<RouteLeg, 'mode' | 'time' | 'endTime' | 'endDayOffset'> & { index: number };
  /** Only the member map supplies personal dismissal controls. */
  fingerprint?: string;
  ignored?: boolean;
};
export type ItineraryRoute = {
  startDate?: string;
  legs: RouteLeg[];
  stays: RouteStay[];
  issues: RouteIssue[];
  hasTransport: boolean;
};
