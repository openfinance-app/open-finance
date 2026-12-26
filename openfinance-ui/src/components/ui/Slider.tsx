/**
 * Slider Component
 * Simple range input slider for numeric values
 */

import React from 'react';

interface SliderProps extends Pick<
  React.ComponentPropsWithoutRef<'input'>,
  'aria-label' | 'aria-describedby' | 'aria-valuetext' | 'id'
> {
  value: number[];
  onValueChange: (value: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}

export function Slider({
  value,
  onValueChange,
  min = 0,
  max = 100,
  step = 1,
  className = '',
  ...props
}: SliderProps) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onValueChange([parseFloat(e.target.value)]);
  };

  return (
    <input
      {...props}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value[0]}
      onChange={handleChange}
      className={`w-full h-2 bg-surface-elevated rounded-lg appearance-none cursor-pointer accent-primary ${className}`}
    />
  );
}
