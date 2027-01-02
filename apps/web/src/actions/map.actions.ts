'use server';

import type { Types } from 'mongoose';
import { dbConnect } from '@/lib/mongodb';
import { Trip, ItineraryDay, Photo } from '@/models';
import { withLedgerAuth as withAuth } from './withAuth';
import type { ActionResult } from './types';
import { locationForViewer } from '@/lib/places/project';
import { locationCountry } from '@/lib/places/labels';
import type { Location, LocalizedNames, TripPhoto } from '@/types';
import { getTripMembership } from '@/lib/permissions';
import { tripIdOrCodeSchema } from '@/lib/validation';
import { itineraryRoute, type RouteDay } from '@/lib/places/itineraryRoute';
import type { ItineraryRoute } from '@/lib/places/routeTypes';
import { mapInYear } from '@/lib/mapYears';
import { readVisitedPlaces, type VisitedPlace } from '@/lib/memberFootprints';
import { presignGetStable } from '@/lib/storage';
import { toTripPhotoDto, type TripPhotoDtoInput } from '@/lib/dto';
import { logger } from '@/lib/logger';

export type { VisitedPlace } from '@/lib/memberFootprints';
export const getVisitedPlaces = withAuth(
  async (
    session,
    options?: { year?: number | null; today?: string }
  ): Promise<ActionResult<VisitedPlace[]>> => {
    try {
      return { success: true, data: await readVisitedPlaces(session.userId, options) };
    } catch (error) {
      logger.error('Get visited places error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);

// Activity titles and times are private to a selected member trip. The
// overview, public snapshots and native footprint DTO never contain them.
export const getTripRoute = withAuth(
  async (session, tripIdOrCode: string): Promise<ActionResult<ItineraryRoute>> => {
    try {
      if (!tripIdOrCodeSchema.safeParse(tripIdOrCode).success)
        return { success: false, error: 'VALIDATION_ERROR', code: 'VALIDATION_ERROR' };
      const membership = await getTripMembership(session.userId, tripIdOrCode, {
        validateChildren: false,
        excludeDeleting: true,
      });
      if (!membership) return { success: false, error: 'NOT_FOUND', code: 'NOT_FOUND' };
      const days = await ItineraryDay.find({ trip: membership.tripId })
        .select(
          'dayNumber location activities.type activities.title activities.time activities.endTime activities.endDayOffset activities.locationName activities.fromLocation activities.location activities.ticketDetails.kind ' +
            [
              'from',
              'to',
              'fromStation',
              'toStation',
              'pickup',
              'dropoff',
              'flightNumber',
              'trainNumber',
              'status',
              'departure',
              'arrival',
              'railDeparture',
              'railArrival',
            ]
              .map((f) => 'activities.ticketDetails.fields.' + f)
              .join(' ')
        )
        .lean<RouteDay[]>();
      return { success: true, data: itineraryRoute(days) };
    } catch (error) {
      logger.error('Get trip route error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);

/**
 * 地圖相片圖層的一張相片（ROADMAP #21 Phase 3）：來自旅程相簿（Photo collection），
 * 座標取自相片自己的 EXIF GPS（退關聯行程日 → 手動拉釘，由 `location.source` 標示）。
 *
 * **取代**了舊的收據衍生模式——收據是憑證不是回憶，且座標只能借整天共用的行程日中心。
 * 相片仍私有：`url`／`thumb_url` 由 `presignGetStable` 批次簽發（窗口內逐字元穩定，SW 的
 * CacheFirst 才命中），絕不供公開分享路由使用。
 *
 * `name`／`names`／`countryCode` 是**顯示標籤**，取自關聯行程日的地點（相片自己的反查
 * 地名 `place` 仍留待日後離線批次回填，見 models/Photo.ts）；純 EXIF、未關聯行程日的
 * 相片沒有標籤（`name` 為空字串），座標照樣精確釘點。
 */
export interface MapPhoto extends TripPhoto {
  /** 所屬旅程 hash_code，供前端連回旅程。 */
  tripHashCode: string;
  /** 顯示標籤：關聯行程日的地名（可能為空）。 */
  name: string;
  names?: LocalizedNames;
  countryCode?: string;
}

/**
 * 匯總目前使用者所有旅程中「有座標」的相簿相片，供地圖相片圖層依 EXIF GPS 精確釘點。
 * 座標來源見 `Photo.location.source`；前端依座標分群、近點交給 marker cluster
 * （不再做 ~1km 去重，那會把整條街的相片誤併成一張）。年份篩選同熱點／航線（旅程起訖
 * 與該年重疊）。
 *
 * URL 在此就用 `presignGetStable` 批次簽好隨 DTO 一起回（比照 getTripPhotos）：一次幾百張
 * 只是純 HMAC 計算、沒有網路往返，成本可忽略；逐張再打 action 反而是 N+1。顯示標籤取自
 * 關聯行程日的地點，一次撈齊涉及的行程日避免 N+1。
 */
export const getMapPhotos = withAuth(
  async (session, options?: { year?: number | null }): Promise<ActionResult<MapPhoto[]>> => {
    try {
      await dbConnect();

      const year = options?.year ?? null;
      const trips = await Trip.find({ 'members.user': session.userId })
        .select('_id hashCode startDate endDate')
        .lean<
          {
            _id: Types.ObjectId;
            hashCode?: string;
            startDate?: Date | null;
            endDate?: Date | null;
          }[]
        >();
      if (trips.length === 0) return { success: true, data: [] };

      const selected = trips.filter((t) => mapInYear(t.startDate, t.endDate, year));
      if (selected.length === 0) return { success: true, data: [] };

      const hashByTrip = new Map<string, string>(
        selected.map((t) => [String(t._id), t.hashCode ?? ''])
      );
      const tripIds = selected.map((t) => t._id);

      // 只取有座標的相片（location 由 EXIF／行程日／手動而來，見 Photo model）。
      // location 子文件的 lat／lon 為 required，故 `$ne: null` 即等於「有座標」。
      const photos = await Photo.find({
        trip: { $in: tripIds },
        location: { $ne: null },
      })
        .sort({ takenAt: -1, createdAt: -1 })
        .lean<(TripPhotoDtoInput & { key: string; thumbKey: string; itineraryDay?: unknown })[]>();
      if (photos.length === 0) return { success: true, data: [] };

      // 顯示標籤取自關聯行程日的地點（相片自己的反查地名 place 仍待日後回填）。
      // 一次撈齊涉及的行程日，避免 N+1；trip 條件確保只讀本人旅程的行程日。
      const dayIds = [
        ...new Set(
          photos
            .map((p) => p.itineraryDay)
            .filter(Boolean)
            .map(String)
        ),
      ];
      const days = dayIds.length
        ? await ItineraryDay.find({ _id: { $in: dayIds }, trip: { $in: tripIds } })
            .select('location')
            .lean<
              {
                _id: unknown;
                location?: Location | null;
              }[]
            >()
        : [];
      const labelByDay = new Map(
        days.map((d) => [String(d._id), locationForViewer(d.location, true)])
      );

      const data = await Promise.all(
        photos.map(async (p) => {
          const [url, thumbUrl] = await Promise.all([
            presignGetStable('receipts', p.key),
            presignGetStable('receipts', p.thumbKey),
          ]);
          const dto = toTripPhotoDto(p, { url, thumbUrl });
          const label = p.itineraryDay ? labelByDay.get(String(p.itineraryDay)) : null;
          return {
            ...dto,
            tripHashCode: hashByTrip.get(dto.trip_id) ?? '',
            name: label?.place?.name ?? label?.name ?? '',
            names: label?.place?.names ?? label?.names,
            countryCode: label ? locationCountry(label) : undefined,
          } satisfies MapPhoto;
        })
      );

      return { success: true, data };
    } catch (error) {
      logger.error('Get map photos error', error);
      return { success: false, error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR' };
    }
  }
);
