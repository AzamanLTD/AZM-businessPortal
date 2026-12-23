import { useMemo } from 'react';
import { useTheme } from '@/lib/theme';
import { verticalTokens } from './identity';

/** The vertical's variables for the mode on screen, as a style object for the page's root; {} for none. */
export function useVerticalStyle(key) {
  const { theme } = useTheme();
  return useMemo(() => verticalTokens(key, theme === 'dark')?.vars || {}, [key, theme]);
}
