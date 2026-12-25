import {
  itineraryActivityTiming,
  ticketFieldsFor,
  ticketDetailsForDate,
  type Ticket,
  type TicketField,
  type TicketFields,
  type TicketKind,
} from '@travel-budget/contracts';

/**
 * 從活動標題/備註猜航班號：兩碼 IATA 前綴（至少含一個字母）＋ 1–4 位數字，
 * 容忍空格與連字號（"BR182" / "br-182" / "BR 182"）。猜不到回 null。
 */
export function parseFlightNo(text: string): { airline: string; flightNo: string } | null {
  const m = text
    .toUpperCase()
    .match(/(?:^|[^A-Z0-9])([A-Z][A-Z0-9]|[0-9][A-Z])\s?-?\s?(\d{1,4})(?![0-9])/);
  if (!m) return null;
  return { airline: m[1], flightNo: `${m[1]}${m[2]}` };
}

/**
 * 從活動標題/備註猜出發/抵達機場：一組大寫 IATA 三碼、中間夾方向記號
 * （箭頭 / 連字號 / 斜線 / ✈ / "to" / 往至到飛去）。例："TPE→NRT"、"TPE - NRT"、"TPE to NRT"。
 * 機場代碼慣以大寫書寫，故**只認大寫**以免把 "the-end" 這類小寫字誤判成代碼。
 * 不驗證目錄（純函式）；猜錯或不在目錄由對話框的機場選擇器呈現/改掉。猜不到回 null。
 */
export function parseAirports(text: string): { from: string; to: string } | null {
  const m = text.match(
    /\b([A-Z]{3})\s*(?:→|➡|⇒|⟶|►|»|-|–|—|~|\/|✈️?|to|TO|往|至|到|飛|去)\s*([A-Z]{3})\b/
  );
  if (!m) return null;
  return { from: m[1], to: m[2] };
}

export type TicketPoint = {
  label: string;
  time?: string;
  date?: string;
  terminal?: string;
  original?: string;
  estimated?: boolean;
};

export type TicketCardText = (key: string, values?: Record<string, string | number>) => string;

function publishedDuration(value: string | undefined, t: TicketCardText) {
  if (!value) return '';
  const minutes = Number(value);
  return minutes < 60
    ? t('minutes', { minutes })
    : t('duration', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

function flightPoint(
  label: string,
  date?: string,
  time?: string,
  terminal?: string,
  estimate?: string
): TicketPoint {
  if (!estimate) return { label, date, time, terminal };
  const nextDate = estimate.slice(0, 10);
  const nextTime = estimate.slice(11);
  const changed = nextTime !== time || (!!date && date !== nextDate);
  return {
    label,
    terminal,
    time: nextTime,
    date: nextDate,
    estimated: true,
    original:
      time && changed ? [date !== nextDate && date, time].filter(Boolean).join(' ') : undefined,
  };
}

export function ticketCodeKey(ticket: Ticket) {
  const kind =
    ticket.ticketDetails?.kind ?? (ticket.type === 'accommodation' ? 'hotel' : undefined);
  switch (kind) {
    case 'hotel':
      return 'hotelCode';
    case 'car':
      return 'carCode';
    case 'rail':
      return 'railCode';
    case 'attraction':
      return 'redemptionCode';
    case 'restaurant':
      return 'restaurantCode';
    default:
      return 'code';
  }
}

export function ticketCard(ticket: Ticket, t: TicketCardText) {
  const { title, type, date, ticketDetails: details } = ticket;
  const route = parseAirports(title);
  const number = parseFlightNo(title)?.flightNo;
  const kind: TicketKind | 'other' =
    details?.kind ??
    (type === 'accommodation'
      ? 'hotel'
      : type === 'flight' || (type === 'other' && route && number)
        ? 'flight'
        : 'other');
  const start = date ?? undefined;
  const offset = ticket.endDayOffset;
  const end =
    itineraryActivityTiming({
      startDate: date,
      dayNumber: 1,
      time: ticket.time,
      endTime: ticket.endTime ?? null,
      endDayOffset: offset,
    }).endDate ?? undefined;
  const { fields, sources } = ticketDetailsForDate(ticket);
  const used = new Set<TicketField>();
  function take(name: TicketField) {
    used.add(name);
    return fields[name];
  }
  let heading = title;
  let owner = '';
  let badge = '';
  let warning = false;
  let middle = '';
  let hasFrom = false;
  let hasTo = false;
  let left: TicketPoint | undefined;
  let right: TicketPoint | undefined;
  let reservation: { label: string; value: string } | undefined;
  const time = ticket.time ?? undefined;
  const finish = ticket.endTime ?? undefined;
  const schedule = [time, [end && end !== date && end, finish].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(' → ');
  let headerTime = kind === 'other' ? schedule : '';
  if (kind === 'flight') {
    const inferred =
      (fields.from && fields.from !== route?.from) ||
      (fields.to && fields.to !== route?.to) ||
      (fields.flightNumber && number && fields.flightNumber !== number)
        ? null
        : route;
    const from = take('from') ?? inferred?.from;
    const to = take('to') ?? inferred?.to;
    hasFrom = !!from;
    hasTo = !!to;
    const code = take('flightNumber') ?? (type === 'flight' || route ? number : undefined);
    owner = [take('airline'), code].filter(Boolean).join(' · ');
    if (fields.fromCity && fields.toCity) heading = take('fromCity') + ' → ' + take('toCity');
    else if (from && to) heading = from + ' → ' + to;
    const status = take('status');
    if (status) badge = t('status_' + status);
    warning = status === 'delayed' || status === 'cancelled';
    const estimatedDeparture = take('estimatedDeparture');
    const estimatedArrival = take('estimatedArrival');
    left = flightPoint(
      from ?? t('takeoff'),
      start,
      time ?? take('departure'),
      take('fromTerminal'),
      status !== 'cancelled' ? estimatedDeparture : undefined
    );
    right = flightPoint(
      to ?? t('landing'),
      end,
      finish ?? take('arrival'),
      take('toTerminal'),
      status !== 'cancelled' ? estimatedArrival : undefined
    );
    // Compare clocks only at the same departure airport on the same date.
    const scheduled = time ?? fields.departure;
    if (status === 'delayed' && scheduled && start && estimatedDeparture?.slice(0, 10) === start) {
      const minutes =
        (Date.parse(estimatedDeparture + 'Z') - Date.parse(start + 'T' + scheduled + 'Z')) / 60000;
      if (minutes > 0) badge = t('delayMinutes', { minutes });
    }
    middle = publishedDuration(take('durationMinutes'), t);
  } else if (kind === 'rail') {
    owner = [take('railOperator'), take('trainNumber')].filter(Boolean).join(' · ');
    heading = take('railLine') ?? title;
    const from = take('fromStation');
    const to = take('toStation');
    hasFrom = !!from;
    hasTo = !!to;
    left = { label: from ?? t('boardAt'), time: time ?? take('railDeparture'), date: start };
    right = { label: to ?? t('alightAt'), time: finish ?? take('railArrival'), date: end };
    middle = publishedDuration(take('journeyMinutes'), t);
  } else if (kind === 'attraction' || kind === 'restaurant') {
    const dining = kind === 'restaurant';
    heading = take(dining ? 'restaurantName' : 'attractionName') ?? title;
    const count = take(dining ? 'partySize' : 'ticketCount');
    if (count) badge = t(dining ? 'diners' : 'admissions', { count: Number(count) });
    const slot = dining ? 'reservationTime' : 'entrySlot';
    const booked = take(slot);
    if (booked) {
      reservation = { label: t('field_' + slot), value: booked };
      if (schedule && schedule !== booked) headerTime = t('activity') + ' ' + schedule;
    } else if (schedule) {
      reservation = { label: t('activityTime'), value: schedule };
    }
  } else if (kind === 'hotel') {
    heading = take('hotelName') ?? title;
    if (start && end && offset && offset > 0) middle = t('nights', { count: offset });
    left = { label: t('checkIn'), time, date: start };
    right = { label: t('checkOut'), time: finish, date: end };
  } else if (kind === 'car') {
    owner = take('company') ?? '';
    if (start && end && offset && offset > 0 && time && time === finish)
      middle = t('days', { count: offset });
    if (fields.pickup && fields.dropoff) {
      if (fields.pickup !== fields.dropoff) {
        heading = take('pickup') + ' → ' + take('dropoff');
        badge = t('oneWay');
      } else {
        heading = fields.pickup;
        used.add('pickup');
        used.add('dropoff');
      }
    }
    left = { label: t('pickUpAt'), time, date: start };
    right = { label: t('dropOffAt'), time: finish, date: end };
  }
  const facts: { label: string; value: string }[] = [];
  if (kind !== 'other') {
    for (const name of ticketFieldsFor(kind)) {
      const value = fields[name];
      if (!value || used.has(name)) continue;
      if (
        (['departure', 'railDeparture'].includes(name) && time === value) ||
        (['arrival', 'railArrival'].includes(name) && finish === value)
      )
        continue;
      facts.push({ label: t('field_' + name), value });
    }
  }
  if (ticket.locationName && !fields.address && ticket.locationName !== heading)
    facts.push({ label: t('location'), value: ticket.locationName });
  if (
    heading !== title &&
    ![owner, heading, owner + ' ' + heading].includes(title) &&
    !(kind === 'flight' && codeAndRouteOnly(title, number, route, fields))
  ) {
    facts.push({ label: t('activity'), value: title });
  }
  if (heading === owner) owner = '';
  const transport = kind === 'flight' || kind === 'rail';
  const visible = (point?: TicketPoint) =>
    point &&
    !!(point.time || point.terminal || (point.date && (!transport || point.date !== date)));
  if (!visible(left) && !hasFrom) left = undefined;
  if (!visible(right) && !hasTo) right = undefined;
  const duration = kind === 'rail' ? 'journeyMinutes' : 'durationMinutes';
  if (middle && !(left && right) && fields[duration])
    facts.unshift({ label: t('field_' + duration), value: fields[duration] });
  // A more recent lookup of e.g. a belt number does not refresh the flight status.
  const checkedAt = (sources.find((source) => source.fields.includes('status')) ?? sources[0])
    ?.checkedAt;
  return {
    kind,
    heading,
    owner,
    badge,
    warning,
    middle,
    facts,
    sources,
    checkedAt,
    left,
    right,
    reservation,
    headerTime,
  };
}

function codeAndRouteOnly(
  title: string,
  number: string | undefined,
  route: ReturnType<typeof parseAirports>,
  fields: TicketFields
) {
  return (
    !!number &&
    !!route &&
    (!fields.flightNumber || fields.flightNumber === number) &&
    (!fields.from || fields.from === route.from) &&
    (!fields.to || fields.to === route.to) &&
    title.toUpperCase().replace(/[^A-Z0-9]/g, '') === number + route.from + route.to
  );
}
