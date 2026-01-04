/**
 * useTerminalSize Hook
 *
 * Returns terminal dimensions and updates on resize.
 */

import { useState, useEffect } from 'react';
import { useStdout } from 'ink';

export interface TerminalSize {
  columns: number;
  rows: number;
}

export function useTerminalSize(): TerminalSize {
  const { stdout } = useStdout();

  const [size, setSize] = useState<TerminalSize>({
    columns: stdout?.columns ?? 80,
    rows: stdout?.rows ?? 24,
  });

  useEffect(() => {
    const handleResize = () => {
      setSize({
        columns: stdout?.columns ?? 80,
        rows: stdout?.rows ?? 24,
      });
    };

    // Listen for resize events
    stdout?.on('resize', handleResize);

    // Initial size
    handleResize();

    return () => {
      stdout?.off('resize', handleResize);
    };
  }, [stdout]);

  return size;
}
