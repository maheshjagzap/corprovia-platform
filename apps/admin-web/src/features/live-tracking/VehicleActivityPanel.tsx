import { useState } from 'react'
import {
  X, Crosshair, ExternalLink, MapPin, Clock, Navigation,
  Bus, Car, Activity, History, ShieldAlert,
} from 'lucide-react'
import type { Stop } from '@/lib/types'
import { formatDateTimeInZone, formatTimeInZone } from '@/lib/time'
import LoadingSpinner from '@/components/ui/LoadingSpinner'
import { formatDistanceToNow } from 'date-fns'
import {
  FRESHNESS_META,
  type FleetVehicleRecord,
  type GpsHistoryRow,
  type LiveTripEventRow,
  type StationaryStopEvent,
} from './types'
import { formatDurationSeconds } from './stopDetection'

interface Props {
  vehicle: FleetVehicleRecord
  timeZone: string
  canViewDriverContact: boolean
  canViewTrips: boolean
  routeStops: Stop[]
  stationaryEvents: StationaryStopEvent[]
  tripEvents: LiveTripEventRow[]
  gpsHistory: GpsHistoryRow[]
  detailLoading: boolean
  showTrail: boolean
  onToggleTrail: () => void
  onFocusMap: (lat: number, lng: number, zoom?: number) => void
  onOpenTrip: (tripId: string) => void
  onClose: () => void
}

type PanelTab = 'overview' | 'stops' | 'events' | 'history'

export default function VehicleActivityPanel({
  vehicle,
  timeZone,
  canViewDriverContact,
  canViewTrips,
  routeStops,
  stationaryEvents,
  tripEvents,
  gpsHistory,
  detailLoading,
  showTrail,
  onToggleTrail,
  onFocusMap,
  onOpenTrip,
  onClose,
}: Props) {
  const [tab, setTab] = useState<PanelTab>('overview')
  const meta = FRESHNESS_META[vehicle.freshness]

  return (
    <div className="bg-white border-t border-gray-200 shrink-0 max-h-[420px] flex flex-col">
      {/* Header */}
      <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between border-b border-gray-100 gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
            style={{ backgroundColor: meta.color }}
          >
            {vehicle.vehicle_type === 'bus' ? <Bus size={20} /> : <Car size={20} />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-bold text-gray-900 font-mono">{vehicle.registration}</p>
              {vehicle.fleet_number && (
                <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 font-medium">
                  {vehicle.fleet_number}
                </span>
              )}
              <span className="text-xs capitalize text-gray-500">
                {vehicle.vehicle_type}{vehicle.capacity != null ? ` · ${vehicle.capacity} seats` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap mt-0.5">
              <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${meta.bgClass}`}>
                {meta.label}
              </span>
              <span className="text-xs text-gray-600 font-medium">{vehicle.activity_label}</span>
              {vehicle.is_backfilled && (
                <span className="badge-warning text-[11px]">Buffered / last known — never live</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {vehicle.latitude != null && vehicle.longitude != null && (
            <button
              onClick={() => onFocusMap(vehicle.latitude!, vehicle.longitude!, 15)}
              className="btn-secondary py-1 px-2.5 text-xs"
            >
              <Crosshair size={13} /> Focus
            </button>
          )}
          <button
            onClick={onToggleTrail}
            className={`py-1 px-2.5 text-xs rounded-lg border font-medium transition flex items-center gap-1 ${
              showTrail
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
            }`}
          >
            <History size={13} /> {showTrail ? 'Hide Trail' : 'Show Trail'}
          </button>
          {canViewTrips && vehicle.trip_id && (
            <button
              onClick={() => onOpenTrip(vehicle.trip_id!)}
              className="btn-secondary py-1 px-2.5 text-xs"
            >
              <ExternalLink size={13} /> Open Trip
            </button>
          )}
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100"
            aria-label="Close vehicle activity panel"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-4 sm:px-6 border-b border-gray-100 flex gap-4 text-xs font-medium shrink-0 overflow-x-auto">
        {([
          { id: 'overview', label: 'Telemetry & Trip' },
          { id: 'stops', label: `Stops & Stationary (${routeStops.length} planned · ${stationaryEvents.length} confirmed)` },
          { id: 'events', label: `Trip Events (${tripEvents.length})` },
          { id: 'history', label: `GPS History (${gpsHistory.length})` },
        ] as const).map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`py-2.5 border-b-2 whitespace-nowrap transition-colors ${
              tab === t.id
                ? 'border-brand-600 text-brand-600'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-3">
        {detailLoading && tab !== 'overview' ? (
          <div className="flex justify-center py-6"><LoadingSpinner size="sm" /></div>
        ) : null}

        {tab === 'overview' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            {/* Driver */}
            <div className="p-3 bg-gray-50 rounded-lg space-y-1">
              <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px]">Driver &amp; Contact</p>
              {vehicle.driver_name ? (
                <>
                  <p className="text-sm font-semibold text-gray-900">{vehicle.driver_name}</p>
                  {canViewDriverContact ? (
                    <p className="text-gray-600">{vehicle.driver_phone ?? 'No phone on record'}</p>
                  ) : (
                    <p className="text-gray-400 inline-flex items-center gap-1">
                      <ShieldAlert size={11} /> Contact restricted
                    </p>
                  )}
                </>
              ) : (
                <p className="text-gray-400">No driver assigned</p>
              )}
            </div>

            {/* Route & Trip */}
            <div className="p-3 bg-gray-50 rounded-lg space-y-1">
              <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] flex items-center gap-1">
                <Navigation size={11} /> Route &amp; Trip
              </p>
              {vehicle.trip_id ? (
                <>
                  <p className="text-sm font-semibold text-gray-900">
                    {vehicle.route_name ?? 'Assigned trip'}
                    {vehicle.route_code ? ` [${vehicle.route_code}]` : ''}
                  </p>
                  <p className="text-gray-600 capitalize">
                    Status: {vehicle.trip_status?.replace(/_/g, ' ') ?? '—'}
                    {vehicle.is_delayed ? ' (Delayed)' : ''}
                  </p>
                  <p className="text-gray-500">
                    Sched: {formatTimeInZone(vehicle.scheduled_departure_at, timeZone)} → {formatTimeInZone(vehicle.scheduled_arrival_at, timeZone)}
                  </p>
                  <p className="text-gray-700">
                    Actual: {formatTimeInZone(vehicle.actual_departure_at, timeZone)} → {formatTimeInZone(vehicle.actual_arrival_at, timeZone)}
                  </p>
                </>
              ) : (
                <p className="text-gray-400">No active trip assigned</p>
              )}
            </div>

            {/* GPS Coordinates & Movement */}
            <div className="p-3 bg-gray-50 rounded-lg space-y-1">
              <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] flex items-center gap-1">
                <MapPin size={11} /> Position &amp; Movement
              </p>
              {vehicle.latitude != null && vehicle.longitude != null ? (
                <>
                  <p className="text-sm font-mono font-semibold text-gray-900">
                    {vehicle.latitude.toFixed(5)}, {vehicle.longitude.toFixed(5)}
                  </p>
                  <p className="text-gray-600">
                    Speed: {vehicle.speed_kmh != null ? `${vehicle.speed_kmh} km/h` : '—'}
                    {' · '}
                    Heading: {vehicle.heading_degrees != null ? `${Math.round(vehicle.heading_degrees)}°` : '—'}
                  </p>
                  <p className="text-gray-600 flex items-center gap-1">
                    <Activity size={11} />
                    {vehicle.is_stopped
                      ? `Stopped (${vehicle.current_stop_label ?? 'Confirmed stop'})`
                      : vehicle.speed_kmh != null && vehicle.speed_kmh > 2
                      ? 'Moving'
                      : 'Stationary / Low speed'}
                  </p>
                </>
              ) : (
                <p className="text-gray-400">No coordinates received</p>
              )}
            </div>

            {/* Freshness, Timestamps & Accuracy */}
            <div className="p-3 bg-gray-50 rounded-lg space-y-1">
              <p className="font-semibold text-gray-500 uppercase tracking-wider text-[11px] flex items-center gap-1">
                <Clock size={11} /> GPS Timing &amp; Accuracy
              </p>
              {vehicle.captured_at ? (
                <>
                  <p className="text-gray-800">
                    Captured: <strong>{formatDateTimeInZone(vehicle.captured_at, timeZone)}</strong>
                  </p>
                  <p className="text-gray-600">
                    Received: {formatDateTimeInZone(vehicle.received_at, timeZone)}
                  </p>
                  <p className="text-gray-500">
                    Age: {formatDistanceToNow(new Date(vehicle.captured_at), { addSuffix: true })}
                    {vehicle.accuracy_meters != null ? ` · ±${Math.round(vehicle.accuracy_meters)}m` : ''}
                  </p>
                </>
              ) : (
                <p className="text-gray-400">No GPS update timestamp</p>
              )}
            </div>
          </div>
        )}

        {tab === 'stops' && !detailLoading && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            {/* Confirmed stationary events */}
            <div>
              <p className="font-semibold text-gray-600 uppercase tracking-wider mb-2">
                Confirmed Stationary Events ({stationaryEvents.length})
              </p>
              {stationaryEvents.length === 0 ? (
                <p className="text-gray-400 py-3">
                  No confirmed stops meeting the company stationary-duration &amp; accuracy thresholds.
                </p>
              ) : (
                <div className="space-y-2">
                  {stationaryEvents.map(ev => (
                    <div key={ev.id} className="p-2.5 border border-gray-100 rounded-lg bg-gray-50 flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-gray-900">{ev.label}</span>
                          <span className={ev.classification === 'planned_stop' ? 'badge-info' : 'badge-warning'}>
                            {ev.classification === 'planned_stop' ? 'Planned stop' : 'Detected stop'}
                          </span>
                          {ev.isOngoing && <span className="badge-active">Ongoing</span>}
                        </div>
                        <p className="text-gray-600">
                          Arr: {formatDateTimeInZone(ev.arrivalAt, timeZone)}
                          {' · '}
                          Dep: {ev.departureAt ? formatDateTimeInZone(ev.departureAt, timeZone) : 'Still stopped'}
                        </p>
                        <p className="text-gray-500">
                          Duration: <strong>{formatDurationSeconds(ev.durationSeconds)}</strong>
                          {' · '}
                          <span className="font-mono">{ev.latitude.toFixed(4)}, {ev.longitude.toFixed(4)}</span>
                        </p>
                      </div>
                      <button
                        onClick={() => onFocusMap(ev.latitude, ev.longitude, 16)}
                        className="btn-secondary py-1 px-2 text-[11px] shrink-0"
                        title="Show stop location on map"
                      >
                        <MapPin size={11} /> Map
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Planned route stops */}
            <div>
              <p className="font-semibold text-gray-600 uppercase tracking-wider mb-2">
                Planned Route Stops ({routeStops.length})
              </p>
              {routeStops.length === 0 ? (
                <p className="text-gray-400 py-3">No planned stops configured for this vehicle's current route.</p>
              ) : (
                <div className="space-y-1.5">
                  {routeStops.map(s => (
                    <div key={s.id} className="p-2 border border-gray-100 rounded-lg flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0 text-[11px]">
                          {s.sequence_order}
                        </span>
                        <div className="min-w-0">
                          <p className="font-medium text-gray-800 truncate">{s.name}</p>
                          {s.address && <p className="text-gray-400 truncate">{s.address}</p>}
                        </div>
                      </div>
                      {s.latitude != null && s.longitude != null && (
                        <button
                          onClick={() => onFocusMap(Number(s.latitude), Number(s.longitude), 16)}
                          className="btn-secondary py-1 px-2 text-[11px] shrink-0"
                        >
                          <MapPin size={11} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'events' && !detailLoading && (
          tripEvents.length === 0 ? (
            <p className="text-xs text-gray-400 py-4">No trip events recorded for the current trip.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {tripEvents.map(ev => (
                <div key={ev.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                  <div>
                    <p className="font-semibold text-gray-900 capitalize">{ev.event_type.replace(/_/g, ' ')}</p>
                    <p className="text-gray-500 capitalize">Source: {ev.event_source.replace(/_/g, ' ')}</p>
                    {ev.notes && <p className="text-gray-600 italic mt-0.5">"{ev.notes}"</p>}
                  </div>
                  <div className="text-right text-gray-500 shrink-0">
                    <p>{formatDateTimeInZone(ev.occurred_at, timeZone)}</p>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'history' && !detailLoading && (
          gpsHistory.length === 0 ? (
            <p className="text-xs text-gray-400 py-4">No historical GPS points recorded for this vehicle.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-gray-400 border-b border-gray-100">
                  <tr>
                    <th className="text-left py-1.5 pr-3">Captured ({timeZone})</th>
                    <th className="text-left py-1.5 pr-3">Received</th>
                    <th className="text-left py-1.5 pr-3">Coordinates</th>
                    <th className="text-left py-1.5 pr-3">Speed</th>
                    <th className="text-left py-1.5 pr-3">Accuracy</th>
                    <th className="text-left py-1.5">Type</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {gpsHistory.map(p => (
                    <tr key={p.id} className="hover:bg-gray-50">
                      <td className="py-1.5 pr-3 text-gray-700">{formatDateTimeInZone(p.captured_at, timeZone)}</td>
                      <td className="py-1.5 pr-3 text-gray-500">{formatTimeInZone(p.received_at, timeZone)}</td>
                      <td className="py-1.5 pr-3 font-mono text-gray-700">
                        {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}
                      </td>
                      <td className="py-1.5 pr-3 text-gray-600">{p.speed_kmh != null ? `${p.speed_kmh} km/h` : '—'}</td>
                      <td className="py-1.5 pr-3 text-gray-500">{p.accuracy_meters != null ? `±${Math.round(p.accuracy_meters)}m` : '—'}</td>
                      <td className="py-1.5">
                        {p.is_backfilled ? <span className="badge-warning">Buffered</span> : <span className="badge-active">Live</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </div>
  )
}
