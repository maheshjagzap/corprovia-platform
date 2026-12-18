import { AlertCircle, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

export function ErrorState({
  title = 'Failed to load data',
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry?: () => void
}) {
  return (
    <div className="card p-8 flex flex-col items-center justify-center text-center">
      <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mb-3">
        <AlertCircle size={24} />
      </div>
      <h3 className="text-base font-semibold text-gray-900">{title}</h3>
      <p className="mt-1 text-sm text-gray-500 max-w-md">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="btn-secondary mt-4">
          <RefreshCw size={15} /> Retry
        </button>
      )}
    </div>
  )
}

export function PermissionDeniedState({
  area,
  roleName,
}: {
  area: string
  roleName?: string
}) {
  const navigate = useNavigate()
  return (
    <div className="card p-10 flex flex-col items-center justify-center text-center max-w-lg mx-auto my-8">
      <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mb-3">
        <ShieldAlert size={24} />
      </div>
      <h2 className="text-lg font-semibold text-gray-900">Permission denied</h2>
      <p className="mt-1.5 text-sm text-gray-500">
        Your current role{roleName ? ` (${roleName})` : ''} does not have access to <span className="font-medium text-gray-700">{area}</span>.
        Contact your Company Owner to request access.
      </p>
      <button onClick={() => navigate('/')} className="btn-secondary mt-5">
        Back to Dashboard
      </button>
    </div>
  )
}

export function OfflineBanner() {
  return (
    <div className="bg-amber-600 text-white px-4 py-2 text-xs sm:text-sm flex items-center justify-center gap-2 shrink-0">
      <WifiOff size={15} className="shrink-0" />
      <span>You are currently offline. Live GPS updates and changes cannot sync until connection returns.</span>
    </div>
  )
}
