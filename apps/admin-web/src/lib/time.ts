/**
 * Timezone-aware formatting and date-window helpers using the company's IANA timezone.
 */

export function safeTimeZone(tz?: string | null): string {
  if (!tz) return 'UTC'
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

/** Returns YYYY-MM-DD for a given Date in the target IANA timezone. */
export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const tz = safeTimeZone(timeZone)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const y = parts.find(p => p.type === 'year')?.value ?? '2026'
  const m = parts.find(p => p.type === 'month')?.value ?? '01'
  const d = parts.find(p => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

/** Computes the UTC ISO [start, end] window corresponding to a YYYY-MM-DD calendar day in `timeZone`. */
export function dayRangeUtcInTimeZone(dateStr: string, timeZone: string): { startIso: string; endIso: string } {
  const tz = safeTimeZone(timeZone)
  const [y, m, d] = dateStr.split('-').map(Number)
  // Estimate midnight UTC for that date, then measure offset in target timezone
  const approxUtc = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0))
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(approxUtc)

  const getNum = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0)
  const tzAsUtc = Date.UTC(getNum('year'), getNum('month') - 1, getNum('day'), getNum('hour') % 24, getNum('minute'), getNum('second'))
  const offsetMs = tzAsUtc - approxUtc.getTime()

  const startMs = Date.UTC(y, (m || 1) - 1, d || 1, 0, 0, 0, 0) - offsetMs
  const endMs = Date.UTC(y, (m || 1) - 1, d || 1, 23, 59, 59, 999) - offsetMs
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  }
}

export function formatTimeInZone(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleTimeString('en-GB', {
      timeZone: safeTimeZone(timeZone),
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return '—'
  }
}

export function formatDateTimeInZone(iso: string | null | undefined, timeZone?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-GB', {
      timeZone: safeTimeZone(timeZone),
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return '—'
  }
}

/** Converts an ISO timestamp into a local `YYYY-MM-DDTHH:mm` value for `<input type="datetime-local">`. */
export function toDateTimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Converts a `<input type="datetime-local">` value into a UTC ISO string. */
export function fromDateTimeLocalValue(value: string): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
