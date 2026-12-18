import { NavLink } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  LayoutDashboard, Map, Calendar, Truck, User, Route,
  Users, Bell, BarChart2, UserCog, Settings, X,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'

const navItems = [
  { to: '/',              label: 'Dashboard',       icon: LayoutDashboard, area: null },
  { to: '/live-tracking', label: 'Live Tracking',   icon: Map,             area: 'live_tracking' },
  { to: '/trips',         label: 'Trips',           icon: Calendar,        area: 'trips' },
  { to: '/vehicles',      label: 'Vehicles',        icon: Truck,           area: 'vehicles' },
  { to: '/drivers',       label: 'Drivers',         icon: User,            area: 'drivers' },
  { to: '/routes',        label: 'Routes & Stops',  icon: Route,           area: 'routes_stops' },
  { to: '/employees',     label: 'Employees',       icon: Users,           area: 'employees' },
  { to: '/alerts',        label: 'Alerts',          icon: Bell,            area: 'alerts' },
  { to: '/reports',       label: 'Reports',         icon: BarChart2,       area: 'reports' },
  { to: '/admin-users',   label: 'Admin Users',     icon: UserCog,         area: 'admin_users' },
  { to: '/settings',      label: 'Settings',        icon: Settings,        area: 'company_settings' },
]

export default function Sidebar({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  const { hasPermission } = useAuth()

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 w-60 bg-gray-900 flex flex-col h-full shrink-0 transition-transform duration-200 lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="px-5 py-4 border-b border-gray-700 flex items-center justify-between">
          <div>
            <span className="text-white font-bold text-xl tracking-tight">CorpRovia</span>
            <span className="ml-2 text-xs text-gray-400 font-medium uppercase tracking-wider">Admin</span>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              className="lg:hidden p-1 rounded text-gray-400 hover:text-white"
              aria-label="Close navigation"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5" aria-label="Main navigation">
          {navItems.map(({ to, label, icon: Icon, area }) => {
            if (area && !hasPermission(area, 'view')) return null
            return (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                onClick={onClose}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-brand-600 text-white'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800'
                  )
                }
              >
                <Icon size={18} />
                {label}
              </NavLink>
            )
          })}
        </nav>
      </aside>
    </>
  )
}
