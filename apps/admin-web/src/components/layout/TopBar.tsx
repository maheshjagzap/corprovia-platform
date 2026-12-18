import { LogOut, Building2, Menu, Clock } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'

export default function TopBar({ onMenuClick }: { onMenuClick?: () => void }) {
  const { user, profile, signOut, demoMode } = useAuth()

  return (
    <header className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-4 sm:px-6 shrink-0 gap-3">
      <div className="flex items-center gap-2.5 text-sm text-gray-600 min-w-0">
        {onMenuClick && (
          <button
            onClick={onMenuClick}
            className="lg:hidden p-1.5 -ml-1 rounded-lg text-gray-500 hover:bg-gray-100"
            aria-label="Open navigation"
          >
            <Menu size={20} />
          </button>
        )}
        <Building2 size={16} className="text-gray-400 shrink-0" />
        <span className="font-medium text-gray-800 truncate">{profile?.company.name ?? '—'}</span>
        {profile?.company.timezone && (
          <span className="hidden md:inline-flex items-center gap-1 text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full shrink-0">
            <Clock size={11} />
            {profile.company.timezone}
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div className="text-sm text-right">
          <p className="font-medium text-gray-800 truncate max-w-[160px] sm:max-w-xs">
            {demoMode ? 'Demo Administrator' : user?.email}
          </p>
          <p className="text-xs text-gray-400 capitalize">
            {demoMode ? 'Demo mode' : profile?.role.name ?? ''}
          </p>
        </div>
        {!demoMode && (
          <button
            onClick={signOut}
            className="p-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={18} />
          </button>
        )}
      </div>
    </header>
  )
}
