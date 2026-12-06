import type { ComponentProps } from 'react';

type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label' | 'type'> & {
  'aria-label': string;
};

export function IconButton({ className = '', ...props }: IconButtonProps) {
  return (
    <button {...props} type="button" className={`icon-button ${className}`} />
  );
}
