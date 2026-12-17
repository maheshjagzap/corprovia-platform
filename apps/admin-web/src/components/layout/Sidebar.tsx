import { NavLink } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  LayoutDashboard, Map, Calendar, Truck, User, Route,
  Users, Bell, BarChart2, UserCog, Settings,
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

export default function Sidebar() {
  const { hasPermission } = useAuth()

  return (
    <aside className="w-60 bg-gray-900 flex flex-col h-full shrink-0">
      {/* Logo */}
      <div className="px-5 py-5 border-b border-gray-700">
        <span className="text-white font-bold text-xl tracking-tight">CorpRovia</span>
        <span className="ml-2 text-xs text-gray-400 font-medium uppercase tracking-wider">Admin</span>
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
        {navItems.map(({ to, label, icon: Icon, area }) => {
          if (area && !hasPermission(area, 'view')) return null
          return (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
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
  )
}
