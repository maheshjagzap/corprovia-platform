import type { GpsFreshnessState } from '@/lib/types'
import { FRESHNESS_META, type FleetVehicleRecord } from './types'

export function escapeHtml(value: string | null | undefined): string {
  if (!value) return ''
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function busSvg(fill: string): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="3" width="16" height="15" rx="3" fill="${fill}" stroke="#ffffff" stroke-width="1.6"/>
      <rect x="6.5" y="5.5" width="11" height="5.5" rx="1" fill="#ffffff" fill-opacity="0.92"/>
      <circle cx="8" cy="14.5" r="1.2" fill="#ffffff"/>
      <circle cx="16" cy="14.5" r="1.2" fill="#ffffff"/>
      <path d="M7 18v2M17 18v2" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `
}

function cabSvg(fill: string): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12l2.2-5.2A2 2 0 0 1 9.05 5.5h5.9a2 2 0 0 1 1.85 1.3L19 12v5.5a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5V16H9v1.5A1.5 1.5 0 0 1 7.5 19h-1A1.5 1.5 0 0 1 5 17.5V12z" fill="${fill}" stroke="#ffffff" stroke-width="1.5"/>
      <path d="M7.8 11l1.2-3.2h6l1.2 3.2H7.8z" fill="#ffffff" fill-opacity="0.92"/>
      <circle cx="8" cy="13.5" r="1" fill="#ffffff"/>
      <circle cx="16" cy="13.5" r="1" fill="#ffffff"/>
    </svg>
  `
}

/**
 * Generates an accessible, recognizable Bus/Cab Leaflet divIcon HTML reflecting
 * vehicle type, GPS freshness state, optional heading arrow, and selection ring.
 */
export function buildVehicleMarkerHtml(
  vehicle: FleetVehicleRecord,
  isSelected: boolean,
): string {
  const meta = FRESHNESS_META[vehicle.freshness]
  const color = meta.color
  const isStale = vehicle.freshness === 'stale' || vehicle.is_backfilled
  const isLive = vehicle.freshness === 'live'
  const showHeading =
    vehicle.heading_degrees != null &&
    !isStale &&
    vehicle.freshness !== 'unavailable' &&
    (vehicle.speed_kmh == null || vehicle.speed_kmh > 2)

  const iconSvg = vehicle.vehicle_type === 'bus' ? busSvg(color) : cabSvg(color)
  const borderStyle = isStale ? '2px dashed #ffffff' : '2.5px solid #ffffff'
  const ringShadow = isSelected
    ? '0 0 0 4px rgba(37,99,235,0.45), 0 4px 12px rgba(0,0,0,0.32)'
    : '0 3px 8px rgba(0,0,0,0.28)'
  const opacity = isStale ? '0.82' : '1'

  const headingIndicator = showHeading
    ? `<div style="position:absolute;inset:-6px;transform:rotate(${vehicle.heading_degrees}deg);pointer-events:none;">
         <div style="width:0;height:0;margin:0 auto;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid ${color};filter:drop-shadow(0 1px 1px rgba(0,0,0,0.35));"></div>
       </div>`
    : ''

  const livePulse = isLive
    ? `<span style="position:absolute;top:-2px;right:-2px;width:10px;height:10px;border-radius:9999px;background:#22c55e;border:2px solid #ffffff;"></span>`
    : ''

  return `
    <div style="position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;opacity:${opacity};">
      ${headingIndicator}
      <div style="width:34px;height:34px;border-radius:10px;background:${color};border:${borderStyle};box-shadow:${ringShadow};display:flex;align-items:center;justify-content:center;">
        ${iconSvg}
      </div>
      ${livePulse}
    </div>
  `
}

export function buildVehiclePopupHtml(
  vehicle: FleetVehicleRecord,
  canViewDriverContact: boolean,
): string {
  const meta = FRESHNESS_META[vehicle.freshness]
  const reg = escapeHtml(vehicle.registration)
  const fleet = vehicle.fleet_number ? ` <span style="color:#6b7280;font-weight:500;">(${escapeHtml(vehicle.fleet_number)})</span>` : ''
  const driver = vehicle.driver_name
    ? `${escapeHtml(vehicle.driver_name)}${canViewDriverContact && vehicle.driver_phone ? ` · ${escapeHtml(vehicle.driver_phone)}` : ''}`
    : 'Not assigned'
  const route = vehicle.route_name ? escapeHtml(vehicle.route_name) : 'No active route'
  const tripStatus = vehicle.trip_status ? escapeHtml(vehicle.trip_status.replace(/_/g, ' ')) : 'Idle'

  return `
    <div style="min-width:190px;font-family:system-ui,sans-serif;font-size:12px;line-height:1.45;color:#111827;">
      <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${reg}${fleet}</div>
      <div style="margin-bottom:4px;">
        <span style="display:inline-block;padding:1px 6px;border-radius:9999px;font-size:11px;font-weight:600;background:${meta.color}20;color:${meta.color};">
          ${escapeHtml(meta.label)}
        </span>
      </div>
      <div><strong>Driver:</strong> ${driver}</div>
      <div><strong>Route:</strong> ${route}</div>
      <div><strong>Trip:</strong> <span style="text-transform:capitalize;">${tripStatus}</span></div>
    </div>
  `
}
