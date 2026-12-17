/**
 * Crisp 15px stroke SVG icons for editorial controls.
 */

function SvgIcon({ children, size = 15, className = "" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`ui-icon ${className}`.trim()}
    >
      {children}
    </svg>
  );
}

export function IconPlus({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </SvgIcon>
  );
}

export function IconSun({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M12.6 3.4l-.9.9M4.3 11.7l-.9.9" />
    </SvgIcon>
  );
}

export function IconMoon({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z" />
    </SvgIcon>
  );
}

export function IconSliders({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M2.5 4.5h11M2.5 11.5h11" />
      <circle cx="5.5" cy="4.5" r="1.5" />
      <circle cx="10.5" cy="11.5" r="1.5" />
    </SvgIcon>
  );
}

export function IconPlay({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M4.5 3.25 12.5 8l-8 4.75V3.25Z" />
    </SvgIcon>
  );
}

export function IconExpand({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M9.75 2.75h3.5v3.5M6.25 13.25h-3.5v-3.5M13.25 2.75l-4.25 4.25M2.75 13.25l4.25-4.25" />
    </SvgIcon>
  );
}

export function IconCollapse({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M9.5 6.5h3.75V2.75M6.5 9.5H2.75v3.75M13.25 2.75 9.5 6.5M2.75 13.25 6.5 9.5" />
    </SvgIcon>
  );
}

export function IconCopy({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.25" />
      <path d="M3.25 10.5v-6.25a1 1 0 0 1 1-1h6.25" />
    </SvgIcon>
  );
}

export function IconCheck({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M3.25 8.5 6.5 11.75l6.25-7.25" />
    </SvgIcon>
  );
}

export function IconDownload({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M8 2.5v8M4.75 7.75 8 11l3.25-3.25M3 13.25h10" />
    </SvgIcon>
  );
}

export function IconChevron({ size = 14, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M5.75 3.75 10.25 8l-4.5 4.25" />
    </SvgIcon>
  );
}

export function IconArrowRight({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M3.25 8h9.5M8.75 4.25 12.75 8l-4 3.75" />
    </SvgIcon>
  );
}

export function IconRefresh({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M13.25 8a5.25 5.25 0 1 1-1.4-3.57M13.25 2.75v2.75H10.5" />
    </SvgIcon>
  );
}

export function IconEdit({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M10.75 2.75a1.5 1.5 0 0 1 2.12 2.12L5.5 12.25l-2.75.75.75-2.75 7.25-7.5Z" />
    </SvgIcon>
  );
}

export function IconTrash({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M2.75 4.25h10.5M6 4.25V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.25M4.5 4.25l.6 8.5a1 1 0 0 0 1 .95h3.8a1 1 0 0 0 1-.95l.6-8.5" />
    </SvgIcon>
  );
}

export function IconSearch({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3 3" />
    </SvgIcon>
  );
}

export function IconClose({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </SvgIcon>
  );
}

export function IconArrowDown({ size, className }) {
  return (
    <SvgIcon size={size} className={className}>
      <path d="M8 3.25v9.5M4.25 9.25 8 13l3.75-3.75" />
    </SvgIcon>
  );
}
