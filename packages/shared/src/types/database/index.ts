export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      alerts: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          alert_type: string
          company_id: string
          cooldown_until: string | null
          created_at: string
          dedupe_key: string | null
          description: string | null
          driver_id: string | null
          id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          status: string
          title: string
          trip_id: string | null
          updated_at: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_type: string
          company_id: string
          cooldown_until?: string | null
          created_at?: string
          dedupe_key?: string | null
          description?: string | null
          driver_id?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
          title: string
          trip_id?: string | null
          updated_at?: string
          vehicle_id?: string | null
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_type?: string
          company_id?: string
          cooldown_until?: string | null
          created_at?: string
          dedupe_key?: string | null
          description?: string | null
          driver_id?: string | null
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
          title?: string
          trip_id?: string | null
          updated_at?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "alerts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "alerts_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "alerts_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "alerts_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor: string | null
          company_id: string | null
          details: NonNullable<Json>
          entity: string
          entity_id: string | null
          id: string
          occurred_at: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          company_id?: string | null
          details?: NonNullable<Json>
          entity: string
          entity_id?: string | null
          id?: string
          occurred_at?: string
        }
        Update: {
          action?: string
          actor?: string | null
          company_id?: string | null
          details?: NonNullable<Json>
          entity?: string
          entity_id?: string | null
          id?: string
          occurred_at?: string
        }
        Relationships: []
      }
      cab_requests: {
        Row: {
          admin_notes: string | null
          allocated_at: string | null
          allocated_trip_id: string | null
          cancellation_reason: string | null
          company_id: string
          created_at: string
          destination_address: string | null
          destination_latitude: number | null
          destination_longitude: number | null
          destination_stop_id: string | null
          employee_acceptance_status: string
          employee_id: string
          id: string
          latest_arrival_at: string | null
          max_detour_minutes: number | null
          passenger_count: number
          pickup_address: string | null
          pickup_latitude: number | null
          pickup_longitude: number | null
          pickup_stop_id: string | null
          requested_departure_at: string
          shared_ride_preference: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_notes?: string | null
          allocated_at?: string | null
          allocated_trip_id?: string | null
          cancellation_reason?: string | null
          company_id: string
          created_at?: string
          destination_address?: string | null
          destination_latitude?: number | null
          destination_longitude?: number | null
          destination_stop_id?: string | null
          employee_acceptance_status?: string
          employee_id: string
          id?: string
          latest_arrival_at?: string | null
          max_detour_minutes?: number | null
          passenger_count?: number
          pickup_address?: string | null
          pickup_latitude?: number | null
          pickup_longitude?: number | null
          pickup_stop_id?: string | null
          requested_departure_at: string
          shared_ride_preference?: string
          status?: string
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          allocated_at?: string | null
          allocated_trip_id?: string | null
          cancellation_reason?: string | null
          company_id?: string
          created_at?: string
          destination_address?: string | null
          destination_latitude?: number | null
          destination_longitude?: number | null
          destination_stop_id?: string | null
          employee_acceptance_status?: string
          employee_id?: string
          id?: string
          latest_arrival_at?: string | null
          max_detour_minutes?: number | null
          passenger_count?: number
          pickup_address?: string | null
          pickup_latitude?: number | null
          pickup_longitude?: number | null
          pickup_stop_id?: string | null
          requested_departure_at?: string
          shared_ride_preference?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cab_requests_allocated_trip_id_fkey"
            columns: ["allocated_trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cab_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cab_requests_destination_stop_id_fkey"
            columns: ["destination_stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cab_requests_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cab_requests_pickup_stop_id_fkey"
            columns: ["pickup_stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
        ]
      }
      companies: {
        Row: {
          created_at: string
          id: string
          name: string
          status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      company_members: {
        Row: {
          company_id: string
          created_at: string
          extra_permissions: string[]
          id: string
          revoked_permissions: string[]
          role_id: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          extra_permissions?: string[]
          id?: string
          revoked_permissions?: string[]
          role_id: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          extra_permissions?: string[]
          id?: string
          revoked_permissions?: string[]
          role_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_members_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      company_settings: {
        Row: {
          arrival_overdue_threshold_minutes: number
          company_id: string
          departure_overdue_grace_minutes: number
          gps_delayed_grace_seconds: number
          gps_live_tolerance_seconds: number
          gps_stale_threshold_seconds: number
          route_corridor_meters: number
          stop_dwell_seconds: number
          stop_geofence_radius_meters: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          arrival_overdue_threshold_minutes?: number
          company_id: string
          departure_overdue_grace_minutes?: number
          gps_delayed_grace_seconds?: number
          gps_live_tolerance_seconds?: number
          gps_stale_threshold_seconds?: number
          route_corridor_meters?: number
          stop_dwell_seconds?: number
          stop_geofence_radius_meters?: number
          updated_at?: string
        }
        Update: {
          arrival_overdue_threshold_minutes?: number
          company_id?: string
          departure_overdue_grace_minutes?: number
          gps_delayed_grace_seconds?: number
          gps_live_tolerance_seconds?: number
          gps_stale_threshold_seconds?: number
          route_corridor_meters?: number
          stop_dwell_seconds?: number
          stop_geofence_radius_meters?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_settings_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      drivers: {
        Row: {
          company_id: string
          created_at: string
          email: string | null
          id: string
          license_expiry: string | null
          license_number: string | null
          name: string
          notes: string | null
          phone: string | null
          status: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          email?: string | null
          id?: string
          license_expiry?: string | null
          license_number?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          email?: string | null
          id?: string
          license_expiry?: string | null
          license_number?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drivers_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          company_id: string
          created_at: string
          default_route_id: string | null
          default_stop_id: string | null
          department: string | null
          dropoff_instructions: string | null
          email: string | null
          employee_ref: string | null
          id: string
          name: string
          phone: string | null
          pickup_instructions: string | null
          shared_ride_preference: string
          status: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          default_route_id?: string | null
          default_stop_id?: string | null
          department?: string | null
          dropoff_instructions?: string | null
          email?: string | null
          employee_ref?: string | null
          id?: string
          name: string
          phone?: string | null
          pickup_instructions?: string | null
          shared_ride_preference?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          default_route_id?: string | null
          default_stop_id?: string | null
          department?: string | null
          dropoff_instructions?: string | null
          email?: string | null
          employee_ref?: string | null
          id?: string
          name?: string
          phone?: string | null
          pickup_instructions?: string | null
          shared_ride_preference?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employees_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_default_route_id_fkey"
            columns: ["default_route_id"]
            isOneToOne: false
            referencedRelation: "routes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_default_stop_id_fkey"
            columns: ["default_stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
        ]
      }
      gps_points: {
        Row: {
          accuracy_meters: number | null
          captured_at: string
          company_id: string
          heading_degrees: number | null
          id: string
          is_backfilled: boolean
          latitude: number
          longitude: number
          received_at: string
          session_id: string
          speed_kmh: number | null
          trip_id: string | null
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy_meters?: number | null
          captured_at: string
          company_id: string
          heading_degrees?: number | null
          id?: string
          is_backfilled?: boolean
          latitude: number
          longitude: number
          received_at?: string
          session_id: string
          speed_kmh?: number | null
          trip_id?: string | null
          vehicle_id: string
        }
        Update: {
          accuracy_meters?: number | null
          captured_at?: string
          company_id?: string
          heading_degrees?: number | null
          id?: string
          is_backfilled?: boolean
          latitude?: number
          longitude?: number
          received_at?: string
          session_id?: string
          speed_kmh?: number | null
          trip_id?: string | null
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gps_points_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_points_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "gps_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_points_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_points_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      gps_sessions: {
        Row: {
          company_id: string
          created_at: string
          device_info: Json | null
          driver_id: string | null
          ended_at: string | null
          id: string
          started_at: string
          status: string
          trip_id: string | null
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          device_info?: Json | null
          driver_id?: string | null
          ended_at?: string | null
          id?: string
          started_at?: string
          status?: string
          trip_id?: string | null
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          device_info?: Json | null
          driver_id?: string | null
          ended_at?: string | null
          id?: string
          started_at?: string
          status?: string
          trip_id?: string | null
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gps_sessions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_sessions_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_sessions_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gps_sessions_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string
          created_at: string
          created_by: string | null
          email: string | null
          expires_at: string
          extra_permissions: string[]
          id: string
          mobile: string | null
          revoked_at: string | null
          revoked_reason: string | null
          role_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          expires_at: string
          extra_permissions?: string[]
          id?: string
          mobile?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          role_id: string
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          expires_at?: string
          extra_permissions?: string[]
          id?: string
          mobile?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          role_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          alert_type: string
          channel: string
          company_id: string
          created_at: string
          enabled: boolean
          id: string
          member_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alert_type: string
          channel: string
          company_id: string
          created_at?: string
          enabled?: boolean
          id?: string
          member_id: string
          updated_at?: string
        }
        Update: {
          alert_type?: string
          channel?: string
          company_id?: string
          created_at?: string
          enabled?: boolean
          id?: string
          member_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_preferences_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "company_members"
            referencedColumns: ["id"]
          },
        ]
      }
      permission_areas: {
        Row: {
          code: string
          name: string
        }
        ComputedFields: never
        Insert: {
          code: string
          name: string
        }
        Update: {
          code?: string
          name?: string
        }
        Relationships: []
      }
      pooling_proposals: {
        Row: {
          admin_notes: string | null
          company_id: string
          created_at: string
          created_by_system: boolean
          estimated_arrival_at: string | null
          estimated_detour_minutes: number | null
          expires_at: string | null
          id: string
          matching_explanation: Json
          proposed_pickup_sequence: Json
          proposed_vehicle_id: string | null
          request_ids: string[]
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          total_passengers: number
          trip_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_notes?: string | null
          company_id: string
          created_at?: string
          created_by_system?: boolean
          estimated_arrival_at?: string | null
          estimated_detour_minutes?: number | null
          expires_at?: string | null
          id?: string
          matching_explanation?: Json
          proposed_pickup_sequence?: Json
          proposed_vehicle_id?: string | null
          request_ids: string[]
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          total_passengers: number
          trip_id?: string | null
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          company_id?: string
          created_at?: string
          created_by_system?: boolean
          estimated_arrival_at?: string | null
          estimated_detour_minutes?: number | null
          expires_at?: string | null
          id?: string
          matching_explanation?: Json
          proposed_pickup_sequence?: Json
          proposed_vehicle_id?: string | null
          request_ids?: string[]
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          total_passengers?: number
          trip_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pooling_proposals_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pooling_proposals_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          actions: string[]
          area_code: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          actions?: string[]
          area_code: string
          role_id: string
        }
        Update: {
          actions?: string[]
          area_code?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_area_code_fkey"
            columns: ["area_code"]
            isOneToOne: false
            referencedRelation: "permission_areas"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          description: string | null
          id: string
          key: string
          name: string
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          id?: string
          key: string
          name: string
        }
        Update: {
          description?: string | null
          id?: string
          key?: string
          name?: string
        }
        Relationships: []
      }
      routes: {
        Row: {
          code: string | null
          company_id: string
          created_at: string
          direction: string | null
          id: string
          name: string
          notes: string | null
          status: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          company_id: string
          created_at?: string
          direction?: string | null
          id?: string
          name: string
          notes?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          code?: string | null
          company_id?: string
          created_at?: string
          direction?: string | null
          id?: string
          name?: string
          notes?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "routes_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      stops: {
        Row: {
          address: string | null
          company_id: string
          created_at: string
          id: string
          latitude: number | null
          longitude: number | null
          name: string
          planned_arrival_offset_minutes: number | null
          planned_departure_offset_minutes: number | null
          route_id: string
          sequence_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          company_id: string
          created_at?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name: string
          planned_arrival_offset_minutes?: number | null
          planned_departure_offset_minutes?: number | null
          route_id: string
          sequence_order: number
          updated_at?: string
        }
        Update: {
          address?: string | null
          company_id?: string
          created_at?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string
          planned_arrival_offset_minutes?: number | null
          planned_departure_offset_minutes?: number | null
          route_id?: string
          sequence_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stops_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stops_route_id_fkey"
            columns: ["route_id"]
            isOneToOne: false
            referencedRelation: "routes"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_assignments: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          company_id: string
          created_at: string
          driver_id: string
          during: unknown
          id: string
          status: string
          trip_id: string
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          company_id: string
          created_at?: string
          driver_id: string
          during: unknown
          id?: string
          status?: string
          trip_id: string
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          company_id?: string
          created_at?: string
          driver_id?: string
          during?: unknown
          id?: string
          status?: string
          trip_id?: string
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_assignments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_assignments_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_assignments_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: true
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_assignments_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_employees: {
        Row: {
          company_id: string
          created_at: string
          dropoff_stop_id: string | null
          employee_id: string
          id: string
          pickup_stop_id: string | null
          status: string
          trip_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          dropoff_stop_id?: string | null
          employee_id: string
          id?: string
          pickup_stop_id?: string | null
          status?: string
          trip_id: string
          updated_at?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          dropoff_stop_id?: string | null
          employee_id?: string
          id?: string
          pickup_stop_id?: string | null
          status?: string
          trip_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_employees_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_employees_dropoff_stop_id_fkey"
            columns: ["dropoff_stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_employees_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_employees_pickup_stop_id_fkey"
            columns: ["pickup_stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_employees_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_events: {
        Row: {
          actor: string | null
          company_id: string
          correction_reason: string | null
          created_at: string
          event_source: string
          event_type: string
          id: string
          latitude: number | null
          longitude: number | null
          notes: string | null
          occurred_at: string
          previous_value: Json | null
          received_at: string
          stop_id: string | null
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          company_id: string
          correction_reason?: string | null
          created_at?: string
          event_source: string
          event_type: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          notes?: string | null
          occurred_at: string
          previous_value?: Json | null
          received_at?: string
          stop_id?: string | null
          trip_id: string
        }
        Update: {
          actor?: string | null
          company_id?: string
          correction_reason?: string | null
          created_at?: string
          event_source?: string
          event_type?: string
          id?: string
          latitude?: number | null
          longitude?: number | null
          notes?: string | null
          occurred_at?: string
          previous_value?: Json | null
          received_at?: string
          stop_id?: string | null
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_events_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_events_stop_id_fkey"
            columns: ["stop_id"]
            isOneToOne: false
            referencedRelation: "stops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_events_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          cancellation_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          company_id: string
          created_at: string
          destination_label: string | null
          id: string
          is_delayed: boolean
          notes: string | null
          origin_label: string | null
          route_id: string | null
          scheduled_arrival_at: string | null
          scheduled_departure_at: string | null
          shift_name: string | null
          status: string
          trip_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          company_id: string
          created_at?: string
          destination_label?: string | null
          id?: string
          is_delayed?: boolean
          notes?: string | null
          origin_label?: string | null
          route_id?: string | null
          scheduled_arrival_at?: string | null
          scheduled_departure_at?: string | null
          shift_name?: string | null
          status?: string
          trip_type?: string
          updated_at?: string
        }
        Update: {
          cancellation_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          company_id?: string
          created_at?: string
          destination_label?: string | null
          id?: string
          is_delayed?: boolean
          notes?: string | null
          origin_label?: string | null
          route_id?: string | null
          scheduled_arrival_at?: string | null
          scheduled_departure_at?: string | null
          shift_name?: string | null
          status?: string
          trip_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trips_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trips_route_id_fkey"
            columns: ["route_id"]
            isOneToOne: false
            referencedRelation: "routes"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_positions: {
        Row: {
          accuracy_meters: number | null
          captured_at: string
          company_id: string
          created_at: string
          heading_degrees: number | null
          id: string
          is_backfilled: boolean
          latitude: number
          longitude: number
          received_at: string
          session_id: string | null
          speed_kmh: number | null
          trip_id: string | null
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy_meters?: number | null
          captured_at: string
          company_id: string
          created_at?: string
          heading_degrees?: number | null
          id?: string
          is_backfilled?: boolean
          latitude: number
          longitude: number
          received_at?: string
          session_id?: string | null
          speed_kmh?: number | null
          trip_id?: string | null
          vehicle_id: string
        }
        Update: {
          accuracy_meters?: number | null
          captured_at?: string
          company_id?: string
          created_at?: string
          heading_degrees?: number | null
          id?: string
          is_backfilled?: boolean
          latitude?: number
          longitude?: number
          received_at?: string
          session_id?: string | null
          speed_kmh?: number | null
          trip_id?: string | null
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_positions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_positions_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "gps_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_positions_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_positions_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: true
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          capacity: number | null
          colour: string | null
          company_id: string
          created_at: string
          fleet_number: string | null
          id: string
          make: string | null
          model: string | null
          notes: string | null
          registration: string
          status: string
          updated_at: string
          vehicle_type: string
        }
        ComputedFields: never
        Insert: {
          capacity?: number | null
          colour?: string | null
          company_id: string
          created_at?: string
          fleet_number?: string | null
          id?: string
          make?: string | null
          model?: string | null
          notes?: string | null
          registration: string
          status?: string
          updated_at?: string
          vehicle_type: string
        }
        Update: {
          capacity?: number | null
          colour?: string | null
          company_id?: string
          created_at?: string
          fleet_number?: string | null
          id?: string
          make?: string | null
          model?: string | null
          notes?: string | null
          registration?: string
          status?: string
          updated_at?: string
          vehicle_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      fleet_freshness: {
        Row: {
          age_seconds: number | null
          company_id: string | null
          current_trip_id: string | null
          fleet_number: string | null
          freshness_state:
            | Database["public"]["Enums"]["gps_freshness_state"]
            | null
          gps_delayed_grace_seconds: number | null
          gps_live_tolerance_seconds: number | null
          gps_stale_threshold_seconds: number | null
          heading_degrees: number | null
          is_backfilled: boolean | null
          last_captured_at: string | null
          last_received_at: string | null
          latitude: number | null
          longitude: number | null
          registration: string | null
          speed_kmh: number | null
          vehicle_id: string | null
          vehicle_status: string | null
          vehicle_type: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "vehicle_positions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_positions_trip_id_fkey"
            columns: ["current_trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_positions_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: true
            referencedRelation: "vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations_with_status: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string | null
          created_at: string | null
          created_by: string | null
          email: string | null
          expires_at: string | null
          extra_permissions: string[] | null
          id: string | null
          mobile: string | null
          revoked_at: string | null
          revoked_reason: string | null
          role_id: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          expires_at?: string | null
          extra_permissions?: string[] | null
          id?: string | null
          mobile?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          role_id?: string | null
          status?: never
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          expires_at?: string | null
          extra_permissions?: string[] | null
          id?: string | null
          mobile?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          role_id?: string | null
          status?: never
        }
        Relationships: [
          {
            foreignKeyName: "invitations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "company_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      active_member_company_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      check_assignment_eligibility: {
        Args: {
          p_company_id: string
          p_driver_id: string
          p_vehicle_id: string
        }
        Returns: Json
      }
      get_vehicle_freshness: {
        Args: { p_company_id: string; p_vehicle_id: string }
        Returns: {
          age_seconds: number
          freshness_state: Database["public"]["Enums"]["gps_freshness_state"]
          is_backfilled: boolean
          last_captured_at: string
          latitude: number
          longitude: number
          vehicle_id: string
        }[]
      }
      has_company_permission: {
        Args: { p_action?: string; p_area: string; p_company: string }
        Returns: boolean
      }
      has_company_permission_for: {
        Args: {
          p_action?: string
          p_area: string
          p_company: string
          p_user: string
        }
        Returns: boolean
      }
      rpc_accept_invitation: {
        Args: { p_token_hash: string; p_user: string }
        Returns: Json
      }
      rpc_create_invitation: {
        Args: {
          p_actor: string
          p_company: string
          p_email: string
          p_extra: string[]
          p_mobile: string
          p_role_key: string
          p_token_hash: string
          p_ttl_minutes?: number
        }
        Returns: Json
      }
      rpc_revoke_invitation: {
        Args: { p_actor: string; p_invitation: string; p_reason?: string }
        Returns: Json
      }
    }
    Enums: {
      gps_freshness_state: "live" | "delayed_update" | "stale" | "unavailable"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      gps_freshness_state: ["live", "delayed_update", "stale", "unavailable"],
    },
  },
} as const
