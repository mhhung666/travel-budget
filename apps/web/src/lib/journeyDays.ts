import type { ItineraryDay } from '@/types';

// Keep the same field mapping on the trip page and the member-only home pass.
export function journeyDays(days: ItineraryDay[]) {
  return days.map((day) => ({
    id: day.id,
    dayNumber: day.day_number,
    activities: day.activities.map((activity) => ({
      id: activity.id,
      title: activity.title,
      type: activity.type,
      time: activity.time,
      travelTime: activity.travel_time,
      endTime: activity.end_time,
      endDayOffset: activity.end_day_offset,
      hasTicket:
        activity.attachments.length || activity.ticket_details ? (true as const) : undefined,
      confirmationCode: activity.confirmation_code,
      attachments: activity.attachments,
    })),
  }));
}
