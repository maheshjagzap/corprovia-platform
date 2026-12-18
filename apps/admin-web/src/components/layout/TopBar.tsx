import { LogOut, Building2 } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'

export default function TopBar() {
  const { user, profile, signOut, demoMode } = useAuth()

  return (
    <header className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-6 shrink-0">
      <div className="flex items-center gap-2 text-sm text-gray-600">
        <Building2 size={16} className="text-gray-400" />
        <span className="font-medium text-gray-800">{profile?.company.name ?? '—'}</span>
      </div>

      <div className="flex items-center gap-4">
        <div className="text-sm text-right">
          <p className="font-medium text-gray-800">{demoMode ? 'Demo Administrator' : user?.email}</p>
          <p className="text-xs text-gray-400 capitalize">{demoMode ? 'Demo mode' : profile?.role.name ?? ''}</p>
        </div>
        <button
          onClick={signOut}
          className="p-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
          title="Sign out"
        >
          <LogOut size={18} />
        </button>
      </div>
    </header>
  )
}
