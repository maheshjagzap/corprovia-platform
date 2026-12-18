export interface PoolableRequest {
  id: string
  employee_id: string
  employee_name: string
  pickup_latitude: number | null
  pickup_longitude: number | null
  pickup_address: string | null
  destination_latitude: number | null
  destination_longitude: number | null
  destination_address: string | null
  requested_departure_at: string
  latest_arrival_at: string | null
  passenger_count: number
  shared_ride_preference: string
  max_detour_minutes: number | null
  status: string
}

export interface EligibleCab {
  id: string
  registration: string
  capacity: number
}

export interface PickupSequenceStop {
  order: number
  request_id: string
  employee_id: string
  employee_name: string
  pickup_address: string | null
  pickup_latitude: number | null
  pickup_longitude: number | null
  passenger_count: number
}

export interface ProposedPoolGroup {
  request_ids: string[]
  proposed_vehicle_id: string
  vehicle_registration: string
  vehicle_capacity: number
  total_passengers: number
  estimated_detour_minutes: number
  estimated_arrival_at: string
  proposed_pickup_sequence: PickupSequenceStop[]
  matching_explanation: {
    summary: string
    pickup_spread_km: number
    destination_spread_km: number
    direction_angle_deg: number | null
    time_window_minutes: number
    max_allowed_detour_minutes: number
    capacity_used: string
    reasons: string[]
  }
}

const EARTH_RADIUS_KM = 6371

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function bearingDegrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const toDeg = (r: number) => (r * 180) / Math.PI
  const dLng = toRad(lng2 - lng1)
  const y = Math.sin(dLng) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

export function angleDiffDegrees(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360
  return diff > 180 ? 360 - diff : diff
}

export function isShareablePreference(pref: string): boolean {
  return pref === 'any' || pref === 'prefer_shared'
}

function sameTextArea(a: string | null, b: string | null): boolean {
  if (!a || !b) return false
  const na = a.trim().toLowerCase()
  const nb = b.trim().toLowerCase()
  return na.length >= 3 && (na === nb || na.includes(nb) || nb.includes(na))
}

/**
 * Computes compatible shared-cab proposals without ever combining incompatible
 * sharing preferences, exceeding cab capacity, or violating detour/time limits.
 */
export function buildPoolingProposals(
  requests: PoolableRequest[],
  cabs: EligibleCab[],
): ProposedPoolGroup[] {
  const eligibleCabs = [...cabs]
    .filter(c => c.capacity >= 2)
    .sort((a, b) => a.capacity - b.capacity)
  if (eligibleCabs.length === 0) return []

  const maxCabCapacity = eligibleCabs[eligibleCabs.length - 1].capacity
  const candidates = requests
    .filter(r => r.status === 'pending' && isShareablePreference(r.shared_ride_preference))
    .sort((a, b) => Date.parse(a.requested_departure_at) - Date.parse(b.requested_departure_at))

  const usedIds = new Set<string>()
  const proposals: ProposedPoolGroup[] = []

  const MAX_TIME_DIFF_MIN = 20
  const MAX_PICKUP_SPREAD_KM = 4.5
  const MAX_DEST_SPREAD_KM = 4.5
  const MAX_DIRECTION_DIFF_DEG = 45

  for (let i = 0; i < candidates.length; i++) {
    const seed = candidates[i]
    if (usedIds.has(seed.id)) continue
    if (seed.passenger_count > maxCabCapacity) continue

    const group: PoolableRequest[] = [seed]
    let totalPassengers = seed.passenger_count
    let minDetourBudget = seed.max_detour_minutes ?? 20

    for (let j = i + 1; j < candidates.length; j++) {
      const cand = candidates[j]
      if (usedIds.has(cand.id)) continue
      if (totalPassengers + cand.passenger_count > maxCabCapacity) continue

      // 1. Time compatibility against every member of group
      const candDepMs = Date.parse(cand.requested_departure_at)
      const timeCompatible = group.every(
        g => Math.abs(candDepMs - Date.parse(g.requested_departure_at)) <= MAX_TIME_DIFF_MIN * 60_000,
      )
      if (!timeCompatible) continue

      // 2. Pickup proximity
      const hasPickupCoords =
        seed.pickup_latitude != null &&
        seed.pickup_longitude != null &&
        cand.pickup_latitude != null &&
        cand.pickup_longitude != null
      const pickupDistKm = hasPickupCoords
        ? haversineKm(seed.pickup_latitude!, seed.pickup_longitude!, cand.pickup_latitude!, cand.pickup_longitude!)
        : null

      if (pickupDistKm != null) {
        if (pickupDistKm > MAX_PICKUP_SPREAD_KM) continue
      } else if (!sameTextArea(seed.pickup_address, cand.pickup_address)) {
        continue
      }

      // 3. Destination similarity or route direction alignment
      const hasDestCoords =
        seed.destination_latitude != null &&
        seed.destination_longitude != null &&
        cand.destination_latitude != null &&
        cand.destination_longitude != null

      let destDistKm: number | null = null
      let dirAngle: number | null = null
      if (hasDestCoords) {
        destDistKm = haversineKm(
          seed.destination_latitude!,
          seed.destination_longitude!,
          cand.destination_latitude!,
          cand.destination_longitude!,
        )
        if (hasPickupCoords) {
          const b1 = bearingDegrees(
            seed.pickup_latitude!,
            seed.pickup_longitude!,
            seed.destination_latitude!,
            seed.destination_longitude!,
          )
          const b2 = bearingDegrees(
            cand.pickup_latitude!,
            cand.pickup_longitude!,
            cand.destination_latitude!,
            cand.destination_longitude!,
          )
          dirAngle = angleDiffDegrees(b1, b2)
        }
        const destOk = destDistKm <= MAX_DEST_SPREAD_KM || (dirAngle != null && dirAngle <= MAX_DIRECTION_DIFF_DEG)
        if (!destOk) continue
      } else if (!sameTextArea(seed.destination_address, cand.destination_address)) {
        continue
      }

      // 4. Detour constraint check
      const nextDetourBudget = Math.min(minDetourBudget, cand.max_detour_minutes ?? 20)
      const estDetourMin = Math.round(((pickupDistKm ?? 1.2) / 25) * 60 + group.length * 3)
      if (estDetourMin > nextDetourBudget) continue

      group.push(cand)
      totalPassengers += cand.passenger_count
      minDetourBudget = nextDetourBudget
    }

    if (group.length < 2) continue

    // Pick smallest active cab that satisfies totalPassengers
    const suitableCab = eligibleCabs.find(c => c.capacity >= totalPassengers)
    if (!suitableCab) continue

    // Order pickup sequence by nearest neighbor starting from earliest requested departure
    const ordered: PoolableRequest[] = [group[0]]
    const remaining = group.slice(1)
    while (remaining.length > 0) {
      const last = ordered[ordered.length - 1]
      let bestIdx = 0
      if (last.pickup_latitude != null && last.pickup_longitude != null) {
        let bestDist = Infinity
        for (let k = 0; k < remaining.length; k++) {
          const r = remaining[k]
          if (r.pickup_latitude != null && r.pickup_longitude != null) {
            const d = haversineKm(last.pickup_latitude, last.pickup_longitude, r.pickup_latitude, r.pickup_longitude)
            if (d < bestDist) {
              bestDist = d
              bestIdx = k
            }
          }
        }
      }
      ordered.push(remaining.splice(bestIdx, 1)[0])
    }

    // Compute group metrics & explanation
    let maxPickupSpreadKm = 0
    let maxDestSpreadKm = 0
    let maxAngle: number | null = null

    for (let a = 0; a < ordered.length; a++) {
      for (let b = a + 1; b < ordered.length; b++) {
        const ra = ordered[a]
        const rb = ordered[b]
        if (ra.pickup_latitude != null && ra.pickup_longitude != null && rb.pickup_latitude != null && rb.pickup_longitude != null) {
          maxPickupSpreadKm = Math.max(
            maxPickupSpreadKm,
            haversineKm(ra.pickup_latitude, ra.pickup_longitude, rb.pickup_latitude, rb.pickup_longitude),
          )
        }
        if (ra.destination_latitude != null && ra.destination_longitude != null && rb.destination_latitude != null && rb.destination_longitude != null) {
          maxDestSpreadKm = Math.max(
            maxDestSpreadKm,
            haversineKm(ra.destination_latitude, ra.destination_longitude, rb.destination_latitude, rb.destination_longitude),
          )
          if (ra.pickup_latitude != null && ra.pickup_longitude != null && rb.pickup_latitude != null && rb.pickup_longitude != null) {
            const ang = angleDiffDegrees(
              bearingDegrees(ra.pickup_latitude, ra.pickup_longitude, ra.destination_latitude, ra.destination_longitude),
              bearingDegrees(rb.pickup_latitude, rb.pickup_longitude, rb.destination_latitude, rb.destination_longitude),
            )
            maxAngle = maxAngle == null ? ang : Math.max(maxAngle, ang)
          }
        }
      }
    }

    const depTimes = ordered.map(r => Date.parse(r.requested_departure_at))
    const earliestDepMs = Math.min(...depTimes)
    const latestDepMs = Math.max(...depTimes)
    const timeSpreadMin = Math.round((latestDepMs - earliestDepMs) / 60_000)

    // Estimate detour & arrival
    let pickupChainKm = 0
    for (let k = 1; k < ordered.length; k++) {
      const prev = ordered[k - 1]
      const cur = ordered[k]
      if (prev.pickup_latitude != null && prev.pickup_longitude != null && cur.pickup_latitude != null && cur.pickup_longitude != null) {
        pickupChainKm += haversineKm(prev.pickup_latitude, prev.pickup_longitude, cur.pickup_latitude, cur.pickup_longitude)
      } else {
        pickupChainKm += 1.0
      }
    }
    const estimatedDetourMinutes = Math.max(2, Math.round((pickupChainKm / 25) * 60 + (ordered.length - 1) * 2))
    if (estimatedDetourMinutes > minDetourBudget) continue

    const lastPickup = ordered[ordered.length - 1]
    const directKm =
      lastPickup.pickup_latitude != null &&
      lastPickup.pickup_longitude != null &&
      lastPickup.destination_latitude != null &&
      lastPickup.destination_longitude != null
        ? haversineKm(
            lastPickup.pickup_latitude,
            lastPickup.pickup_longitude,
            lastPickup.destination_latitude,
            lastPickup.destination_longitude,
          )
        : 10
    const estTravelMin = Math.max(15, Math.round((directKm / 28) * 60) + estimatedDetourMinutes)
    const estArrivalAt = new Date(earliestDepMs + estTravelMin * 60_000).toISOString()

    // Check latest_arrival_at constraints
    const arrivalAcceptable = ordered.every(
      r => !r.latest_arrival_at || Date.parse(estArrivalAt) <= Date.parse(r.latest_arrival_at),
    )
    if (!arrivalAcceptable) continue

    for (const r of ordered) usedIds.add(r.id)

    const pickupSpreadRounded = Math.round(maxPickupSpreadKm * 100) / 100
    const destSpreadRounded = Math.round(maxDestSpreadKm * 100) / 100
    const angleRounded = maxAngle != null ? Math.round(maxAngle) : null

    const reasons = [
      `${ordered.length} compatible ride requests (${totalPassengers} of ${suitableCab.capacity} cab seats used)`,
      `Pickup time window spread: ${timeSpreadMin} min (within ${MAX_TIME_DIFF_MIN} min limit)`,
      pickupSpreadRounded > 0
        ? `Pickup proximity spread: ${pickupSpreadRounded} km (within ${MAX_PICKUP_SPREAD_KM} km limit)`
        : 'Matching pickup area',
      destSpreadRounded > 0
        ? `Destination spread: ${destSpreadRounded} km${angleRounded != null ? `, corridor bearing diff ${angleRounded}°` : ''}`
        : 'Compatible destination corridor',
      `Estimated detour ${estimatedDetourMinutes} min (within ${minDetourBudget} min budget)`,
      'All riders allow shared cabs',
    ]

    proposals.push({
      request_ids: ordered.map(r => r.id),
      proposed_vehicle_id: suitableCab.id,
      vehicle_registration: suitableCab.registration,
      vehicle_capacity: suitableCab.capacity,
      total_passengers: totalPassengers,
      estimated_detour_minutes: estimatedDetourMinutes,
      estimated_arrival_at: estArrivalAt,
      proposed_pickup_sequence: ordered.map((r, idx) => ({
        order: idx + 1,
        request_id: r.id,
        employee_id: r.employee_id,
        employee_name: r.employee_name,
        pickup_address: r.pickup_address,
        pickup_latitude: r.pickup_latitude,
        pickup_longitude: r.pickup_longitude,
        passenger_count: r.passenger_count,
      })),
      matching_explanation: {
        summary: `Pool ${ordered.length} requests (${totalPassengers} pax) into ${suitableCab.registration} (${suitableCab.capacity} seats) · +${estimatedDetourMinutes}m est. detour`,
        pickup_spread_km: pickupSpreadRounded,
        destination_spread_km: destSpreadRounded,
        direction_angle_deg: angleRounded,
        time_window_minutes: timeSpreadMin,
        max_allowed_detour_minutes: minDetourBudget,
        capacity_used: `${totalPassengers}/${suitableCab.capacity}`,
        reasons,
      },
    })
  }

  return proposals
}
