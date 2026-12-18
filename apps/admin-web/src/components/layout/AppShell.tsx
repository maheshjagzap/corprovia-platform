import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { OfflineBanner } from '@/components/states/StateViews'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'

export default function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const online = useOnlineStatus()

  return (
    <div className="flex h-full bg-gray-50">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex flex-col flex-1 min-w-0">
        {!online && <OfflineBanner />}
        <TopBar onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
