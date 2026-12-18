import { supabase } from '@/lib/supabase'
import type { RouteWithDetails } from './types'

export type StopMutation =
  | {
      kind: 'add'
      payload: {
        name: string
        sequence_order: number
        latitude: number | null
        longitude: number | null
        address: string | null
        planned_arrival_offset_minutes: number | null
        planned_departure_offset_minutes: number | null
      }
    }
  | {
      kind: 'edit'
      stopId: string
      payload: {
        name: string
        sequence_order: number
        latitude: number | null
        longitude: number | null
        address: string | null
        planned_arrival_offset_minutes: number | null
        planned_departure_offset_minutes: number | null
      }
    }
  | {
      kind: 'delete'
      stopId: string
    }
  | {
      kind: 'reorder'
      stopIdA: string
      seqA: number
      stopIdB: string
      seqB: number
    }
  | {
      kind: 'move_coords'
      stopId: string
      latitude: number
      longitude: number
    }

/**
 * Applies a structural stop change to `route`.
 * If `route` already has historical trips (`in_progress`, `arrived`, `completed`),
 * the existing route and its stops are archived intact so historical trips retain
 * their original route geometry, and a new active route version (`version + 1`)
 * is created with the updated stops.
 */
export async function applyStructuralStopChange(
  companyId: string,
  route: RouteWithDetails,
  existingRouteNames: Set<string>,
  mutation: StopMutation,
): Promise<{ routeId: string; versioned: boolean; error?: string }> {
  // Fast path: no historical trips -> mutate stops directly and bump version
  if (route.historicalTripCount === 0) {
    if (mutation.kind === 'add') {
      const { error } = await supabase.from('stops').insert({
        company_id: companyId,
        route_id: route.id,
        ...mutation.payload,
      })
      if (error) return { routeId: route.id, versioned: false, error: error.message }
    } else if (mutation.kind === 'edit') {
      const { error } = await supabase
        .from('stops')
        .update(mutation.payload)
        .eq('id', mutation.stopId)
      if (error) return { routeId: route.id, versioned: false, error: error.message }
    } else if (mutation.kind === 'delete') {
      const { error } = await supabase.from('stops').delete().eq('id', mutation.stopId)
      if (error) return { routeId: route.id, versioned: false, error: error.message }
    } else if (mutation.kind === 'move_coords') {
      const { error } = await supabase
        .from('stops')
        .update({ latitude: mutation.latitude, longitude: mutation.longitude })
        .eq('id', mutation.stopId)
      if (error) return { routeId: route.id, versioned: false, error: error.message }
    } else if (mutation.kind === 'reorder') {
      const { error: e1 } = await supabase
        .from('stops')
        .update({ sequence_order: -999999 })
        .eq('id', mutation.stopIdA)
      if (e1) return { routeId: route.id, versioned: false, error: e1.message }
      const { error: e2 } = await supabase
        .from('stops')
        .update({ sequence_order: mutation.seqA })
        .eq('id', mutation.stopIdB)
      if (e2) return { routeId: route.id, versioned: false, error: e2.message }
      const { error: e3 } = await supabase
        .from('stops')
        .update({ sequence_order: mutation.seqB })
        .eq('id', mutation.stopIdA)
      if (e3) return { routeId: route.id, versioned: false, error: e3.message }
    }

    await supabase.from('routes').update({ version: route.version + 1 }).eq('id', route.id)
    return { routeId: route.id, versioned: false }
  }

  // Historical preservation path:
  // 1. Archive current route row intact (preserving original route_id & stops for historical trips)
  let archiveName = `${route.name} (v${route.version})`
  if (existingRouteNames.has(archiveName.toLowerCase())) {
    archiveName = `${route.name} (v${route.version}-${Date.now().toString().slice(-4)})`
  }

  const { error: archErr } = await supabase
    .from('routes')
    .update({ name: archiveName, status: 'inactive' })
    .eq('id', route.id)
  if (archErr) return { routeId: route.id, versioned: false, error: archErr.message }

  // 2. Create new active route version under the canonical route name
  const { data: newRoute, error: createErr } = await supabase
    .from('routes')
    .insert({
      company_id: companyId,
      name: route.name,
      code: route.code,
      direction: route.direction,
      status: route.status,
      version: route.version + 1,
      notes: route.notes,
    })
    .select('id')
    .single()

  if (createErr || !newRoute) {
    // Rollback archive name if creation failed
    await supabase
      .from('routes')
      .update({ name: route.name, status: route.status })
      .eq('id', route.id)
    return { routeId: route.id, versioned: false, error: createErr?.message ?? 'Failed to create route version' }
  }

  // 3. Build cloned stop list with the requested mutation applied
  let clonedStops = route.stops.map(s => ({
    company_id: companyId,
    route_id: newRoute.id,
    name: s.name,
    sequence_order: s.sequence_order,
    latitude: s.latitude,
    longitude: s.longitude,
    address: s.address,
    planned_arrival_offset_minutes: s.planned_arrival_offset_minutes,
    planned_departure_offset_minutes: s.planned_departure_offset_minutes,
    _origId: s.id,
  }))

  if (mutation.kind === 'add') {
    clonedStops.push({
      company_id: companyId,
      route_id: newRoute.id,
      ...mutation.payload,
      _origId: 'new',
    })
  } else if (mutation.kind === 'edit') {
    clonedStops = clonedStops.map(s =>
      s._origId === mutation.stopId ? { ...s, ...mutation.payload } : s,
    )
  } else if (mutation.kind === 'delete') {
    clonedStops = clonedStops.filter(s => s._origId !== mutation.stopId)
  } else if (mutation.kind === 'move_coords') {
    clonedStops = clonedStops.map(s =>
      s._origId === mutation.stopId
        ? { ...s, latitude: mutation.latitude, longitude: mutation.longitude }
        : s,
    )
  } else if (mutation.kind === 'reorder') {
    clonedStops = clonedStops.map(s => {
      if (s._origId === mutation.stopIdA) return { ...s, sequence_order: mutation.seqB }
      if (s._origId === mutation.stopIdB) return { ...s, sequence_order: mutation.seqA }
      return s
    })
  }

  const insertPayload = clonedStops.map(({ _origId: _ignored, ...rest }) => rest)
  if (insertPayload.length > 0) {
    const { error: stopsErr } = await supabase.from('stops').insert(insertPayload)
    if (stopsErr) {
      return { routeId: newRoute.id, versioned: true, error: stopsErr.message }
    }
  }

  // 4. Re-point upcoming unstarted trips to the new active route version
  await supabase
    .from('trips')
    .update({ route_id: newRoute.id })
    .eq('company_id', companyId)
    .eq('route_id', route.id)
    .in('status', ['draft', 'scheduled', 'assigned', 'awaiting_departure'])

  return { routeId: newRoute.id, versioned: true }
}
