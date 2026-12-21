import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/** Back with a fallback for direct loads / refreshed deep links. */
export function useBack(fallback = '/') {
  const navigate = useNavigate()
  const location = useLocation()
  return useCallback(() => {
    if (location.key && location.key !== 'default') {
      navigate(-1)
      return
    }
    navigate(fallback, { replace: true })
  }, [fallback, location.key, navigate])
}
