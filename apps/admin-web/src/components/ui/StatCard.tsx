import { clsx } from 'clsx'

interface Props {
  label: string
  value: string | number
  icon?: React.ReactNode
  color?: 'blue' | 'green' | 'yellow' | 'red' | 'gray'
  onClick?: () => void
}

const colors = {
  blue:   'bg-blue-50 text-blue-600',
  green:  'bg-green-50 text-green-600',
  yellow: 'bg-yellow-50 text-yellow-600',
  red:    'bg-red-50 text-red-600',
  gray:   'bg-gray-100 text-gray-500',
}

export default function StatCard({ label, value, icon, color = 'blue', onClick }: Props) {
  return (
    <div
      className={clsx('card p-5', onClick && 'cursor-pointer hover:shadow-md transition-shadow')}
      onClick={onClick}
    >
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-500">{label}</p>
          <p className="mt-1 text-3xl font-bold text-gray-900">{value}</p>
        </div>
        {icon && (
          <div className={clsx('p-3 rounded-xl', colors[color])}>
            {icon}
          </div>
        )}
      </div>
    </div>
  )
}
